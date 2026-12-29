"""対話用のエージェント。`adk web` と `adk run` が app を読み込む。"""

from __future__ import annotations

import asyncio
import os
import re
from collections.abc import AsyncGenerator

from google.adk.agents import LlmAgent
from google.adk.agents.callback_context import CallbackContext
from google.adk.agents.invocation_context import InvocationContext
from google.adk.apps import App
from google.adk.events import Event
from google.adk.models.llm_response import LlmResponse
from google.genai import types

from assurance import load_project

from .case import Case, secret_id_note
from .cli import NO_KEY, sample_path
from .models import build_model, generation_config
from .plugin import GuardPlugin, mask_content
from .prompts import chat_instruction
from .redact import configure, one_line
from .settings import Settings, load_dotenv_file, load_settings, missing_key
from .tools import build_tools
from .verify import MAX_REF, contradiction
from .workflow import limit_reason

DEFAULT_SAMPLE = "PJ-LIB"
_REF = re.compile(r"\[\[(.+?)\]\]")


def load_case(settings: Settings) -> Case:
    """AIDD_PROJECT の案件を読む。未設定なら同梱の架空案件を使う。"""
    path = os.environ.get("AIDD_PROJECT", "").strip()
    return Case(load_project(path or sample_path(DEFAULT_SAMPLE)), exclude=settings.exclude)


def check_note(case: Case, text: str) -> str:
    """回答の末尾に付ける照合結果。判定処理の値だけで作る。"""
    refs = list(dict.fromkeys(_REF.findall(one_line(text))))
    found = list(dict.fromkeys(case.ref(f) for f in map(case.resolve, refs) if f))
    absent = [r[:MAX_REF] for r in refs if case.resolve(r) is None]
    lines = ["", "---", f"照合できた根拠: {'、'.join(found) or 'なし'}"]
    if absent:
        lines.append(f"警告: 判定結果にない根拠が書かれている: {'、'.join(absent[:3])}")
    reason = _conflict(case, text)
    if reason:
        lines.append(f"警告: 回答が判定処理の値と矛盾する。{reason}")
    lines.append(f"判定処理の勧告: {case.verdict_line()}")
    return "\n\n".join(lines)


def _conflict(case: Case, text: str) -> str | None:
    bare = _REF.sub("", text)
    return contradiction(one_line(bare), case.result) or contradiction(bare, case.result)


def marked(case: Case, text: str, label: str = "AIの回答") -> str:
    """AIの文を1行にし、印を付ける。判定処理の値と矛盾していれば警告も付ける。"""
    reason = _conflict(case, text)
    warning = f"【警告: 判定処理の値と矛盾する。{reason}】" if reason else ""
    return f"{label}: {warning}{one_line(text)}"


def check_parts(case: Case, parts: list[types.Part]) -> list[types.Part]:
    """AIの応答の文を照合する。道具の呼出しと同じ応答に書かれた文も対象にする。"""
    calls = any(p.function_call for p in parts)
    checked = []
    for part in parts:
        if part.text and part.text.strip():
            label = "AIの思考" if part.thought else "AIの途中の発言" if calls else "AIの回答"
            part = part.model_copy(update={"text": marked(case, part.text, label) + "\n"})
        checked.append(part)
    text = "".join(p.text or "" for p in parts if not p.thought)
    if calls and (reason := _conflict(case, text)) and not any(_conflict(case, p.text or "") for p in parts):
        checked.append(types.Part(text=f"警告: AIの文が判定処理の値と矛盾する。{reason}\n"))
    if text.strip() and not calls:
        checked.append(types.Part(text="\n" + check_note(case, text)))
    return checked


def key_note(case: Case, settings: Settings) -> str | None:
    """キーがないときに、AIの回答の代わりに返す文。キーがあれば None。"""
    if os.environ.get("GOOGLE_GENAI_USE_VERTEXAI", "").strip().lower() in ("1", "true") and not settings.uses_litellm:
        return None  # この接続先は、APIキーの代わりにクラウドの認証を使う
    lacking = missing_key(settings)
    if lacking is None:
        return None
    return (f"{NO_KEY}（{lacking}）。質問には答えられない。.env にキーを書いて起動し直す。\n\n"
            f"判定処理の勧告: {case.verdict_line()}")


class BoundedAgent(LlmAgent):
    """1回の質問の全体に時間の上限を付けた対話用のエージェント。

    ADK の対話画面には、質問全体の時間の上限を渡す設定がない。応答を1つずつ期限付きで待ち、
    期限を過ぎたら待っている通信を取り消して、中断の文を回答として返す。
    """

    limits: Settings
    verdict: str

    async def _run_async_impl(self, ctx: InvocationContext) -> AsyncGenerator[Event]:
        loop = asyncio.get_running_loop()
        deadline = loop.time() + self.limits.timeout
        events = super()._run_async_impl(ctx)
        reason = ""
        try:
            while True:
                try:
                    event = await asyncio.wait_for(anext(events), max(0.0, deadline - loop.time()))
                except StopAsyncIteration:
                    return
                except Exception as e:
                    if loop.time() >= deadline and isinstance(e, TimeoutError):
                        reason = f"全体の時間の上限（{self.limits.timeout:g}秒）"
                    else:
                        reason = limit_reason(e, self.limits) or ""
                    if not reason:
                        raise
                    break
                yield event
        finally:
            await events.aclose()
        text = f"AIの回答を中断した: {reason}に達した。質問を絞るか、上限の設定を変えてやり直す。\n\n判定処理の勧告: {self.verdict}"
        yield Event(invocation_id=ctx.invocation_id, author=self.name, branch=ctx.branch,
                    content=types.Content(role="model", parts=[types.Part(text=text)]))


def build_root_agent(case: Case, settings: Settings) -> LlmAgent:
    """案件の判定結果を読んで質問に答えるエージェント。"""

    def require_key(callback_context: CallbackContext) -> types.Content | None:
        note = secret_id_note(case.project) or key_note(case, settings)
        return types.Content(role="model", parts=[types.Part(text=note)]) if note else None

    def append_check(callback_context: CallbackContext, llm_response: LlmResponse) -> LlmResponse | None:
        if not llm_response.content:
            return None
        if llm_response.partial:
            # 途中までの文は照合も伏せ字もできないので表示しない。全文がそろった応答で表示する
            return llm_response.model_copy(update={"content": None})
        content = mask_content(llm_response.content)
        content = content.model_copy(update={"parts": check_parts(case, content.parts or [])})
        return llm_response.model_copy(update={"content": content})

    instruction = chat_instruction(case)
    return BoundedAgent(
        limits=settings, verdict=case.verdict_line(), name="pmo_agent",
        description="AI駆動開発の案件の判定結果を読み、根拠を示して質問に答える",
        model=build_model(settings), instruction=lambda _ctx: instruction, tools=list(build_tools(case, None)),
        generate_content_config=generation_config(settings), before_agent_callback=require_key,
        after_model_callback=append_check,
    )


load_dotenv_file()
_settings = load_settings()
configure(_settings.mask_terms, os.environ)
_case = load_case(_settings)
root_agent = build_root_agent(_case, _settings)
app = App(name="pmo_agent", root_agent=root_agent, plugins=[GuardPlugin(_settings, send_terms=_case.send_terms)])
