"""コマンドライン。

終了コード: 0 報告書か回答を出した、1 引数・入力・設定・出力の誤り、2 --require-ai の条件を満たさない、またはAIで回答できない。
"""

from __future__ import annotations

import argparse
import io
import json
import logging
import re
import sys
import warnings
from collections.abc import Sequence
from datetime import datetime
from pathlib import Path
from typing import Any, NoReturn, TextIO

from assurance import dump_json, load_project
from assurance.project_io import DATA_DIR

from .case import AREAS, Case, secret_id_note
from .redact import mask_data, mask_text, one_line, strip_controls
from .settings import Settings, SettingsError, load_dotenv_file, load_settings, missing_key

NO_KEY = "APIキー未設定のためAIの分析は行っていない"


class SecretIdError(ValueError):
    """案件IDに認証情報らしい文字列がある。"""


def _say(text: str = "", file: TextIO | None = None) -> None:
    """画面に出す。認証情報と制御文字を除く。"""
    print(mask_text(strip_controls(mask_text(text))), file=file or sys.stdout)


def sample_path(sample_id: str) -> Path:
    return DATA_DIR / "samples" / f"{sample_id}.json"


def _load_case(source: str) -> Case:
    path = Path(source)
    if not path.exists() and re.fullmatch(r"[A-Za-z0-9-]+", source) and sample_path(source).exists():
        path = sample_path(source)
    project = load_project(path)
    if note := secret_id_note(project):
        raise SecretIdError(note)
    return Case(project)


class Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        # 終了コード2は「AIの結果が得られない」に使うため、引数の誤りは1にする
        self.print_usage(sys.stderr)
        _say(f"引数の誤り: {message}", file=sys.stderr)
        self.exit(1)


def _parser() -> argparse.ArgumentParser:
    parser = Parser(prog="python -m pmo_agent", description="AI駆動開発の第三者品質保証・PMO支援")
    sub = parser.add_subparsers(dest="command", required=True, metavar="{analyze,ask,samples}",
                                parser_class=Parser)
    common = Parser(add_help=False)
    common.add_argument("project", help="案件データのJSON。同梱の架空案件は PJ-LIB のように番号でも指定できる")
    common.add_argument("--model", help="モデル名（環境変数 ADK_MODEL より優先）")
    common.add_argument("--show-input", action="store_true", help="AIに送る内容を表示して終わる。送信しない")
    analyze = sub.add_parser("analyze", parents=[common], help="案件を分析し、報告書と所見データを出力する")
    analyze.add_argument("--out", help="出力先のフォルダ（既定: out/案件ID）")
    analyze.add_argument("--no-ai", action="store_true", help="APIキーがあってもAIを使わない")
    analyze.add_argument("--require-ai", action="store_true", help="AIの分析ができなければ終了コード2にする")
    ask = sub.add_parser("ask", parents=[common], help="案件について質問する")
    ask.add_argument("question", help="質問")
    sub.add_parser("samples", help="同梱の架空案件を一覧にする")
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


def _analyze(args: argparse.Namespace) -> int:
    from .report import findings_document, report_markdown
    from .workflow import Outcome, run_analysis

    settings = load_settings(model=args.model)
    case = _load_case(args.project)
    if args.show_input:
        return _show_input(case, settings, None)
    folder = Path(args.out) if args.out else Path("out") / (re.sub(r"[^\w.-]+", "_", one_line(case.id)).strip(".") or "project")
    stamp = _previous(folder, case)
    if args.no_ai:
        outcome = Outcome("skipped", "--no-ai の指定によりAIの分析は行っていない。")
    elif lacking := missing_key(settings):
        outcome = Outcome("skipped", f"{NO_KEY}（{lacking}）。")
    else:
        _say(f"AIの分析を開始する（{settings.model}、上限 {settings.max_llm_calls}回・{settings.timeout:g}秒）。")
        outcome = run_analysis(case, settings)
    now = datetime.now().astimezone()
    try:
        folder.mkdir(parents=True, exist_ok=True)
        kept = _keep(folder, stamp)
        (folder / "report.md").write_text(report_markdown(case, outcome, settings.model, now), encoding="utf-8")
    except OSError as e:
        raise OSError(f"出力先に書き込めません: {folder}（{e.strerror}）") from e
    dump_json(findings_document(case, outcome, settings.model, now), folder / "findings.json")
    checked = outcome.checked
    _say(f"勧告: {case.result['release']['recommendation']}")
    _say(outcome.message)
    if outcome.agents:
        _say(f"AIの所見 {len(checked.findings)}件、除外 {len(checked.excluded)}件、警告 {len(checked.warnings)}件")
    _say(f"報告書: {folder / 'report.md'}\n所見データ: {folder / 'findings.json'}")
    if kept:
        _say(f"前回の出力は {'、'.join(kept)} に残した。")
    return 2 if args.require_ai and outcome.status not in ("done", "partial") else 0


def _ask(args: argparse.Namespace) -> int:
    from .workflow import run_question

    settings = load_settings(model=args.model)
    case = _load_case(args.project)
    if args.show_input:
        return _show_input(case, settings, args.question)
    _say(f"判定処理の勧告: {case.result['release']['recommendation']}")
    if lacking := missing_key(settings):
        _say(f"APIキー未設定（{lacking}）のため、質問には答えられない。", file=sys.stderr)
        return 2
    reply = run_question(case, args.question, settings)
    if reply.error:
        _say(reply.error, file=sys.stderr)
        return 2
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
    _say(f"\n判定処理の値（再掲）: {case.verdict_line()}")
    return 0


def _samples() -> int:
    for path in sorted((DATA_DIR / "samples").glob("*.json")):
        case = Case(load_project(path))
        _say(f"{one_line(case.id)}\t{one_line(case.name)}\t{case.result['release']['recommendation']}\t{path}")
    return 0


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
    try:
        load_dotenv_file()
        if args.command == "samples":
            return _samples()
        return _analyze(args) if args.command == "analyze" else _ask(args)
    except SecretIdError as e:
        _say(str(e), file=sys.stderr)
        return 1
    except (SettingsError, ValueError, OSError) as e:
        _say(f"エラー: {e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        _say("中止した。", file=sys.stderr)
        return 130
