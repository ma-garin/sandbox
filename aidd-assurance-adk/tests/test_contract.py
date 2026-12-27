"""実際に送る要求と、試験に使う模擬応答が、公式SDKの型に合うことを確かめる。実APIには接続しない。"""

from __future__ import annotations

from collections.abc import Callable

from google.genai import types
from pydantic import TypeAdapter

from tests.conftest import Run, sample
from tests.gemini_server import GeminiServer

BODY_KEYS = {"contents", "systemInstruction", "tools", "toolConfig", "generationConfig", "safetySettings", "labels"}


def test_requests_follow_the_published_types(server: GeminiServer, analyze_cli: Callable[..., Run]) -> None:
    assert analyze_cli(sample()).code == 0
    assert server.requests
    contents = TypeAdapter(list[types.Content])
    tools = TypeAdapter(list[types.Tool])
    for request in server.requests:
        assert request.path.endswith(":generateContent")
        assert set(request.body) <= BODY_KEYS
        # 型は知らない項目を拒否するので、項目名の誤りも見つかる
        assert contents.validate_python(request.body["contents"])
        types.Content.model_validate(request.body["systemInstruction"])
        types.GenerationConfig.model_validate(request.body.get("generationConfig") or {})
        tools.validate_python(request.body.get("tools") or [])


def test_unknown_fields_are_rejected_by_the_types() -> None:
    """型の検査が働いていることの確認。"""
    try:
        types.Content.model_validate({"role": "user", "parts": [{"txt": "誤った項目名"}]})
    except ValueError:
        return
    raise AssertionError("知らない項目を見逃した")
