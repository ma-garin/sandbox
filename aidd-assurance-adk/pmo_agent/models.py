"""モデルの組立て。"""

from __future__ import annotations

from google.adk.models import Gemini
from google.adk.models.base_llm import BaseLlm
from google.genai import types

from .settings import Settings, import_litellm


def build_model(settings: Settings) -> BaseLlm:
    """設定のモデル名に合う接続を作る。"""
    if settings.uses_litellm:
        import_litellm()
        from google.adk.models.lite_llm import LiteLlm

        return LiteLlm(model=settings.model, timeout=settings.agent_timeout, num_retries=settings.http_attempts - 1)
    return Gemini(
        model=settings.model,
        retry_options=types.HttpRetryOptions(attempts=settings.http_attempts, initial_delay=1, max_delay=10),
        client_kwargs={"http_options": types.HttpOptions(timeout=int(settings.agent_timeout * 1000))},
    )


def generation_config(settings: Settings) -> types.GenerateContentConfig:
    return types.GenerateContentConfig(max_output_tokens=settings.max_output_tokens)
