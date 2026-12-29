"""一括分析の Workflow。

START → 専門担当4体（並行） → JoinNode → 照合 → 統括PMO → 確定

専門担当の LlmAgent は関数ノードの中から ctx.run_node で動かす。LlmAgent を直接並べると、
1体の失敗で Workflow 全体が止まり、残りの担当も取り消されるため。
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from google.adk.agents import LlmAgent
from google.adk.agents.context import Context
from google.adk.agents.invocation_context import LlmCallsLimitExceededError
from google.adk.agents.run_config import RunConfig
from google.adk.apps import App
from google.adk.events import Event
from google.adk.runners import InMemoryRunner
from google.adk.workflow import START, FunctionNode, JoinNode, NodeTimeoutError, Workflow
from google.genai import types
from pydantic import ValidationError

from common.handoff import input_hash, text_hash
from common.resume import Checkpoint
from common.runlog import RunLog as RunRecord

from .case import AREAS, CHIEF, Area, Case
from .models import build_model, generation_config
from .plugin import GuardPlugin, LimitReachedError, RunLog
from .prompts import ask_instruction, chief_instruction, specialist_instruction
from .redact import mask_data, one_line
from .schemas import MAX_UNKNOWNS, Answer, Brief, SpecialistReport
from .settings import Settings
from .tools import build_tools
from .verify import MAX_REF, Checked, Verifier

Dict = dict[str, Any]
SPECIALIST_PROMPT = "担当範囲を分析し、所見を返す。"
REUSED = "（前回の実行で完了した結果を使った）"


@dataclass
class Outcome:
    """AIの分析の結末。"""

    status: str  # done / partial / failed / aborted / no-ai
    message: str
    agents: list[Dict] = field(default_factory=list)
    checked: Checked = field(default_factory=Checked)
    log: RunLog = field(default_factory=RunLog)
    interrupted: bool = False
    raw: Dict = field(default_factory=dict)
    """照合する前の出力。担当の名前ごと。評価用に保存するときだけ使う。"""


def _chain(error: BaseException) -> list[BaseException]:
    """ADK が包んだ例外を、外側から順にたどる。"""
    found: list[BaseException] = []
    current: BaseException | None = error
    while isinstance(current, BaseException) and all(current is not e for e in found):
        found.append(current)
        current = getattr(current, "error", None) or current.__cause__
    return found


def root_error(error: BaseException) -> BaseException:
    """ノードの失敗として包まれた例外から、元の例外を取り出す。"""
    while isinstance(inner := getattr(error, "error", None), BaseException) and inner is not error:
        error = inner
    return error


def limit_reason(error: BaseException, settings: Settings) -> str | None:
    """上限到達による失敗なら、その説明を返す。"""
    for e in _chain(error):
        if isinstance(e, LlmCallsLimitExceededError):
            return f"AIの呼出し回数の上限（{settings.max_llm_calls}回）"
        if isinstance(e, LimitReachedError):
            return str(e)
    return None


def describe_error(error: BaseException) -> str:
    """失敗の理由を利用者向けの文にする。応答の本文は載せない。"""
    code = getattr(error, "code", None) or getattr(error, "status_code", None)
    if isinstance(error, (TimeoutError, NodeTimeoutError)) or "Timeout" in type(error).__name__:
        return "時間切れ（応答がない）"
    if isinstance(error, (ValidationError, json.JSONDecodeError)):
        return "応答の形式が不正（決めた型のJSONではない）"
    messages = {400: "要求が受け付けられない（400）。APIキーとモデル名を確認する", 401: "認証エラー（401）",
                403: "権限エラー（403）", 404: "モデルが見つからない（404）", 429: "利用量の制限（429）"}
    if isinstance(code, int):
        return messages.get(code) or (f"AI側のサーバーエラー（{code}）" if code >= 500 else f"通信エラー（{code}）")
    if "Connect" in type(error).__name__:
        return "接続できない"
    return f"実行エラー（{type(error).__name__}）"


def _agent(name: str, description: str, instruction: str, schema: type, settings: Settings,
           tools: list[Callable[..., Dict]]) -> LlmAgent:
    return LlmAgent(
        name=name, description=description, model=build_model(settings),
        instruction=lambda _ctx: instruction,  # 文字列で渡すと波括弧が変数として展開される
        tools=list(tools), output_schema=schema, include_contents="none",
        generate_content_config=generation_config(settings), timeout=settings.agent_timeout,
        disallow_transfer_to_parent=True, disallow_transfer_to_peers=True,
    )


def build_specialist(case: Case, area: Area, settings: Settings) -> LlmAgent:
    return _agent(f"{area.id}_agent", area.name, specialist_instruction(case, area), SpecialistReport, settings,
                  build_tools(case, area))


def build_chief(case: Case, settings: Settings) -> LlmAgent:
    return _agent("chief_agent", CHIEF, chief_instruction(case), Brief, settings, [])


def prompt_hash(case: Case) -> str:
    """指示文と出力の型の版。案件データは含めない。"""
    schemas = [json.dumps(m.model_json_schema(), ensure_ascii=False, sort_keys=True) for m in (SpecialistReport, Brief)]
    return text_hash(*(specialist_instruction(case, a) for a in AREAS), chief_instruction(case), SPECIALIST_PROMPT, *schemas)


def fingerprint(case: Case, settings: Settings) -> str:
    """途中経過を使い回してよい条件。案件、判定結果、指示文、モデル、伏せる語、送らない項目のどれが変わっても別になる。"""
    result = json.dumps(case.result, ensure_ascii=False, sort_keys=True, default=str)
    return text_hash(input_hash(case.project), result, prompt_hash(case), settings.model, str(settings.max_output_tokens),
                     "\n".join(sorted(settings.mask_terms)), "\n".join(settings.exclude))


def chief_input(case: Case, checked: dict[str, list[Dict]], failed: list[str]) -> str:
    """統括に渡す入力。照合済みの所見だけを含む。"""
    fields = ("severity", "title", "target", "evidence", "interpretation", "cause", "action", "owner", "question",
              "refs")
    data = {"judgement": case.judgement(), "failed": failed,
            "specialists": {n: [{k: f[k] for k in fields} for f in rows] for n, rows in checked.items()}}
    return json.dumps(mask_data(data, case.send_terms), ensure_ascii=False)


async def _attempt(ctx: Context, agent: LlmAgent, prompt: str, settings: Settings, name: str,
                   record: RunRecord | None, checkpoint: Checkpoint) -> Dict:
    """エージェントを1体動かす。上限到達は全体の中断として送出し、ほかの失敗は結果として返す。

    同じ入力で完了した結果が残っていれば、AIを呼ばずに使う。
    """
    key = text_hash(prompt)
    saved = checkpoint.get(name)
    if isinstance(saved, dict) and saved.get("prompt") == key and isinstance(saved.get("output"), dict):
        if record:
            record.agent_start(name)
            record.event("reuse", name)
            record.agent_end(name, "reused")
        return {"output": saved["output"], "reused": True}
    if record:
        record.agent_start(name)
    try:
        output = await ctx.run_node(agent, prompt, use_sub_branch=True)
    except Exception as e:
        reached = limit_reason(e, settings)
        reason = f"{reached}に達した" if reached else describe_error(root_error(e))
        if record:
            record.agent_end(name, "aborted" if reached else "failed", reason, type=type(root_error(e)).__name__)
        if reached:
            raise
        return {"error": reason}
    if not isinstance(output, dict):
        if record:
            record.agent_end(name, "failed", "応答が空")
        return {"error": "応答が空"}
    output = mask_data(output)
    checkpoint.save(name, {"prompt": key, "output": output})
    if record:
        record.agent_end(name, "done")
    return {"output": output}


def build_workflow(case: Case, settings: Settings, record: RunRecord | None = None,
                   checkpoint: Checkpoint | None = None) -> Workflow:
    """一括分析の Workflow を組み立てる。最後の出力は Checked と担当ごとの状態。"""
    saved = checkpoint if checkpoint is not None else Checkpoint(None, "", "")

    def specialist_node(area: Area) -> FunctionNode:
        agent = build_specialist(case, area, settings)

        async def run(ctx: Context) -> Dict:
            return await _attempt(ctx, agent, SPECIALIST_PROMPT, settings, area.name, record, saved)

        return FunctionNode(func=run, name=area.id, rerun_on_resume=True)

    async def reconcile(ctx: Context, node_input: Dict) -> Dict:
        """専門担当の所見を照合し、統括に渡して、その要約も照合する。"""
        verifier = Verifier(case)
        agents: list[Dict] = []
        accepted: dict[str, list[Dict]] = {}
        raw: Dict = {}
        for area in AREAS:
            reply = node_input.get(area.id) or {"error": "応答が空"}
            if "error" in reply:
                agents.append({"name": area.name, "ok": False, "reason": reply["error"]})
                continue
            raw[area.name] = reply["output"]
            accepted[area.name] = verifier.specialist(area.name, reply["output"]["findings"])
            note = REUSED if reply.get("reused") else ""
            agents.append({"name": area.name, "ok": True, "reason": f"根拠を照合できた所見{len(accepted[area.name])}件{note}"})
        failed = [a["name"] for a in agents if not a["ok"]]
        if accepted:
            reply = await _attempt(ctx, chief, chief_input(case, accepted, failed), settings, CHIEF, record, saved)
            if "error" in reply:
                agents.append({"name": CHIEF, "ok": False, "reason": reply["error"]})
            else:
                raw[CHIEF] = reply["output"]
                verifier.summary(reply["output"])
                note = REUSED if reply.get("reused") else ""
                agents.append({"name": CHIEF, "ok": True,
                               "reason": f"決裁事項{len(verifier.checked.brief['decisions'])}件{note}"})
        else:
            agents.append({"name": CHIEF, "ok": False, "reason": "専門担当の結果がないため実行していない"})
        checked = verifier.finish()
        return {"agents": agents, "findings": checked.findings, "brief": checked.brief,
                "excluded": checked.excluded, "warnings": checked.warnings, "raw": raw}

    chief = build_chief(case, settings)
    specialists = tuple(specialist_node(a) for a in AREAS)
    return Workflow(
        name="aidd_assurance", description="AI駆動開発の第三者品質保証の一括分析",
        edges=[(START, specialists, JoinNode(name="join"),
                FunctionNode(func=reconcile, name="reconcile", rerun_on_resume=True))],
    )


async def _last_output(runner: InMemoryRunner, text: str, settings: Settings, author: str) -> Any:
    session = await runner.session_service.create_session(app_name=runner.app_name, user_id="cli")
    output: Any = None
    async for event in runner.run_async(
        user_id="cli", session_id=session.id, new_message=types.Content(role="user", parts=[types.Part(text=text)]),
        run_config=RunConfig(max_llm_calls=settings.max_llm_calls),
    ):
        if _from_node(event, author):
            output = event.output
    return output


def _from_node(event: Event, name: str) -> bool:
    path = event.node_info.path if event.node_info else ""
    return event.output is not None and (path or "").rsplit("/", 1)[-1].split("@", 1)[0] == name


async def _run(node: Workflow, text: str, settings: Settings, log: RunLog, author: str, case: Case) -> Any:
    app = App(name="aidd_assurance_cli", root_agent=node, plugins=[GuardPlugin(settings, log, case.send_terms)])
    runner = InMemoryRunner(app=app)
    try:
        return await asyncio.wait_for(_last_output(runner, text, settings, author), settings.timeout)
    finally:
        await runner.close()


def _guarded(call: Callable[[], Awaitable[Any]], settings: Settings) -> tuple[Any, Outcome | None]:
    """実行し、失敗したときは Outcome にまとめる。"""

    async def main() -> Any:
        return await call()

    try:
        return asyncio.run(main()), None
    except TimeoutError:
        return None, Outcome("aborted", f"AIの分析を中断した: 全体の時間の上限（{settings.timeout:g}秒）に達した。")
    except KeyboardInterrupt:
        return None, Outcome("aborted", "AIの分析を中断した: 操作（Ctrl+C）により止めた。", interrupted=True)
    except Exception as e:  # noqa: BLE001 どの失敗でも判定処理の報告書は出す
        reached = limit_reason(e, settings)
        if reached:
            return None, Outcome("aborted", f"AIの分析を中断した: {reached}に達した。")
        return None, Outcome("failed", f"AIの分析に失敗した: {describe_error(root_error(e))}。")


def _resume_note(checkpoint: Checkpoint) -> str:
    names = [n for n in (*(a.name for a in AREAS), CHIEF) if n in checkpoint.names]
    return f"完了した担当（{'、'.join(names)}）の結果は残した。同じ入力でもう一度実行すると、残りの担当だけを動かす。" if names else ""


def run_analysis(case: Case, settings: Settings, record: RunRecord | None = None,
                 checkpoint: Checkpoint | None = None) -> Outcome:
    """4体の専門担当と統括を動かし、照合済みの結果を返す。実行中の失敗は Outcome にまとめる。"""
    checkpoint = checkpoint if checkpoint is not None else Checkpoint(None, "", "")
    log = RunLog(settings.new_ledger(), record)
    node = build_workflow(case, settings, record, checkpoint)  # 設定の誤りはここで SettingsError になる

    async def call() -> Any:
        return await _run(node, "案件を分析する。", settings, log, "reconcile", case)

    output, stopped = _guarded(call, settings)
    if stopped is None and not isinstance(output, dict):
        stopped = Outcome("failed", "AIの分析に失敗した: 結果が返らなかった。")
    if stopped is not None:
        stopped.log = log
        stopped.message += _resume_note(checkpoint)
        if record and stopped.status == "aborted":
            record.event("limit", reason=stopped.message)
        return stopped
    agents = output["agents"]
    checked = Checked(output["findings"], output["brief"], output["excluded"], output["warnings"])
    failed = [a["name"] for a in agents if not a["ok"]]
    raw = output["raw"]
    if not failed:
        checkpoint.clear()
        return Outcome("done", "AIの分析を完了した。", agents, checked, log, raw=raw)
    if len(failed) == len(agents):
        return Outcome("failed", "AIの分析に失敗した: すべての担当で結果を得られなかった。", agents, checked, log)
    return Outcome("partial", f"一部の担当が失敗した: {'、'.join(failed)}。{_resume_note(checkpoint)}", agents, checked, log, raw=raw)


@dataclass
class Reply:
    """質問への回答。"""

    answer: str = ""
    refs: list[str] = field(default_factory=list)
    unknowns: list[str] = field(default_factory=list)
    absent: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    error: str = ""


def run_question(case: Case, question: str, settings: Settings, log: RunLog | None = None) -> Reply:
    """案件についての質問に答える。根拠の key は判定結果と照合する。"""
    log = log if log is not None else RunLog(settings.new_ledger())
    agent = _agent("ask_agent", "質問への回答", ask_instruction(case), Answer, settings, build_tools(case, None))
    node = Workflow(name="aidd_question", edges=[(START, agent)])

    async def call() -> Any:
        return await _run(node, question, settings, log, "ask_agent", case)

    output, stopped = _guarded(call, settings)
    if stopped is not None:
        return Reply(error=stopped.message)
    if not isinstance(output, dict):
        return Reply(error="AIの応答が空だった。")
    return check_answer(case, output)


def check_answer(case: Case, output: Dict) -> Reply:
    """回答の根拠と文を照合する。"""
    verifier = Verifier(case)
    found = [(one_line(r)[:MAX_REF], case.resolve(str(r))) for r in output.get("refs") or []]
    return Reply(
        answer=verifier.text(output.get("answer"), "回答"),
        refs=list(dict.fromkeys(case.ref(f) for _, f in found if f)),
        unknowns=[verifier.text(u, "未確認") for u in (output.get("unknowns") or [])[:MAX_UNKNOWNS]],
        absent=[r for r, f in found if f is None],
        warnings=verifier.checked.warnings,
    )
