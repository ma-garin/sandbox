"""コマンド行の入口。"""

from __future__ import annotations

import argparse
import io
import json
import os
import re
import sys
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import datetime
from pathlib import Path
from typing import Any, NoReturn

from assurance import analyze, dump_json, load_catalog, load_project, load_samples
from common import batch, exitcodes, runlog, usage
from common.findings import status_code
from common.handoff import load_with, open_input, result_name
from common.masking import EXCLUDABLE
from common.resume import Checkpoint

from .config import ConfigError, Settings, load_env_file, load_settings
from .evaluate import cmd_eval
from .models import AiResult
from .preview import render
from .redact import one_line, redact, redact_deep, screen
from .report import findings_json, report_markdown, shared_findings, text
from .runner import Case, run_analysis, run_question
from .views import SEVERITIES, masked_findings

# 画面で伏せる語。設定を読んだ後に入れる
_hidden: tuple[str, ...] = ()


def _secrets() -> tuple[str, ...]:
    return (os.environ.get("OPENAI_API_KEY", "").strip(), *_hidden)


def show(value: str, *, error: bool = False) -> None:
    """画面への出力はすべてここを通し、認証情報と制御文字を除く。"""
    print(screen(value, _secrets()), file=sys.stderr if error else sys.stdout)


class Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        # 終了コード2は「--require-ai の未達」に使うため、引数の誤りは1にする
        self.print_usage(sys.stderr)
        self.exit(exitcodes.ERROR, screen(f"引数の誤り: {message}\n", _secrets()))


def build_parser() -> argparse.ArgumentParser:
    parser = Parser(prog="python -m pmo_agents", description="AI開発案件の判定結果を読み解き、報告書を作る。")
    sub = parser.add_subparsers(dest="command", required=True, parser_class=Parser)
    a = sub.add_parser("analyze", help="判定とAIの分析を行い、報告書と所見データを書き出す")
    a.add_argument("project", type=Path, nargs="+", help="案件データのJSON、GUI版の受渡しファイル、フォルダ。複数を指定できる")
    a.add_argument("--out", type=Path, help="出力先のフォルダ（既定: out。受渡しファイルでは、そのファイルと同じフォルダ）")
    a.add_argument("--one-file", action="store_true",
                   help="報告書と所見を1つのファイルにまとめ、案件データと同じフォルダに置く（受渡しファイルでは指定しなくてもそうなる）")
    q = sub.add_parser("ask", help="案件について質問する")
    q.add_argument("project", type=Path, help="案件データのJSON")
    q.add_argument("question", help="質問")
    for p in (a, q):
        p.add_argument("--model", default="", help="モデル名（環境変数 OPENAI_MODEL より優先）")
        p.add_argument("--no-ai", action="store_true", help="キーがあってもAIを使わず、送信しない")
        p.add_argument("--show-input", action="store_true", help="送信せずに、送る内容を表示する")
        p.add_argument("--require-ai", action="store_true", help="AIの分析ができなければ終了コード2にする")
        p.add_argument("--mask-file", type=Path, action="append", default=[],
                       help="伏せる語のファイル。1行に1語。重ねて指定できる"
                            "（環境変数 PMO_MASK_TERMS、PMO_MASK_FILE の語と合わせて使う）")
        p.add_argument("--exclude", action="append", default=[], metavar="項目",
                       help=f"送らない項目。コンマで区切るか、重ねて指定する: {'、'.join(EXCLUDABLE)}"
                            "（環境変数 PMO_EXCLUDE の項目と合わせて使う）")
    e = sub.add_parser("eval", help="AIの所見の質か、プロンプト注入への耐性を評価する")
    mode = e.add_mutually_exclusive_group()
    mode.add_argument("--saved", action="store_true", help="保存した応答を採点する。キーは要らない（キーがないときの既定）")
    mode.add_argument("--live", action="store_true", help="実際のモデルで動かして採点する（キーがあるときの既定）")
    e.add_argument("--injection", action="store_true", help="案件データに指示の文を混ぜ、出力が従うかを調べる。キーが要る")
    e.add_argument("--responses", type=Path, help="保存した応答のフォルダ")
    e.add_argument("--record", type=Path, help="実際のモデルの応答を保存するフォルダ")
    e.add_argument("--model", default="", help="モデル名")
    s = sub.add_parser("samples", help="架空の案件データを書き出す")
    s.add_argument("--out", type=Path, default=Path("samples"), help="出力先のフォルダ（既定: samples）")
    s.add_argument("--force", action="store_true", help="同じ名前のファイルを上書きする")
    return parser


