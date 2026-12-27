"""エージェントの実行。上限の管理、失敗の切り分け、送信直前の伏せ字を受け持つ。"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator, Coroutine
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Any, cast

import httpx2
import openai
from agents import (
    Agent,
    MaxTurnsExceeded,
    ModelBehaviorError,
    ModelRefusalError,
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
from agents.items import ModelResponse
from agents.retry import RetryDecision, RetryPolicyContext, retry_policies
from agents.run_config import CallModelData, ModelInputData
from openai import AsyncOpenAI, DefaultAsyncHttpx2Client

from . import team
from .config import Settings
from .models import AgentResult, AiResult, Answer, AskResult, Brief, Exclusion, ExpertReport
from .redact import redact, redact_deep
from .verify import Verified, Verifier, role_names
from .views import Data, build_view, key_index

NO_KEY = "APIキー未設定のためAIの分析は行っていない"


class LimitReached(Exception):
    """設定した上限に達した。"""


class Budget:
    """呼出し回数とトークン数を、全担当の合計で数える。"""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self.calls = 0
        self.tokens = 0
        self.reason = ""

    def stop(self, reason: str) -> LimitReached:
        self.reason = self.reason or reason
        return LimitReached(self.reason)

    async def before_request(self, _request: httpx2.Request) -> None:
        """HTTP要求の直前に呼ばれる。再試行もここを通る。"""
        if self.reason:
            raise LimitReached(self.reason)
        if self.calls >= self._settings.max_calls:
            raise self.stop(f"API呼出しの上限（{self._settings.max_calls}回）に達した")
        if self.tokens >= self._settings.max_tokens:
            raise self.stop(f"トークン数の上限（{self._settings.max_tokens}）に達した")
        self.calls += 1


class UsageHooks(RunHooks[None]):
    def __init__(self, budget: Budget) -> None:
        self._budget = budget

    async def on_llm_end(self, context: RunContextWrapper[None], agent: Agent[None], response: ModelResponse) -> None:
        self._budget.tokens += response.usage.total_tokens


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
    hooks: UsageHooks

    async def run(self, agent: Agent[None], text: str) -> Any:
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
        decision = await cast(Coroutine[Any, Any, bool | RetryDecision], base(context))
        retry = decision.retry if isinstance(decision, RetryDecision) else decision
        if retry and context.normalized.retry_after is not None:
            return RetryDecision(retry=True, delay=context.normalized.retry_after)
        return decision

    return policy


@asynccontextmanager
async def _session(settings: Settings, budget: Budget) -> AsyncIterator[Session]:
    set_tracing_disabled(True)
    # SDK の英語の記録は出さない。失敗は理由を日本語にして報告書へ載せる
    logging.getLogger("openai.agents").setLevel(logging.CRITICAL)
    secrets = (settings.api_key,)
    http_client = DefaultAsyncHttpx2Client(event_hooks={"request": [budget.before_request]})
    client = AsyncOpenAI(api_key=settings.api_key, base_url=settings.base_url, max_retries=0,
                         timeout=settings.request_timeout_seconds, http_client=http_client)
    try:
        yield Session(settings, budget, RunConfig(
            model_provider=OpenAIProvider(openai_client=client, use_responses=True, use_responses_websocket=False),
            tracing_disabled=True, trace_include_sensitive_data=False,
            call_model_input_filter=_redact_filter(secrets),
        ), UsageHooks(budget))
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
        return (self.settings.api_key,) if self.settings.api_key else ()

    def verifier(self) -> Verifier:
        return Verifier(self.analysis, self.catalog, key_index(self.analysis, self.secrets), self.secrets)

    def roles(self) -> tuple[str, ...]:
        return role_names(self.catalog)


def _lead_view_of(items: tuple[dict[str, Any], ...], secrets: tuple[str, ...]) -> list[dict[str, Any]]:
    keep = ("severity", "title", "target", "interpretation", "cause", "action", "owner", "question", "refs")
    return [cast(dict[str, Any], redact_deep({k: item[k] for k in keep}, secrets)) for item in items]


async def _expert(case: Case, session: Session, expert: team.Expert, verifier: Verifier) -> tuple[AgentResult, Verified]:
    view = build_view(case.project, case.analysis, expert.area, case.secrets)
    ms = team.model_settings(case.settings, _retry_policy(session.budget))
    agent = team.build_expert(expert, view, case.roles(), case.settings, ms)
    try:
        report: ExpertReport = await session.run(agent, team.EXPERT_INPUT)
    except LimitReached:
        raise
    except Exception as e:
        return AgentResult(expert.name, failure_reason(e)), Verified()
    return AgentResult(expert.name), verifier.findings(expert.name, report.findings)


async def _analyze(case: Case, budget: Budget) -> AiResult:
    verifier = case.verifier()
    async with _session(case.settings, budget) as session:
        try:
            async with asyncio.TaskGroup() as group:
                tasks = [group.create_task(_expert(case, session, e, verifier)) for e in team.EXPERTS]
        except* LimitReached:
            raise LimitReached(budget.reason) from None
        done = [t.result() for t in tasks]
        agents = [a for a, _ in done]
        verified = [v for _, v in done]
        exclusions: list[Exclusion] = [x for v in verified for x in v.exclusions]
        warnings = [w for v in verified for w in v.warnings]
        if all(a.failure for a in agents):
            return AiResult("失敗", "4担当とも結果を出せなかった", tuple(agents), calls=budget.calls, tokens=budget.tokens)

        reports = [
            {"担当": a.name, "結果": f"失敗: {a.failure}"} if a.failure
            else {"担当": a.name, "所見": _lead_view_of(v.items, case.secrets)}
            for a, v in done
        ]
        ms = team.model_settings(case.settings, _retry_policy(budget))
        lead = team.build_lead(build_view(case.project, case.analysis, "lead", case.secrets), case.roles(),
                               case.settings, ms)
        brief: dict[str, Any] | None = None
        try:
            output: Brief = await session.run(lead, team.lead_input(reports))
        except LimitReached:
            raise
        except Exception as e:
            agents.append(AgentResult(team.LEAD_NAME, failure_reason(e)))
        else:
            agents.append(AgentResult(team.LEAD_NAME))
            brief, checked = verifier.brief(team.LEAD_NAME, output)
            exclusions.extend(checked.exclusions)
            warnings.extend(checked.warnings)
    findings = [
        {"feature": "AI所見", "ruleId": f"AI-{n:02d}", "section": "", **item}
        for n, item in enumerate((i for v in verified for i in v.items), 1)
    ]
    return AiResult("一部失敗" if any(a.failure for a in agents) else "完了", "", tuple(agents), tuple(findings),
                    brief, tuple(exclusions), tuple(warnings), budget.calls, budget.tokens)


def run_analysis(case: Case) -> AiResult:
    """4担当と統括を実行する。失敗しても例外にせず、状態と理由を返す。"""
    if not case.settings.has_key:
        return AiResult("キー未設定", NO_KEY)
    budget = Budget(case.settings)
    try:
        return asyncio.run(_within_limits(case.settings, budget, _analyze(case, budget)))
    except LimitReached as e:
        return AiResult("上限到達", str(e), calls=budget.calls, tokens=budget.tokens)
    except Exception as e:
        return AiResult("失敗", failure_reason(e), calls=budget.calls, tokens=budget.tokens)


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

    return agent.as_tool(
        tool_name=expert.tool_name,
        tool_description=f"「{expert.name}」の担当に調べさせる。範囲: {expert.focus}",
        custom_output_extractor=extract, run_config=session.run_config, max_turns=case.settings.max_turns,
        hooks=session.hooks, failure_error_function=on_failure,
    )


async def _ask(case: Case, question: str, budget: Budget) -> AskResult:
    verifier = case.verifier()
    failures: list[str] = []
    async with _session(case.settings, budget) as session:
        ms = team.model_settings(case.settings, _retry_policy(budget))
        tools = [_expert_tool(case, session, e, verifier, failures) for e in team.EXPERTS]
        lead = team.build_ask_lead(build_view(case.project, case.analysis, "lead", case.secrets), case.roles(),
                                   case.settings, ms, tools)
        output: Answer = await session.run(lead, question)
    answer, refs, unknowns, warnings = verifier.answer(output)
    return AskResult("一部失敗" if failures else "完了", "", answer, refs, unknowns, warnings,
                     tuple(failures), budget.calls)


def run_question(case: Case, question: str) -> AskResult:
    if not case.settings.has_key:
        return AskResult("キー未設定", NO_KEY)
    budget = Budget(case.settings)
    try:
        return asyncio.run(_within_limits(case.settings, budget, _ask(case, question, budget)))
    except LimitReached as e:
        return AskResult("上限到達", str(e), calls=budget.calls)
    except Exception as e:
        return AskResult("失敗", failure_reason(e), calls=budget.calls)
