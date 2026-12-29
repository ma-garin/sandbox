"""エージェントの実行。上限の管理、失敗の切り分け、送信直前の伏せ字を受け持つ。"""

from __future__ import annotations

import asyncio
import dataclasses
import json
import logging
from collections.abc import AsyncIterator, Coroutine
from contextlib import asynccontextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from functools import cached_property
from pathlib import Path
from typing import Any, cast

import httpx2
import openai
from agents import (
    Agent,
    MaxTurnsExceeded,
    ModelBehaviorError,
    ModelRefusalError,
    ModelResponse,
    OpenAIProvider,
    RunConfig,
    RunContextWrapper,
    RunHooks,
    Runner,
    RunResult,
    RunResultStreaming,
    Tool,
    set_tracing_disabled,
)
from agents.retry import RetryDecision, RetryPolicyContext, retry_policies
from agents.run_config import CallModelData, ModelInputData
from openai import AsyncOpenAI, DefaultAsyncHttpx2Client
from openai.types.responses import ResponseFunctionToolCall

from common.handoff import canonical, text_hash
from common.masking import send_terms
from common.resume import Checkpoint
from common.runlog import RunLog
from common.usage import Ledger

from . import team
from .config import Settings
from .models import AgentResult, AiResult, Answer, AskResult, Brief, Exclusion, ExpertReport
from .redact import redact, redact_deep
from .verify import Verified, Verifier, role_names
from .views import MAX_ROWS, Data, build_view, key_index, requirement_names, requirement_pages

NO_KEY = "APIキー未設定のためAIの分析は行っていない"
NO_AI = "--no-ai の指定によりAIの分析は行っていない"
READER = "第三者品質保証"
"""要求を読む担当。"""

_agent: ContextVar[str] = ContextVar("agent", default=team.LEAD_NAME)
"""いま動いている担当。HTTP要求を担当別に数えるために使う。"""


class LimitReached(Exception):
    """設定した上限に達した。"""


class Budget:
    """呼出し回数・トークン数・金額を数え、実行記録に残す。"""

    def __init__(self, settings: Settings, log: RunLog | None = None) -> None:
        self._settings = settings
        self.ledger = Ledger(settings.prices, settings.model, settings.max_cost)
        self.log = log
        self.reason = ""
        self.pages_read: set[int] = set()
        """AIに渡した要求のページ。"""

    @property
    def calls(self) -> int:
        return self.ledger.total.calls

    @property
    def tokens(self) -> int:
        return self.ledger.total.input + self.ledger.total.output

    def note(self, kind: str, **detail: Any) -> None:
        if self.log is not None:
            self.log.event(kind, _agent.get(), **detail)

    def stop(self, reason: str) -> LimitReached:
        if not self.reason:
            self.reason = reason
            self.note("limit", reason=reason)
        return LimitReached(self.reason)

    async def before_request(self, _request: httpx2.Request) -> None:
        """HTTP要求の直前に呼ばれる。再試行もここを通る。"""
        if self.reason:
            raise LimitReached(self.reason)
        if self.calls >= self._settings.max_calls:
            raise self.stop(f"API呼出しの上限（{self._settings.max_calls}回）に達した")
        if self.tokens >= self._settings.max_tokens:
            raise self.stop(f"トークン数の上限（{self._settings.max_tokens}）に達した")
        if self.ledger.over():
            raise self.stop(self.ledger.limit_reason())
        self.ledger.add_call(_agent.get())
        self.note("api_call", number=self.calls)

    async def after_response(self, response: httpx2.Response) -> None:
        """使用量と、実際に応答したモデルを応答から読む。本文は記録しない。"""
        await response.aread()
        if response.status_code >= 400:
            self.note("http_error", status=response.status_code)
            return
        try:
            body = response.json()
            used = body["usage"]
            tokens_in, tokens_out = int(used["input_tokens"]), int(used["output_tokens"])
        except (ValueError, KeyError, TypeError):
            self.note("bad_response", status=response.status_code)
            return
        model = str(body.get("model") or "")
        self.ledger.add_tokens(_agent.get(), tokens_in, tokens_out, model)
        self.note("api_response", status=response.status_code, model=model, inputTokens=tokens_in, outputTokens=tokens_out)