@dataclass(frozen=True)
class Source:
    """読み込んだ1案件。"""

    case: Case
    input_hash: str
    one_file: bool


def _load(path: Path, settings: Settings, *, one_file: bool = False) -> Source:
    opened = open_input(path)
    project = load_with(opened, path, load_project)
    catalog = load_catalog()
    return Source(Case(project, analyze(project, catalog), catalog, settings), opened.input_hash, opened.handoff or one_file)


def _file_stem(project_id: str, secrets: tuple[str, ...]) -> str:
    return re.sub(r"[^\w-]+", "_", redact(one_line(project_id), secrets)).strip("_") or "project"


def _keep(path: Path) -> str:
    """前回の出力を、書いた日時を付けた名前に変えて残す。AIの所見は作り直しても同じにならない。"""
    if not path.exists():
        return ""
    kept = path.with_stem(f"{path.stem}-{datetime.fromtimestamp(path.stat().st_mtime).astimezone():%Y%m%d%H%M%S}")
    path.replace(kept)
    return kept.name


def _judgement_lines(case: Case) -> list[str]:
    s = case.analysis["audit"]["summary"]
    return [f"判定処理の勧告: {case.analysis['release']['recommendation']}",
            f"必須試験の充足: {s['valid']}/{s['needed']}件"]


def _open_log(command: str, case: Case, stem: str, folder: Path, source_hash: str) -> runlog.RunLog:
    s = case.settings
    info = case.project["project"]
    header = {
        "edition": "openai", "command": command, "projectId": info["id"], "candidateVersion": info.get("candidateVersion"),
        "inputHash": source_hash, "promptHash": case.prompt_hash, "model": s.model, "ai": s.has_key and not s.no_ai,
        "limits": {"turns": s.max_turns, "calls": s.max_calls, "tokens": s.max_tokens, "seconds": s.timeout_seconds,
                   "requestSeconds": s.request_timeout_seconds, "retries": s.max_retries, "cost": s.max_cost},
        "exclude": list(s.exclude),
    }
    return runlog.RunLog(folder, stem, header, lambda value: redact_deep(value, case.secrets))


def _ai_lines(ai: AiResult) -> list[str]:
    lines: list[str] = []
    if ai.used:
        lines.append(f"AIの分析: {ai.status}（所見{len(ai.findings)}件、除外{len(ai.exclusions)}件、警告{len(ai.warnings)}件）")
    else:
        lines.append(ai.reason if ai.status == "キー未設定" else f"AIの分析: {ai.status}。{ai.reason}")
    if ai.reused:
        lines.append(f"前回の途中経過を使った担当: {'、'.join(ai.reused)}")
    lines += [f"失敗した担当: {a.name}（{a.failure}）" for a in ai.agents if a.failure]
    if ai.unread:
        lines.append(f"AIが読んでいない要求 {len(ai.unread)}件: {'、'.join(ai.unread)}")
    if ai.usage:
        lines += usage.screen_lines(ai.usage)
    if ai.status in ("上限到達", "一部失敗", "失敗"):
        lines.append("完了した担当の結果は残した。同じ入力でもう一度実行すると、残りの担当だけを動かす。")
    return lines


def _write(source: Source, ai: AiResult, log: runlog.RunLog, out: Path, stem: str) -> tuple[list[Path], list[str]]:
    """報告書と所見データを書き、書いた場所と、名前を変えて残した前回の出力を返す。"""
    case, settings = source.case, source.case.settings
    now = datetime.now().astimezone()
    report = report_markdown(case.project, case.analysis, ai, settings, now, case.secrets)
    more: dict[str, Any] = {"recommendation": case.analysis["release"]["recommendation"], "secrets": case.secrets,
                            "run_id": log.run_id, "source_hash": source.input_hash}
    out.mkdir(parents=True, exist_ok=True)
    if source.one_file:
        path = out / result_name(redact_deep(case.project, case.secrets), "openai")
        kept = [_keep(path)]
        dump_json(shared_findings(case.project, ai, settings, now, **more, report=report), path)
        return [path], [k for k in kept if k]
    report_path, findings_path = out / f"{stem}-report.md", out / f"{stem}-findings-openai.json"
    kept = [_keep(report_path), _keep(findings_path)]
    report_path.write_text(report, encoding="utf-8")
    dump_json(findings_json(case.project, ai, settings, now, **more), findings_path)
    return [report_path, findings_path], [k for k in kept if k]


