"""コマンドライン。

終了コード: 0 出荷可（勧告を返さないコマンドでは正常終了）、1 引数・入力・設定・出力の誤り、2 --require-ai の条件を満たさない、
3 出荷保留、4 一括で一部が失敗、5 評価の基準割れ、130 Ctrl+C。
"""

from __future__ import annotations

import argparse
import io
import json
import logging
import os
import re
import sys
import warnings
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import TYPE_CHECKING, Any, NoReturn, TextIO

from assurance import dump_json, load_project
from assurance.project_io import DATA_DIR
from common import batch, exitcodes, findings, handoff
from common.findings import LABELS, USED
from common.masking import EXCLUDABLE
from common.resume import Checkpoint
from common.runlog import LOG_ENV, log_dir
from common.runlog import RunLog as RunRecord
from common.usage import screen_lines

from .case import AREAS, Case, secret_id_note
from .redact import configure, mask_data, mask_text, one_line, strip_controls
from .settings import Settings, SettingsError, load_dotenv_file, load_settings, missing_key

if TYPE_CHECKING:
    from .workflow import Outcome

EDITION = "adk"
NO_KEY = "APIキー未設定のためAIの分析は行っていない"


class SecretIdError(ValueError):
    """案件IDに認証情報らしい文字列がある。"""


def _say(text: str = "", file: TextIO | None = None) -> None:
    """画面に出す。認証情報と制御文字を除く。"""
    print(mask_text(strip_controls(mask_text(text))), file=file or sys.stdout)


def sample_path(sample_id: str) -> Path:
    return DATA_DIR / "samples" / f"{sample_id}.json"


@dataclass(frozen=True)
class Source:
    """読み込んだ案件と、その置き場所。"""

    case: Case
    path: Path
    handoff: bool


def _find(source: str) -> Path:
    """案件の場所。ファイルがなければ、同梱の架空案件の番号として探す。"""
    path = Path(source)
    if not path.exists() and re.fullmatch(r"[A-Za-z0-9-]+", source) and sample_path(source).exists():
        return sample_path(source)
    return path


def _is_handoff(path: Path) -> bool:
    """ブラウザ版の受渡しファイルか。読めないファイルの理由は、案件データとして読むときに示す。"""
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError, RecursionError):
        return False
    return isinstance(data, dict) and data.get("schema") == handoff.HANDOFF


def _load(path: Path, settings: Settings) -> Source:
    """案件データか、ブラウザ版の受渡しファイルを読む。"""
    is_handoff = _is_handoff(path)
    if is_handoff:
        try:
            opened = handoff.open_input(path)
            with TemporaryDirectory() as folder:  # 検査は load_project に任せる。中身だけを渡す
                inner = Path(folder) / "project.json"
                dump_json(opened.data, inner)
                project = load_project(inner)
        except RecursionError:
            raise ValueError(f"JSON の入れ子が深すぎる: {path}") from None
    else:
        project = load_project(path)
    if note := secret_id_note(project):
        raise SecretIdError(note)
    return Source(Case(project, exclude=settings.exclude), path, is_handoff)


class Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        # 終了コード2は「AIの結果が得られない」に使うため、引数の誤りは1にする
        self.print_usage(sys.stderr)
        _say(f"引数の誤り: {message}", file=sys.stderr)
        self.exit(1)