class RecordHooks(RunHooks[None]):
    """道具の呼出しを記録する。返却内容は記録しない。"""

    def __init__(self, budget: Budget) -> None:
        self._budget = budget

    async def on_llm_end(self, context: RunContextWrapper[None], agent: Agent[None], response: ModelResponse) -> None:
        """渡していない道具の呼出しを残す。SDK は道具を動かさずに例外で止めるので、on_tool_start は呼ばれない。"""
        if self._budget.log is None:
            return
        given = {t.name for t in agent.tools}
        for item in response.output:
            if isinstance(item, ResponseFunctionToolCall) and item.name not in given:
                self._budget.log.event("tool_blocked", agent.name, tool=item.name)

    async def on_tool_start(self, context: RunContextWrapper[None], agent: Agent[None], tool: Tool) -> None:
        self._budget.note("tool", by=agent.name, tool=tool.name)

    async def on_tool_end(self, context: RunContextWrapper[None], agent: Agent[None], tool: Tool, result: object) -> None:
        if tool.name != "read_requirements":
            return
        try:
            data = json.loads(str(result))["data"]
            if data["requirements"]:
                self._budget.pages_read.add(int(data.get("page", 1)))
        except (ValueError, KeyError, TypeError):
            return


def failure_reason(error: Exception) -> str:
    """失敗の理由。応答本文には鍵や案件の内容が混ざりうるため載せない。"""
    if isinstance(error, openai.APITimeoutError):
        return "応答待ちの時間切れ"
    if isinstance(error, openai.APIConnectionError):
        return "APIに接続できない"
    if isinstance(error, openai.APIStatusError):
        status = error.status_code
        if status == 429 and error.code == "insufficient_quota":
            return "利用枠の残りがない（HTTP 429）"
        known = {401: "APIキーが無効", 403: "この操作の権限がない", 404: "モデル名か接続先が違う",
                 429: "短時間の呼出しが多すぎる"}
        return f"{known.get(status, 'API側の障害' if status >= 500 else '要求が受け付けられない')}（HTTP {status}）"
    if isinstance(error, ModelRefusalError):
        return "モデルが回答を拒否した"
    if isinstance(error, ModelBehaviorError):
        return "応答の形式が決めた型と合わない"
    return f"処理中のエラー（{type(error).__name__}）"


@dataclass(frozen=True)
class Session:
    settings: Settings
    budget: Budget
    run_config: RunConfig
    hooks: RecordHooks

    async def run(self, agent: Agent[None], text: str) -> Any:
        _agent.set(agent.name)
        try:
            result = await Runner.run(agent, text, max_turns=self.settings.max_turns, hooks=self.hooks,
                                      run_config=self.run_config)
        except MaxTurnsExceeded as e:
            raise self.budget.stop(turn_limit(agent.name, self.settings)) from e
        except Exception as e:
            # 上限による中断は、SDK が接続エラーなどに包んで投げ直す
            if self.budget.reason:
                raise LimitReached(self.budget.reason) from e
            raise
        return result.final_output


def turn_limit(name: str, settings: Settings) -> str:
    return f"{name}の応答回数が上限（{settings.max_turns}回）に達した"


def _redact_filter(secrets: tuple[str, ...]) -> Any:
    """モデルへ送る直前の内容を伏せる。推論の暗号化データと番号には触れない。"""

    def apply(data: CallModelData[Any]) -> ModelInputData:
        items = [
            {k: redact_deep(v, secrets) if k in ("content", "output", "arguments") else v
             for k, v in cast(dict[str, Any], item).items()}
            for item in data.model_data.input
        ]
        instructions = data.model_data.instructions
        return ModelInputData(input=cast(Any, items),
                              instructions=None if instructions is None else redact(instructions, secrets))

    return apply


