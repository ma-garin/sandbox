"""ADK の Plugin。送信前の伏せ字、道具の制限、トークン上限、実行記録を担う。"""

from __future__ import annotations

from collections import Counter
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

from .redact import mask_data, mask_text
from .settings import Settings
from .tools import READ_ONLY_TOOLS

# 型付き出力のために ADK が追加する道具。値を受け取るだけで、外部には作用しない
ALLOWED_TOOLS = READ_ONLY_TOOLS | {"set_model_response"}


class LimitReachedError(RuntimeError):
    """費用に相当する上限に達した。"""


@dataclass
class RunLog:
    """1回の実行の記録。"""

    llm_calls: int = 0
    tokens: int = 0
    tool_calls: list[tuple[str, str]] = field(default_factory=list)
    blocked_tools: list[tuple[str, str]] = field(default_factory=list)


def _mask_part(part: types.Part) -> types.Part:
    update: dict[str, Any] = {}
    if part.text:
        update["text"] = mask_text(part.text)
    if part.function_call and part.function_call.args:
        update["function_call"] = part.function_call.model_copy(update={"args": mask_data(part.function_call.args)})
    if part.function_response and part.function_response.response:
        update["function_response"] = part.function_response.model_copy(
            update={"response": mask_data(part.function_response.response)})
    return part.model_copy(update=update) if update else part


def mask_content(content: types.Content) -> types.Content:
    """本文と道具の引数・結果を伏せ字にした複製を返す。"""
    return content.model_copy(update={"parts": [_mask_part(p) for p in content.parts or []]})


def mask_request(request: LlmRequest) -> None:
    """送信する要求の本文、指示文、道具の結果を伏せ字にする。会話の履歴そのものは変えない。"""
    request.contents = [mask_content(c) for c in request.contents]
    instruction = request.config.system_instruction
    if isinstance(instruction, str):
        request.config.system_instruction = mask_text(instruction)
    elif isinstance(instruction, types.Content):
        request.config.system_instruction = mask_content(instruction)


class GuardPlugin(BasePlugin):
    """AIの呼出しと道具の実行を監視する。"""

    def __init__(self, settings: Settings, log: RunLog | None = None) -> None:
        super().__init__(name="aidd_guard")
        self._settings = settings
        self.log = log if log is not None else RunLog()
        self._tokens: Counter[str] = Counter()
        self._tools: Counter[tuple[str, str]] = Counter()

    async def on_user_message_callback(
        self, *, invocation_context: InvocationContext, user_message: types.Content
    ) -> types.Content | None:
        """質問を、会話の履歴に保存される前に伏せる。"""
        return mask_content(user_message)

    async def before_model_callback(
        self, *, callback_context: CallbackContext, llm_request: LlmRequest
    ) -> LlmResponse | None:
        if self._tokens[callback_context.invocation_id] >= self._settings.max_tokens:
            raise LimitReachedError(f"トークン数の上限（{self._settings.max_tokens}）")
        mask_request(llm_request)
        self.log.llm_calls += 1
        return None

    async def after_model_callback(
        self, *, callback_context: CallbackContext, llm_response: LlmResponse
    ) -> LlmResponse | None:
        usage = llm_response.usage_metadata
        if usage and not llm_response.partial:
            self._tokens[callback_context.invocation_id] += usage.total_token_count or 0
            self.log.tokens += usage.total_token_count or 0
        return None

    async def before_tool_callback(
        self, *, tool: BaseTool, tool_args: dict[str, Any], tool_context: ToolContext
    ) -> dict[str, Any] | None:
        agent = tool_context.agent_name
        if tool.name not in ALLOWED_TOOLS:
            self.log.blocked_tools.append((agent, tool.name))
            return {"error": f"{tool.name} は許可していない道具。"}
        if tool.name in READ_ONLY_TOOLS:
            key = (tool_context.invocation_id, agent)
            if self._tools[key] >= self._settings.max_tool_calls:
                self.log.blocked_tools.append((agent, tool.name))
                return {"error": "道具の呼出し上限に達した。これまでに読んだ内容だけで結論を返す。"}
            self._tools[key] += 1
        self.log.tool_calls.append((agent, tool.name))
        return None

    async def on_tool_error_callback(
        self, *, tool: BaseTool, tool_args: dict[str, Any], tool_context: ToolContext, error: Exception
    ) -> dict[str, Any] | None:
        self.log.blocked_tools.append((tool_context.agent_name, tool.name))
        return {"error": f"{tool.name} を実行できない。用意された道具だけを使う。"}

    async def after_run_callback(self, *, invocation_context: InvocationContext) -> None:
        self._tokens.pop(invocation_context.invocation_id, None)
        for key in [k for k in self._tools if k[0] == invocation_context.invocation_id]:
            del self._tools[key]