def _parser() -> argparse.ArgumentParser:
    parser = Parser(prog="python -m pmo_agent", description="AI駆動開発の第三者品質保証・PMO支援")
    sub = parser.add_subparsers(dest="command", required=True, metavar="{analyze,ask,samples,eval}",
                                parser_class=Parser)
    common = Parser(add_help=False)
    common.add_argument("--model", help="モデル名（環境変数 ADK_MODEL より優先）")
    common.add_argument("--no-ai", action="store_true", help="APIキーがあってもAIを使わない")
    common.add_argument("--require-ai", action="store_true", help="AIの結果を得られなければ終了コード2にする")
    common.add_argument("--show-input", action="store_true", help="AIに送る内容を表示して終わる。送信しない")
    common.add_argument("--mask-file", help="伏せる語のファイル。1行1語、UTF-8（環境変数 PMO_MASK_TERMS の語と合わせて使う）")
    common.add_argument("--exclude", help=f"AIに送らない項目。コンマ区切りで {'、'.join(EXCLUDABLE)} から選ぶ")
    sources = "案件データのJSONか、それを入れたフォルダ。同梱の架空案件は PJ-LIB のように番号でも指定できる"
    analyze = sub.add_parser("analyze", parents=[common], help="案件を分析し、報告書と所見データを出力する")
    analyze.add_argument("projects", nargs="+", metavar="project", help=f"{sources}。複数を指定すると一括で処理する")
    analyze.add_argument("--out", help="出力先のフォルダ（既定: out/案件ID）")
    analyze.add_argument("--one-file", action="store_true", help="報告書と所見データを1つのファイルにし、案件データの隣に書く")
    ask = sub.add_parser("ask", parents=[common], help="案件について質問する")
    ask.add_argument("project", help=sources)
    ask.add_argument("question", help="質問")
    samples = sub.add_parser("samples", help="同梱の架空案件を書き出し、一覧にする")
    samples.add_argument("--out", default="samples", help="出力先のフォルダ（既定: samples）")
    samples.add_argument("--force", action="store_true", help="同じ名前のファイルを上書きする")
    evaluate = sub.add_parser("eval", help="AIの所見の質か、注入への耐性を評価する")
    how = evaluate.add_mutually_exclusive_group()
    how.add_argument("--saved", action="store_true", help="保存した応答を採点する（既定。キーは要らない）")
    how.add_argument("--live", action="store_true", help="実際のモデルを動かして採点する")
    how.add_argument("--injection", action="store_true", help="指示の文を混ぜた案件で実際のモデルを動かし、従った例を数える")
    evaluate.add_argument("--responses", help="採点する応答のフォルダ")
    evaluate.add_argument("--record", help="--live の応答を保存するフォルダ")
    evaluate.add_argument("--model", help="モデル名")
    return parser


def sent_content(case: Case, question: str | None = None) -> list[tuple[str, Any]]:
    """AIに送る可能性のある内容。実行時と同じ関数から作り、伏せ字にする。"""
    from .prompts import ask_instruction, chief_instruction, specialist_instruction
    from .tools import build_tools
    from .workflow import SPECIALIST_PROMPT

    def read(area: Any) -> dict[str, Any]:
        return {t.__name__: t("ALL") if t.__name__ == "list_findings" else t() for t in build_tools(case, area)}

    if question is not None:
        sections: list[tuple[str, Any]] = [
            ("質問への回答", {"指示文": ask_instruction(case), "質問": question, "道具が返す内容": read(None)})]
    else:
        sections = [(a.name, {"指示文": specialist_instruction(case, a), "依頼": SPECIALIST_PROMPT,
                              "道具が返す内容": read(a)}) for a in AREAS]
        sections.append(("統括PMO", {
            "指示文": chief_instruction(case),
            "入力": {"judgement": case.judgement(), "specialists": "4担当の回答のうち、照合に通った所見",
                   "failed": "結果を得られなかった担当の名前"}}))
    return [(name, mask_data(body)) for name, body in sections]


def _show_input(case: Case, settings: Settings, question: str | None) -> int:
    _say(f"送信先のモデル: {settings.model}（この操作では送信しない）")
    for name, body in sent_content(case, question):
        _say(f"\n===== {name} =====")
        for label, value in body.items():
            _say(f"--- {label}")
            # 値は伏せ字にしてある
            _say(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=1))
    return 0


def _previous(folder: Path, case: Case) -> str:
    """出力先に残っている前回の出力の日時。ほかの案件の出力があれば断る。"""
    old = folder / "findings.json"
    if not old.exists():
        # 所見データがなく報告書だけが残っている場合は、報告書を書いた日時を使う
        lone = folder / "report.md"
        return f"{datetime.fromtimestamp(lone.stat().st_mtime).astimezone():%Y%m%d%H%M%S}" if lone.exists() else ""
    try:
        data = json.loads(old.read_text(encoding="utf-8"))
        owner, at = data.get("projectId"), str(data.get("generatedAt") or "")
    except (OSError, ValueError, AttributeError):
        owner, at = None, ""
    if owner != mask_text(case.id):
        raise ValueError(f"出力先にほかの案件の出力がある: {folder}（案件 {one_line(owner or '不明')}）。--out で別のフォルダを指定する。")
    return re.sub(r"\D", "", at)[:14] or "前回"