def _retry_policy(budget: Budget) -> Any:
    base = retry_policies.any(retry_policies.http_status(team.RETRY_STATUS), retry_policies.network_error())

    async def policy(context: RetryPolicyContext) -> bool | RetryDecision:
        if budget.reason or context.normalized.error_code == "insufficient_quota":
            return False
        if context.attempt <= context.max_retries:
            budget.note("retryable_error", attempt=context.attempt, failure=failure_reason(context.error))
        decision = await cast(Coroutine[Any, Any, bool | RetryDecision], base(context))
        retry = decision.retry if isinstance(decision, RetryDecision) else decision
        if retry and context.normalized.retry_after is not None:
            return RetryDecision(retry=True, delay=context.normalized.retry_after)
        return decision

    return policy


@asynccontextmanager
async def _session(settings: Settings, budget: Budget, secrets: tuple[str, ...]) -> AsyncIterator[Session]:
    set_tracing_disabled(True)
    # SDK の英語の記録は出さない。失敗は理由を日本語にして報告書へ載せる
    logging.getLogger("openai.agents").setLevel(logging.CRITICAL)
    http_client = DefaultAsyncHttpx2Client(event_hooks={"request": [budget.before_request], "response": [budget.after_response]})
    client = AsyncOpenAI(api_key=settings.api_key, base_url=settings.base_url, max_retries=0,
                         timeout=settings.request_timeout_seconds, http_client=http_client)
    try:
        yield Session(settings, budget, RunConfig(
            model_provider=OpenAIProvider(openai_client=client, use_responses=True, use_responses_websocket=False),
            tracing_disabled=True, trace_include_sensitive_data=False,
            call_model_input_filter=_redact_filter(secrets),
        ), RecordHooks(budget))
    finally:
        await client.close()


async def _within_limits[T](settings: Settings, budget: Budget, work: Coroutine[Any, Any, T]) -> T:
    """全体の時間切れを含め、上限到達を LimitReached にそろえる。"""
    try:
        async with asyncio.timeout(settings.timeout_seconds) as clock:
            return await work
    except TimeoutError as e:
        if clock.expired():
            raise budget.stop(f"全体の時間の上限（{settings.timeout_seconds:g}秒）に達した") from e
        raise


@dataclass(frozen=True)
class Case:
    """1案件の判定結果と、照合に使うもの。"""

    project: Data
    analysis: Data
    catalog: Data
    settings: Settings

    @property
    def secrets(self) -> tuple[str, ...]:
        """伏せる値。鍵、利用者が指定した語、送らない項目の値。"""
        return (*self.settings.secrets, *self._excluded)

    @cached_property
    def _excluded(self) -> tuple[str, ...]:
        return send_terms(self.project, self.settings.exclude, self.roles(), self.analysis["findings"])

    @cached_property
    def prompt_hash(self) -> str:
        """指示文の版。"""
        roles = self.roles()
        experts = (team.expert_instructions(e, roles) for e in team.EXPERTS)
        return text_hash(*experts, team.lead_instructions(roles), team.EXPERT_INPUT)

    def fingerprint(self) -> str:
        """途中経過を使い回してよいかを決めるハッシュ。結果を変えうるものをすべて入れる。"""
        s = self.settings
        return text_hash(canonical(self.project), canonical(self.catalog), self.prompt_hash, s.model, s.base_url,
                         *sorted(self.secrets[1 if s.has_key else 0:]), "/", *s.exclude)

    def verifier(self) -> Verifier:
        return Verifier(self.analysis, self.catalog, key_index(self.analysis, self.secrets), self.secrets)

    def roles(self) -> tuple[str, ...]:
        return role_names(self.catalog)


def _lead_view_of(items: tuple[dict[str, Any], ...], secrets: tuple[str, ...]) -> list[dict[str, Any]]:
    keep = ("severity", "title", "target", "interpretation", "cause", "action", "owner", "question", "refs")
    return [cast(dict[str, Any], redact_deep({k: item[k] for k in keep}, secrets)) for item in items]


