"""ADK の Plugin。送信前の伏せ字、道具の制限、トークン上限、実行記録を担う。"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

from google.adk.agents.callback_context import CallbackContext
from google.adk.agents.invocation_context import InvocationContext
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.plugins.base_plugin import BasePlugin
from google.adk.tools.base_tool import BaseTool
from google.adk.tools.tool_context import ToolContext
from google.genai import types

from common.runlog import RunLog as RunRecord
from common.usage import Ledger

from .case import AREAS, CHIEF
from .redact import mask_data, mask_text
from .settings import Settings
from .tools import READ_ONLY_TOOLS

# 型付き出力のために ADK が追加する道具。値を受け取るだけで、外部には作用しない
ALLOWED_TOOLS = READ_ONLY_TOOLS | {"set_model_response"}


_LABELS = {**{f"{a.id}_agent": a.name for a in AREAS}, "chief_agent": CHIEF, "ask_agent": "質問への回答",
           "pmo_agent": "対話"}


def agent_label(name: str) -> str:
    """画面と記録に出す担当の名前。"""
    return _LABELS.get(name, name)


class LimitReachedError(RuntimeError):
    """費用に相当する上限に達した。"""


@dataclass
class RunLog:
    """1回の実行の記録。"""

    ledger: Ledger = field(default_factory=Ledger)
    record: RunRecord | None = None
    llm_calls: int = 0
    tokens: int = 0
    tool_calls: list[tuple[str, str]] = field(default_factory=list)
    blocked_tools: list[tuple[str, str]] = field(default_factory=list)


def _mask_part(part: types.Part, extra: tuple[str, ...]) -> types.Part:
    update: dict[str, Any] = {}
    if part.text:
        update["text"] = mask_text(part.text, extra)
    if part.function_call and part.function_call.args:
        update["function_call"] = part.function_call.model_copy(update={"args": mask_data(part.function_call.args, extra)})
    if part.function_response and part.function_response.response:
        update["function_response"] = part.function_response.model_copy(
            update={"response": mask_data(part.function_response.response, extra)})
    return part.model_copy(update=update) if update else part


def mask_content(content: types.Content, extra: Iterable[str] = ()) -> types.Content:
    """本文と道具の引数・結果を伏せ字にした複製を返す。"""
    return content.model_copy(update={"parts": [_mask_part(p, tuple(extra)) for p in content.parts or []]})


def mask_request(request: LlmRequest, extra: Iterable[str] = ()) -> None:
    """送信する要求の本文、指示文、道具の結果を伏せ字にする。会話の履歴そのものは変えない。"""
    request.contents = [mask_content(c, extra) for c in request.contents]
    instruction = request.config.system_instruction
    if isinstance(instruction, str):
        request.config.system_instruction = mask_text(instruction, extra)
    elif isinstance(instruction, types.Content):
        request.config.system_instruction = mask_content(instruction, extra)


class GuardPlugin(BasePlugin):
    """AIの呼出しと道具の実行を監視する。"""

    def __init__(self, settings: Settings, log: RunLog | None = None, send_terms: Iterable[str] = ()) -> None:
        super().__init__(name="aidd_guard")
        self._settings = settings
        self._shared = log  # 一括分析では1回の実行で1つ。対話では質問ごとに集計する
        self.log = log if log is not None else RunLog(settings.new_ledger())
        self._ledgers: dict[str, Ledger] = {}
        self._send_terms = tuple(send_terms)
        self._tokens: Counter[str] = Counter()
        self._tools: Counter[tuple[str, str]] = Counter()

    async def on_user_message_callback(
        self, *, invocation_context: InvocationContext, user_message: types.Content
    ) -> types.Content | None:
        """質問を、会話の履歴に保存される前に伏せる。"""
        return mask_content(user_message)

    def _ledger(self, invocation_id: str) -> Ledger:
        if self._shared is not None:
            return self._shared.ledger
        return self._ledgers.setdefault(invocation_id, self._settings.new_ledger())

    def _event(self, kind: str, agent: str, **detail: Any) -> None:
        if self.log.record is not None:
            self.log.record.event(kind, agent_label(agent), **detail)

    async def before_model_callback(
        self, *, callback_context: CallbackContext, llm_request: LlmRequest
    ) -> LlmResponse | None:
        if self._tokens[callback_context.invocation_id] >= self._settings.max_tokens:
            raise LimitReachedError(f"トークン数の上限（{self._settings.max_tokens}）")
        ledger = self._ledger(callback_context.invocation_id)
        if ledger.over():
            raise LimitReachedError(ledger.limit_reason().removesuffix("に達した"))
        mask_request(llm_request, self._send_terms)
        self.log.llm_calls += 1
        ledger.add_call(agent_label(callback_context.agent_name))
        self._event("api_call", callback_context.agent_name, contents=len(llm_request.contents))
        return None

    async def after_model_callback(
        self, *, callback_context: CallbackContext, llm_response: LlmResponse
    ) -> LlmResponse | None:
        usage = llm_response.usage_metadata
        if usage and not llm_response.partial:
            self._tokens[callback_context.invocation_id] += usage.total_token_count or 0
            self.log.tokens += usage.total_token_count or 0
            tokens_in = (usage.prompt_token_count or 0) + (usage.tool_use_prompt_token_count or 0)
            # 思考のトークンは出力の単価で課金されるため、出力に含める
            tokens_out = max((usage.total_token_count or 0) - tokens_in, usage.candidates_token_count or 0)
            model = llm_response.model_version or ""
            self._ledger(callback_context.invocation_id).add_tokens(
                agent_label(callback_context.agent_name), tokens_in, tokens_out, model)
            self._event("api_response", callback_context.agent_name, inputTokens=tokens_in, outputTokens=tokens_out,
                        model=model, finish=str(getattr(llm_response.finish_reason, "value", "") or ""))
        return None

    async def on_model_error_callback(
        self, *, callback_context: CallbackContext, llm_request: LlmRequest, error: Exception
    ) -> LlmResponse | None:
        """失敗の種類を記録する。応答の本文は案件の文を含みうるため残さない。"""
        code = getattr(error, "code", None) or getattr(error, "status_code", None)
        self._event("error", callback_context.agent_name, type=type(error).__name__,
                    httpStatus=code if isinstance(code, int) else None)
        return None

    async def before_tool_callback(
        self, *, tool: BaseTool, tool_args: dict[str, Any], tool_context: ToolContext
    ) -> dict[str, Any] | None:
        agent = tool_context.agent_name
        if tool.name not in ALLOWED_TOOLS:
            self.log.blocked_tools.append((agent, tool.name))
            self._event("tool_blocked", agent, tool=tool.name)
            return {"error": f"{tool.name} は許可していない道具。"}
        if tool.name in READ_ONLY_TOOLS:
            key = (tool_context.invocation_id, agent)
            if self._tools[key] >= self._settings.max_tool_calls:
                self.log.blocked_tools.append((agent, tool.name))
                return {"error": "道具の呼出し上限に達した。これまでに読んだ内容だけで結論を返す。"}
            self._tools[key] += 1
        self.log.tool_calls.append((agent, tool.name))
        self._event("tool", agent, tool=tool.name)
        return None

    async def on_tool_error_callback(
        self, *, tool: BaseTool, tool_args: dict[str, Any], tool_context: ToolContext, error: Exception
    ) -> dict[str, Any] | None:
        self.log.blocked_tools.append((tool_context.agent_name, tool.name))
        self._event("tool_error", tool_context.agent_name, tool=tool.name, type=type(error).__name__)
        return {"error": f"{tool.name} を実行できない。用意された道具だけを使う。"}

    async def after_run_callback(self, *, invocation_context: InvocationContext) -> None:
        self._tokens.pop(invocation_context.invocation_id, None)
        self._ledgers.pop(invocation_context.invocation_id, None)
        for key in [k for k in self._tools if k[0] == invocation_context.invocation_id]:
            del self._tools[key]