def _keep(folder: Path, stamp: str) -> list[str]:
    """前回の出力を、日時を付けた名前に変えて残す。AIの所見は作り直しても同じにならない。"""
    kept = []
    for name in ("report.md", "findings.json"):
        old = folder / name
        if stamp and old.exists():
            kept.append(old.replace(old.with_stem(f"{old.stem}-{stamp}")).name)
    return kept


def _masked_id(case: Case) -> str:
    return re.sub(r"[^\w.-]+", "_", one_line(case.id)).strip(".") or "project"


def _write(source: Source, folder: Path, one_file: bool, stamp: str, parts: tuple[str, dict[str, Any]]) -> tuple[Path, Path, list[str]]:
    """報告書と所見データを書く。前回の出力は名前を変えて残す。"""
    report, document = parts
    try:
        folder.mkdir(parents=True, exist_ok=True)
        if one_file:
            path = folder / handoff.result_name(mask_data({"project": source.case.info}), EDITION)
            kept = []
            if path.exists():
                at = datetime.fromtimestamp(path.stat().st_mtime).astimezone()
                kept = [path.replace(path.with_name(f"{at:%Y%m%d%H%M%S}-{path.name}")).name]
            dump_json({**document, "report": report}, path)
            return path, path, kept
        kept = _keep(folder, stamp)
        (folder / "report.md").write_text(report, encoding="utf-8")
    except OSError as e:
        raise OSError(f"出力先に書き込めません: {folder}（{e.strerror}）") from e
    dump_json(findings.compat(document, document["status"]), folder / "findings.json")
    return folder / "report.md", folder / "findings.json", kept


def _outcome(args: argparse.Namespace, settings: Settings, case: Case, record: RunRecord, logs: Path) -> Outcome:
    from .workflow import Outcome, fingerprint, run_analysis

    if args.no_ai:
        return Outcome("no-ai", "--no-ai の指定によりAIの分析は行っていない。")
    if lacking := missing_key(settings):
        return Outcome("no-ai", f"{NO_KEY}（{lacking}）。")
    _say(f"AIの分析を開始する（{settings.model}、上限 {settings.max_llm_calls}回・{settings.timeout:g}秒）。")
    checkpoint = Checkpoint(logs, handoff.safe_name(one_line(case.id), "project"), fingerprint(case, settings))
    return run_analysis(case, settings, record, checkpoint)


def _analyze_one(args: argparse.Namespace, settings: Settings, path: Path, folder: Path | None, logs: Path | None) -> batch.Item:
    """1案件を分析して書き出す。folder がなければ、案件に合わせて決める。"""
    from .report import findings_document, report_markdown
    from .workflow import prompt_hash

    source = _load(path, settings)
    case = source.case
    one_file = args.one_file or source.handoff
    if args.show_input:
        _show_input(case, settings, None)
        return batch.Item(str(path), exitcodes.OK)
    if folder is None:
        folder = path.parent if one_file else Path("out") / _masked_id(case)
    if logs is None:
        logs = log_dir(folder if args.out or one_file else Path("out"), os.environ)
    stamp = "" if one_file else _previous(folder, case)
    record = RunRecord(logs, handoff.safe_name(one_line(case.id), "project"), {
        "edition": EDITION, "command": "analyze", "projectId": case.id, "candidateVersion": case.info.get("candidateVersion"),
        "inputHash": handoff.input_hash(case.project), "promptHash": prompt_hash(case), "model": settings.model,
        "limits": {"llmCalls": settings.max_llm_calls, "tokens": settings.max_tokens, "seconds": settings.timeout,
                   "agentSeconds": settings.agent_timeout, "cost": settings.max_cost},
        "exclude": list(settings.exclude)}, mask_data)
    try:
        outcome = _outcome(args, settings, case, record, logs)
        now = datetime.now().astimezone()
        document = findings_document(case, outcome, settings, now, record.run_id)
        parts = (report_markdown(case, outcome, settings.model, now), document)
        report, data, kept = _write(source, folder, one_file, stamp, parts)
    except Exception as e:
        record.finish("failed", str(e), exitcodes.ERROR, errorType=type(e).__name__)
        raise
    recommendation = str(case.result["release"]["recommendation"])
    code = exitcodes.for_recommendation(recommendation)
    if args.require_ai and outcome.status not in USED:
        code = exitcodes.AI_REQUIRED
    if outcome.interrupted:
        code = exitcodes.INTERRUPTED
    record.finish(outcome.status, outcome.message, code, usage=document["usage"], modelsActual=document["models"]["actual"])
    _report_screen(case, outcome, document, record)
    _say(f"報告書と所見データ: {report}" if one_file else f"報告書: {report}\n所見データ: {data}")
    if kept:
        _say(f"前回の出力は {'、'.join(kept)} に残した。")
    summary = case.result["audit"]["summary"]
    counts, cost = case.result["counts"], (document["usage"] or {}).get("total", {}).get("cost")
    return batch.Item(
        str(path), code, one_line(case.id), one_line(case.name), recommendation, summary["valid"], summary["needed"],
        counts["Critical"], counts["High"], LABELS[outcome.status], len(document["findings"]), cost,
        outcome.log.ledger.currency, str(report))