@dataclass(frozen=True)
class Unit:
    """1回の実行の単位。ふつうは1担当で1つ。要求が多いときは、要求を読む担当だけを分ける。"""

    expert: team.Expert
    label: str
    text: str = team.EXPERT_INPUT
    page: int = 0
    """渡す要求のページ。0なら、要求は道具で読む。"""


def plan_units(case: Case) -> list[Unit]:
    """実行の単位を決める。要求が1回に収まらなければ、全ページを1回ずつ入力に入れる。"""
    units: list[Unit] = []
    for expert in team.EXPERTS:
        pages = requirement_pages(build_view(case.project, case.analysis, expert.area, case.secrets))
        if len(pages) < 2:
            units.append(Unit(expert, expert.name))
            continue
        total = sum(len(p) for p in pages)
        for n, rows in enumerate(pages, 1):
            start = (n - 1) * MAX_ROWS + 1
            label = f"{expert.name}（要求 {start}〜{start + len(rows) - 1}件目）"
            units.append(Unit(expert, label, team.page_input(rows, start, total), n))
    return units


def unread_requirements(case: Case, pages_read: set[int]) -> tuple[str, ...]:
    """AIに渡っていない要求の番号。"""
    pages = requirement_pages(build_view(case.project, case.analysis, "quality", case.secrets))
    return tuple(name for n, rows in enumerate(pages, 1) if n not in pages_read
                 for name in requirement_names(rows, (n - 1) * MAX_ROWS + 1))


def _to_saved(verified: Verified, pages: set[int]) -> dict[str, Any]:
    return {**dataclasses.asdict(verified), "pages": sorted(pages)}


def _from_saved(saved: dict[str, Any]) -> Verified:
    return Verified(tuple(saved["items"]), tuple(Exclusion(**x) for x in saved["exclusions"]), tuple(saved["warnings"]))


async def _expert(case: Case, session: Session, unit: Unit, verifier: Verifier, saved: Checkpoint) -> tuple[str, Verified]:
    """1単位を実行し、失敗の理由と、照合を通った結果を返す。前回の結果があれば使う。"""
    expert, budget, log = unit.expert, session.budget, session.budget.log
    before = saved.get(unit.label)
    if before is not None:
        budget.pages_read.update(before["pages"])
        if log is not None:
            log.agent_start(unit.label)
            log.agent_end(unit.label, "reused")
        return "", _from_saved(before)
    view = build_view(case.project, case.analysis, expert.area, case.secrets)
    ms = team.model_settings(case.settings, _retry_policy(budget))
    agent = team.build_expert(expert, view, case.roles(), case.settings, ms)
    if log is not None:
        log.agent_start(unit.label)
    try:
        report: ExpertReport = await session.run(agent, unit.text)
    except LimitReached:
        raise
    except Exception as e:
        if log is not None:
            log.agent_end(unit.label, "failed", failure_reason(e), errorType=type(e).__name__)
        return failure_reason(e), Verified()
    if unit.page:
        budget.pages_read.add(unit.page)
    verified = verifier.findings(expert.name, report.findings)
    mine = {unit.page} if unit.page else budget.pages_read if expert.name == READER else set[int]()
    saved.save(unit.label, _to_saved(verified, mine))
    if log is not None:
        log.agent_end(unit.label, "done", findings=len(verified.items), excluded=len(verified.exclusions))
    return "", verified