def _analyze_one(path: Path, args: argparse.Namespace, settings: Settings, name: Callable[[str], str]) -> batch.Item:
    """1案件を処理し、結果を画面に出して返す。"""
    source = _load(path, settings, one_file=args.one_file)
    case = source.case
    stem = name(_file_stem(case.project["project"]["id"], case.secrets))
    out = args.out or (path.parent if source.one_file else Path("out"))
    folder = runlog.log_dir(out / "pmo" if source.one_file and not args.out else out, os.environ)
    log = _open_log("analyze", case, stem, folder, source.input_hash)
    try:
        ai = run_analysis(case, log, folder, f"openai_{stem}")
        written, kept = _write(source, ai, log, out, stem)
    except KeyboardInterrupt:
        done = Checkpoint(folder, f"openai_{stem}", case.fingerprint()).names
        log.finish("interrupted", "Ctrl+C で中断した", exitcodes.INTERRUPTED, completed=list(done))
        show(f"完了した担当の結果は残した: {'、'.join(done) or 'なし'}。同じコマンドで、残りの担当だけを動かす。", error=True)
        raise
    except Exception as e:
        log.finish("failed", f"処理中のエラー（{type(e).__name__}）", exitcodes.ERROR)
        raise
    recommendation = str(case.analysis["release"]["recommendation"])
    code = (exitcodes.AI_REQUIRED if args.require_ai and not ai.used else exitcodes.for_recommendation(recommendation))
    log.finish(status_code(ai.status), ai.reason, code, usage=ai.usage, models=list(ai.models), unread=list(ai.unread),
               outputs=[p.name for p in written])
    show("\n".join(_judgement_lines(case)))
    if kept:
        show(f"前回の出力は、名前を変えて残した: {'、'.join(kept)}")
    show("\n".join(_ai_lines(ai)))
    show(f"結果: {written[0]}（GUI版の「AIの結果を読む」で選ぶ）" if source.one_file
         else f"報告書: {written[0]}\n所見データ: {written[1]}")
    show(log.problem or f"実行記録: {log.path}")
    s, counts = case.analysis["audit"]["summary"], case.analysis["counts"]
    total = (ai.usage or {}).get("total") or {}
    return batch.Item(
        str(path), code, case.project["project"]["id"], case.project["project"]["name"], recommendation, s["valid"], s["needed"],
        counts[SEVERITIES[0]], counts[SEVERITIES[1]], ai.status, len(ai.findings), total.get("cost"),
        (ai.usage or {}).get("currency") or "", written[0].name)


def _unique_names() -> Callable[[str], str]:
    """一括の中で同じ案件IDがあっても、前の出力を上書きしない名前にする。"""
    used: set[str] = set()

    def name(stem: str) -> str:
        made, n = stem, 2
        while made in used:
            made, n = f"{stem}_{n}", n + 1
        used.add(made)
        return made

    return name


def _explain(error: Exception) -> str:
    # 判定処理などの想定外の失敗は、本文に案件の内容が混ざりうるため種類だけを出す
    return one_line(str(error)) if isinstance(error, (OSError, ValueError)) else f"処理中のエラー（{type(error).__name__}）"


def cmd_analyze(args: argparse.Namespace, settings: Settings) -> int:
    paths = batch.expand(args.project)
    if args.show_input:
        for path in paths:
            show(render(_load(path, settings).case))
        return exitcodes.OK
    name = _unique_names()
    if len(args.project) == 1 and not args.project[0].is_dir():
        return _analyze_one(paths[0], args, settings, name).code

    def one(path: Path) -> batch.Item:
        show(f"--- {path}")
        try:
            return _analyze_one(path, args, settings, name)
        except Exception as e:
            show(f"エラー: {_explain(e)}", error=True)
            raise

    def masked(item: batch.Item) -> batch.Item:
        def hide(value: str) -> str:
            return redact(value, settings.secrets)

        return replace(item, file=hide(item.file), project_id=hide(item.project_id), name=hide(item.name), error=hide(item.error))

    items = [masked(i) for i in batch.run(paths, one, _explain)]
    out = args.out or Path("out")
    out.mkdir(parents=True, exist_ok=True)
    summary = batch.to_json(items, datetime.now().astimezone().isoformat(timespec="seconds"))
    files = (out / "batch-summary.md", out / "batch-summary.json")
    for file in files:
        _keep(file)
    files[0].write_text(redact(batch.to_markdown(items, text), settings.secrets), encoding="utf-8")
    files[1].write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    show(f"{batch.to_text(items)}\n集計表: {files[0]}、{files[1]}")
    return int(summary["exitCode"])