def _report_screen(case: Case, outcome: Outcome, document: dict[str, Any], record: RunRecord) -> None:
    checked = outcome.checked
    _say(f"勧告: {case.result['release']['recommendation']}")
    _say(f"AIの分析: {LABELS[outcome.status]}。{outcome.message}")
    if outcome.agents:
        _say(f"AIの所見 {len(checked.findings)}件、除外 {len(checked.excluded)}件、警告 {len(checked.warnings)}件")
    if document["usage"]:
        _say("\n".join(screen_lines(document["usage"])))
    _say(record.problem or f"実行記録: {record.path}")


def _analyze(args: argparse.Namespace, settings: Settings) -> int:
    found = [_find(p) for p in args.projects]
    if len(found) == 1 and not found[0].is_dir():
        return _analyze_one(args, settings, found[0], Path(args.out) if args.out else None, None).code
    return _analyze_many(args, settings, batch.expand(found))


def _analyze_many(args: argparse.Namespace, settings: Settings, paths: list[Path]) -> int:
    """複数の案件を1件ずつ処理し、集計表を書く。1件の失敗では止めない。"""
    root = Path(args.out or "out")
    logs = log_dir(root, os.environ)
    items: list[batch.Item] = []
    used: set[str] = set()

    def one(path: Path) -> batch.Item:
        _say(f"\n===== {len(items) + 1}/{len(paths)} {path.name} =====")
        name = base = _masked_id(_load(path, settings).case)
        if name in used:  # 同じ案件IDのファイルが2つあっても、片方の出力で上書きしない
            name = next(n for i in range(2, len(paths) + 2) if (n := f"{base}-{i}") not in used)
        used.add(name)
        return _analyze_one(args, settings, path, root / name, logs)

    interrupted = False
    for path in paths:
        if interrupted:
            items.append(batch.Item(str(path), exitcodes.INTERRUPTED, error="中断したため実行していない"))
            continue
        try:
            (item,) = batch.run([path], one, lambda e: mask_text(one_line(e)))
        except KeyboardInterrupt:
            item = batch.Item(str(path), exitcodes.INTERRUPTED, error="操作（Ctrl+C）により中断した")
        items.append(item)
        interrupted = item.code == exitcodes.INTERRUPTED
        if item.error:
            _say(f"失敗: {item.error}", file=sys.stderr)
    if args.show_input:
        return exitcodes.for_batch([i.code for i in items])
    from .report import escape

    root.mkdir(parents=True, exist_ok=True)
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    (root / "batch-summary.md").write_text(batch.to_markdown([_masked_item(i) for i in items], escape), encoding="utf-8")
    dump_json(batch.to_json([_masked_item(i) for i in items], now), root / "batch-summary.json")
    _say(f"\n{batch.to_text(items)}\n集計表: {root / 'batch-summary.md'}")
    return exitcodes.INTERRUPTED if interrupted else exitcodes.for_batch([i.code for i in items])


def _masked_item(item: batch.Item) -> batch.Item:
    return replace(item, file=mask_text(item.file), project_id=mask_text(item.project_id), name=mask_text(item.name),
                   report=mask_text(item.report), error=mask_text(item.error))