def _merge(units: list[Unit], done: list[tuple[str, Verified]]) -> list[tuple[AgentResult, Verified]]:
    """分けて実行した担当の結果を1つにまとめる。同じ根拠の所見は、先のものだけを残す。"""
    out: list[tuple[AgentResult, Verified]] = []
    for expert in team.EXPERTS:
        mine = [(u, *r) for u, r in zip(units, done, strict=True) if u.expert is expert]
        failed = [(u.label, why) for u, why, _ in mine if why]
        failure = failed[0][1] if len(mine) == 1 and failed else "、".join(f"{label}: {why}" for label, why in failed)
        items: list[dict[str, Any]] = []
        for _, _, verified in mine:
            seen = {(tuple(i["refs"])) for i in items}
            items += [i for i in verified.items if len(mine) == 1 or tuple(i["refs"]) not in seen]
        out.append((AgentResult(expert.name, failure), Verified(
            tuple(items), tuple(x for _, _, v in mine for x in v.exclusions), tuple(w for _, _, v in mine for w in v.warnings))))
    return out


async def _analyze(case: Case, budget: Budget, saved: Checkpoint) -> AiResult:
    verifier = case.verifier()
    units = plan_units(case)
    log = budget.log
    reused = tuple(u.label for u in units if saved.get(u.label) is not None)
    async with _session(case.settings, budget, case.secrets) as session:
        try:
            async with asyncio.TaskGroup() as group:
                tasks = [group.create_task(_expert(case, session, u, verifier, saved)) for u in units]
        except* LimitReached:
            raise LimitReached(budget.reason) from None
        done = _merge(units, [t.result() for t in tasks])
        agents = [a for a, _ in done]
        verified = [v for _, v in done]
        exclusions: list[Exclusion] = [x for v in verified for x in v.exclusions]
        warnings = [w for v in verified for w in v.warnings]
        if all(a.failure for a in agents) and not any(v.items for v in verified):
            return AiResult("失敗", "4担当とも結果を出せなかった", tuple(agents), reused=reused)

        reports = [
            {"担当": a.name, **({"結果": f"失敗: {a.failure}"} if a.failure else {}),
             **({"所見": _lead_view_of(v.items, case.secrets)} if v.items or not a.failure else {})}
            for a, v in done
        ]
        ms = team.model_settings(case.settings, _retry_policy(budget))
        lead = team.build_lead(build_view(case.project, case.analysis, "lead", case.secrets), case.roles(),
                               case.settings, ms)
        brief: dict[str, Any] | None = None
        if log is not None:
            log.agent_start(team.LEAD_NAME)
        try:
            output: Brief = await session.run(lead, team.lead_input(reports))
        except LimitReached:
            raise
        except Exception as e:
            agents.append(AgentResult(team.LEAD_NAME, failure_reason(e)))
            if log is not None:
                log.agent_end(team.LEAD_NAME, "failed", failure_reason(e), errorType=type(e).__name__)
        else:
            agents.append(AgentResult(team.LEAD_NAME))
            brief, checked = verifier.brief(team.LEAD_NAME, output)
            exclusions.extend(checked.exclusions)
            warnings.extend(checked.warnings)
            if log is not None:
                log.agent_end(team.LEAD_NAME, "done", decisions=len(brief["decisions"]), excluded=len(checked.exclusions))
    findings = [
        {"feature": "AI所見", "ruleId": f"AI-{n:02d}", "section": "", **item}
        for n, item in enumerate((i for v in verified for i in v.items), 1)
    ]
    return AiResult("一部失敗" if any(a.failure for a in agents) else "完了", "", tuple(agents), tuple(findings),
                    brief, tuple(exclusions), tuple(warnings), reused=reused)


def run_analysis(case: Case, log: RunLog | None = None, work: Path | None = None, name: str = "project") -> AiResult:
    """4担当と統括を実行する。失敗しても例外にせず、状態と理由を返す。

    work を渡すと、完了した担当の結果をそこに残し、同じ入力の次の実行で使う。
    """
    if case.settings.no_ai:
        return AiResult("キー未設定", NO_AI, prompt_hash=case.prompt_hash)
    if not case.settings.has_key:
        return AiResult("キー未設定", NO_KEY, prompt_hash=case.prompt_hash)
    budget = Budget(case.settings, log)
    saved = Checkpoint(work, name, case.fingerprint())
    try:
        result = asyncio.run(_within_limits(case.settings, budget, _analyze(case, budget, saved)))
    except LimitReached as e:
        result = AiResult("上限到達", str(e))
    except Exception as e:
        result = AiResult("失敗", failure_reason(e))
    if result.status == "完了":
        saved.clear()
    return dataclasses.replace(
        result, calls=budget.calls, tokens=budget.tokens, usage=budget.ledger.to_dict(),
        models=tuple(budget.ledger.actual_models), prompt_hash=case.prompt_hash,
        unread=unread_requirements(case, budget.pages_read))