def cmd_ask(args: argparse.Namespace, settings: Settings) -> int:
    question = args.question.strip()
    if not question:
        raise ValueError("質問が空です。")
    source = _load(args.project, settings)
    case = source.case
    if args.show_input:
        show(render(case, question))
        return exitcodes.OK
    stem = _file_stem(case.project["project"]["id"], case.secrets)
    log = _open_log("ask", case, stem, runlog.log_dir(Path("out"), os.environ), source.input_hash)
    try:
        result = run_question(case, question, log)
    except KeyboardInterrupt:
        log.finish("interrupted", "Ctrl+C で中断した", exitcodes.INTERRUPTED)
        raise
    code = exitcodes.AI_REQUIRED if args.require_ai and not result.answer else exitcodes.OK
    log.finish(status_code(result.status), result.reason, code, usage=result.usage,
               conversation={"question": question, "answer": result.answer, "refs": list(result.refs),
                             "unknowns": list(result.unknowns), "warnings": list(result.warnings)})
    lines = _judgement_lines(case)
    if result.answer:
        lines += [f"AIの回答: {result.answer}", "根拠:"]
        titles = {f["key"]: f["title"] for f in masked_findings(case.analysis, case.secrets)}
        lines += [f"- {key} {titles[key]}" for key in result.refs]
    elif result.status in ("完了", "一部失敗"):
        lines.append("AIの回答: なし")
    else:
        lines.append(result.reason if result.status == "キー未設定" else f"AIの回答: なし。{result.status}: {result.reason}")
    lines += [f"分からないこと（AI）: {u}" for u in result.unknowns]
    lines += [f"警告: {w}" for w in result.warnings]
    lines += [f"失敗した担当: {f}" for f in result.failures]
    if result.unread:
        lines.append(f"AIが読んでいない要求 {len(result.unread)}件: {'、'.join(result.unread)}")
    if result.usage:
        lines += usage.screen_lines(result.usage)
    # AIの文が判定処理の表示を装っても、最後に本物の値が残るようにする
    lines += ["判定処理の値（再掲。AIの文ではない）:", *_judgement_lines(case)]
    show("\n".join(one_line(line) for line in lines))
    return code


def cmd_samples(args: argparse.Namespace) -> int:
    args.out.mkdir(parents=True, exist_ok=True)
    for project in load_samples():
        path = args.out / f"{project['project']['id']}.json"
        if path.exists() and not args.force:
            show(f"既にあるため書き出さない: {path}（上書きは --force）")
            continue
        dump_json(project, path)
        show(f"{path}  {project['project']['name']}")
    return exitcodes.OK


def _ready_output() -> None:
    """表示できない文字で止まらないようにする。日本語を表せない出力先（英語版Windowsなど）は UTF-8 に替える。"""
    for stream in (sys.stdout, sys.stderr):
        if not isinstance(stream, io.TextIOWrapper):
            continue
        try:
            "日本語".encode(stream.encoding or "ascii")
            stream.reconfigure(errors="replace")
        except (UnicodeEncodeError, LookupError):
            stream.reconfigure(encoding="utf-8", errors="replace")


def _settings(args: argparse.Namespace) -> Settings:
    if args.command == "eval":
        return load_settings(model=args.model)
    return load_settings(model=args.model, mask_file=args.mask_file, exclude=args.exclude, no_ai=args.no_ai)


def main(argv: list[str] | None = None) -> int:
    global _hidden
    _hidden = ()
    _ready_output()
    args = build_parser().parse_args(argv)
    try:
        if args.command == "samples":
            return cmd_samples(args)
        load_env_file()
        settings = _settings(args)
        _hidden = settings.terms
        if args.command == "eval":
            return cmd_eval(args, settings, show)
        return cmd_analyze(args, settings) if args.command == "analyze" else cmd_ask(args, settings)
    except ConfigError as e:
        show(f"設定の誤り: {e}", error=True)
    except (OSError, ValueError) as e:
        show(f"エラー: {e}", error=True)
    except KeyboardInterrupt:
        show("中断した。報告書は書き出していない。", error=True)
        return exitcodes.INTERRUPTED
    return exitcodes.ERROR


if __name__ == "__main__":
    sys.exit(main())