def _ask(args: argparse.Namespace, settings: Settings) -> int:
    if not args.question.strip():
        raise ValueError("質問が空です。")
    case = _load(_find(args.project), settings).case
    if args.show_input:
        return _show_input(case, settings, args.question)
    _say(f"判定処理の勧告: {case.result['release']['recommendation']}")
    failed = exitcodes.AI_REQUIRED if args.require_ai else exitcodes.OK
    if args.no_ai:
        _say("--no-ai の指定により、質問には答えていない。", file=sys.stderr)
        return failed
    if lacking := missing_key(settings):
        _say(f"APIキー未設定（{lacking}）のため、質問には答えられない。", file=sys.stderr)
        return failed
    from .plugin import RunLog
    from .workflow import run_question

    # 質問の記録は、置き場所を指定したときだけ残す。出力先の指定がなく、作業中のフォルダを汚すため
    folder = Path(os.environ[LOG_ENV]).expanduser() if os.environ.get(LOG_ENV, "").strip() else None
    record = RunRecord(folder, f"{handoff.safe_name(one_line(case.id), 'project')}_ask", {
        "edition": EDITION, "command": "ask", "projectId": case.id, "model": settings.model}, mask_data)
    log = RunLog(settings.new_ledger(), record)
    reply = run_question(case, args.question, settings, log)
    usage = log.ledger.to_dict()
    record.finish("failed" if reply.error else "done", reply.error, failed if reply.error else exitcodes.OK, usage=usage)
    if reply.error:
        _say(reply.error, file=sys.stderr)
        _say("\n".join(screen_lines(usage)))
        return failed
    _say(f"\n回答（AI）: {reply.answer}\n\n根拠（判定処理の所見）:")
    for key in reply.refs:
        finding = case.resolve(key)
        if finding:
            _say(one_line(f"- {key} [{finding['severity']}] {finding['title']}: {finding['evidence']}"))
    if not reply.refs:
        _say("- なし。この回答は判定結果で裏付けられていない。")
    for unknown in reply.unknowns:
        _say(f"未確認（AI）: {unknown}")
    if reply.absent:
        _say(f"警告: AIが挙げたが、判定結果にない根拠を除いた: {'、'.join(reply.absent[:3])}")
    _say("\n".join(["", *screen_lines(usage)]))
    _say(f"\n判定処理の値（再掲）: {case.verdict_line()}")
    return exitcodes.OK


def _samples(args: argparse.Namespace) -> int:
    folder = Path(args.out)
    folder.mkdir(parents=True, exist_ok=True)
    for source in sorted((DATA_DIR / "samples").glob("*.json")):
        case, path = Case(load_project(source)), folder / source.name
        kept = path.exists() and not args.force
        if not kept:
            path.write_bytes(source.read_bytes())
        note = "（既にあるため書き出さない。上書きは --force）" if kept else ""
        _say(f"{one_line(case.id)}\t{one_line(case.name)}\t{case.result['release']['recommendation']}\t{path}{note}")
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


def main(argv: Sequence[str] | None = None) -> int:
    """入口。終了コードを返す。"""
    _ready_output()
    args = _parser().parse_args(argv)
    logging.getLogger("google_adk").setLevel(logging.CRITICAL)
    logging.getLogger("google_genai").setLevel(logging.ERROR)
    warnings.filterwarnings("ignore", module=r"google\.adk")
    configure()
    try:
        if args.command == "samples":
            return _samples(args)
        load_dotenv_file()
        settings = load_settings(model=args.model, mask_file=getattr(args, "mask_file", None),
                                 exclude=getattr(args, "exclude", None))
        configure(settings.mask_terms, os.environ)
        if args.command == "eval":
            from .evaluate import run_eval

            return run_eval(args, settings, _say)
        return _analyze(args, settings) if args.command == "analyze" else _ask(args, settings)
    except SecretIdError as e:
        _say(str(e), file=sys.stderr)
        return exitcodes.ERROR
    except (SettingsError, ValueError, OSError) as e:
        _say(f"エラー: {e}", file=sys.stderr)
        return exitcodes.ERROR
    except KeyboardInterrupt:
        _say("中止した。", file=sys.stderr)
        return exitcodes.INTERRUPTED
    finally:
        configure()
