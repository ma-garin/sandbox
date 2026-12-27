"""コマンド行の入口。"""

from __future__ import annotations

import argparse
import io
import os
import re
import sys
from datetime import datetime
from pathlib import Path
from typing import NoReturn

from assurance import analyze, dump_json, load_catalog, load_project, load_samples

from .config import ConfigError, Settings, load_env_file, load_settings
from .preview import render
from .redact import one_line, redact, screen
from .report import findings_json, report_markdown
from .runner import Case, run_analysis, run_question
from .views import masked_findings

EXIT_OK = 0
EXIT_ERROR = 1
EXIT_AI_REQUIRED = 2


def _secrets() -> tuple[str, ...]:
    return (os.environ.get("OPENAI_API_KEY", "").strip(),)


def show(value: str, *, error: bool = False) -> None:
    """画面への出力はすべてここを通し、認証情報と制御文字を除く。"""
    print(screen(value, _secrets()), file=sys.stderr if error else sys.stdout)


class Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        # 終了コード2は「AIの分析ができなかった」に使うため、引数の誤りは1にする
        self.print_usage(sys.stderr)
        self.exit(EXIT_ERROR, screen(f"引数の誤り: {message}\n", _secrets()))


def build_parser() -> argparse.ArgumentParser:
    parser = Parser(prog="python -m pmo_agents", description="AI開発案件の判定結果を読み解き、報告書を作る。")
    sub = parser.add_subparsers(dest="command", required=True, parser_class=Parser)
    a = sub.add_parser("analyze", help="判定とAIの分析を行い、報告書と所見データを書き出す")
    a.add_argument("project", type=Path, help="案件データのJSON")
    a.add_argument("--out", type=Path, default=Path("out"), help="出力先のフォルダ（既定: out）")
    q = sub.add_parser("ask", help="案件について質問する")
    q.add_argument("project", type=Path, help="案件データのJSON")
    q.add_argument("question", help="質問")
    for p in (a, q):
        p.add_argument("--show-input", action="store_true", help="送信せずに、送る内容を表示する")
        p.add_argument("--require-ai", action="store_true", help="AIの分析ができなければ終了コード2にする")
    s = sub.add_parser("samples", help="架空の案件データを書き出す")
    s.add_argument("--out", type=Path, default=Path("samples"), help="出力先のフォルダ（既定: samples）")
    s.add_argument("--force", action="store_true", help="同じ名前のファイルを上書きする")
    return parser


def _load(path: Path, settings: Settings) -> Case:
    project = load_project(path)
    catalog = load_catalog()
    return Case(project, analyze(project, catalog), catalog, settings)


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


def cmd_analyze(args: argparse.Namespace, settings: Settings) -> int:
    case = _load(args.project, settings)
    if args.show_input:
        show(render(case))
        return EXIT_OK
    args.out.mkdir(parents=True, exist_ok=True)
    ai = run_analysis(case)
    now = datetime.now().astimezone()
    stem = _file_stem(case.project["project"]["id"], case.secrets)
    report_path = args.out / f"{stem}-report.md"
    findings_path = args.out / f"{stem}-findings-openai.json"
    kept = [name for name in (_keep(report_path), _keep(findings_path)) if name]
    report_path.write_text(report_markdown(case.project, case.analysis, ai, settings, now), encoding="utf-8")
    dump_json(findings_json(case.project, ai, settings, now), findings_path)
    show("\n".join(_judgement_lines(case)))
    if kept:
        show(f"前回の出力は、名前を変えて残した: {'、'.join(kept)}")
    if ai.used:
        show(f"AIの分析: {ai.status}（所見{len(ai.findings)}件、除外{len(ai.exclusions)}件、警告{len(ai.warnings)}件）")
    else:
        show(ai.reason if ai.status == "キー未設定" else f"AIの分析: {ai.status}。{ai.reason}")
    for agent in ai.agents:
        if agent.failure:
            show(f"失敗した担当: {agent.name}（{agent.failure}）")
    show(f"報告書: {report_path}\n所見データ: {findings_path}")
    return EXIT_AI_REQUIRED if args.require_ai and not ai.used else EXIT_OK


def cmd_ask(args: argparse.Namespace, settings: Settings) -> int:
    question = args.question.strip()
    if not question:
        raise ValueError("質問が空です。")
    case = _load(args.project, settings)
    if args.show_input:
        show(render(case, question))
        return EXIT_OK
    result = run_question(case, question)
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
    # AIの文が判定処理の表示を装っても、最後に本物の値が残るようにする
    lines += ["判定処理の値（再掲。AIの文ではない）:", *_judgement_lines(case)]
    show("\n".join(one_line(line) for line in lines))
    return EXIT_AI_REQUIRED if args.require_ai and not result.answer else EXIT_OK


def cmd_samples(args: argparse.Namespace) -> int:
    args.out.mkdir(parents=True, exist_ok=True)
    for project in load_samples():
        path = args.out / f"{project['project']['id']}.json"
        if path.exists() and not args.force:
            show(f"既にあるため書き出さない: {path}（上書きは --force）")
            continue
        dump_json(project, path)
        show(f"{path}  {project['project']['name']}")
    return EXIT_OK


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


def main(argv: list[str] | None = None) -> int:
    _ready_output()
    args = build_parser().parse_args(argv)
    try:
        if args.command == "samples":
            return cmd_samples(args)
        load_env_file()
        settings = load_settings()
        return cmd_analyze(args, settings) if args.command == "analyze" else cmd_ask(args, settings)
    except ConfigError as e:
        show(f"設定の誤り: {e}", error=True)
    except (OSError, ValueError) as e:
        show(f"エラー: {e}", error=True)
    except KeyboardInterrupt:
        show("中断した。報告書は書き出していない。", error=True)
        return 130
    return EXIT_ERROR


if __name__ == "__main__":
    sys.exit(main())