def _expert_tool(case: Case, session: Session, expert: team.Expert, verifier: Verifier,
                 failures: list[str]) -> Tool:
    view = build_view(case.project, case.analysis, expert.area, case.secrets)
    ms = team.model_settings(case.settings, _retry_policy(session.budget))
    agent = team.build_expert(expert, view, case.roles(), case.settings, ms)

    async def extract(result: RunResult | RunResultStreaming) -> str:
        report = result.final_output_as(ExpertReport)
        verified = verifier.findings(expert.name, report.findings)
        return json.dumps({"所見": _lead_view_of(verified.items, case.secrets)}, ensure_ascii=False)

    def on_failure(_context: RunContextWrapper[Any], error: Exception) -> str:
        if isinstance(error, MaxTurnsExceeded):
            session.budget.stop(turn_limit(expert.name, case.settings))
        if session.budget.reason:
            raise LimitReached(session.budget.reason)
        failures.append(f"{expert.name}: {failure_reason(error)}")
        return f"{expert.name}の担当は結果を出せなかった。この範囲は確認できていないものとして扱う。"

    tool = agent.as_tool(
        tool_name=expert.tool_name,
        tool_description=f"「{expert.name}」の担当に調べさせる。範囲: {expert.focus}",
        custom_output_extractor=extract, run_config=session.run_config, max_turns=case.settings.max_turns,
        hooks=session.hooks, failure_error_function=on_failure,
    )
    invoke = tool.on_invoke_tool

    async def invoke_as_expert(context: Any, arguments: str) -> Any:
        """担当の中のHTTP要求を、その担当の分として数える。"""
        before = _agent.set(expert.name)
        try:
            return await invoke(context, arguments)
        finally:
            _agent.reset(before)

    return dataclasses.replace(tool, on_invoke_tool=invoke_as_expert)


async def _ask(case: Case, question: str, budget: Budget) -> AskResult:
    verifier = case.verifier()
    failures: list[str] = []
    async with _session(case.settings, budget, case.secrets) as session:
        ms = team.model_settings(case.settings, _retry_policy(budget))
        tools = [_expert_tool(case, session, e, verifier, failures) for e in team.EXPERTS]
        lead = team.build_ask_lead(build_view(case.project, case.analysis, "lead", case.secrets), case.roles(),
                                   case.settings, ms, tools)
        output: Answer = await session.run(lead, question)
    answer, refs, unknowns, warnings = verifier.answer(output)
    return AskResult("一部失敗" if failures else "完了", "", answer, refs, unknowns, warnings, tuple(failures))


def run_question(case: Case, question: str, log: RunLog | None = None) -> AskResult:
    if case.settings.no_ai:
        return AskResult("キー未設定", NO_AI)
    if not case.settings.has_key:
        return AskResult("キー未設定", NO_KEY)
    budget = Budget(case.settings, log)
    try:
        result = asyncio.run(_within_limits(case.settings, budget, _ask(case, question, budget)))
    except LimitReached as e:
        result = AskResult("上限到達", str(e))
    except Exception as e:
        result = AskResult("失敗", failure_reason(e))
    pages = requirement_pages(build_view(case.project, case.analysis, "quality", case.secrets))
    # 1回に収まる案件では、要求を読むかどうかは質問しだいなので書かない
    unread = unread_requirements(case, budget.pages_read) if len(pages) > 1 else ()
    return dataclasses.replace(result, calls=budget.calls, usage=budget.ledger.to_dict(), unread=unread)
