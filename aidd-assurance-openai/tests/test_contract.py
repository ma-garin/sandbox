"""実際に送る要求と、試験に使う模擬応答が、公式SDKの型に合うことを確かめる。実APIには接続しない。"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from openai.types.responses import Response
from openai.types.responses.response_create_params import ResponseCreateParamsNonStreaming
from pydantic import TypeAdapter

from . import mock_openai
from .conftest import Cli
from .mock_openai import MockOpenAI


def _schemas(body: dict[str, Any]) -> list[dict[str, Any]]:
    found = [t["parameters"] for t in body.get("tools") or []]
    form = (body.get("text") or {}).get("format")
    return [*found, form["schema"]] if form else found


def _objects(node: Any) -> list[dict[str, Any]]:
    if isinstance(node, list):
        return [o for v in node for o in _objects(v)]
    if not isinstance(node, dict):
        return []
    return [*([node] if "properties" in node else []), *(o for v in node.values() for o in _objects(v))]


def test_requests_follow_the_published_types(online: MockOpenAI, cli: Cli, lib: Path) -> None:
    assert cli("analyze", lib).code == 3
    assert online.calls
    known = set(ResponseCreateParamsNonStreaming.__annotations__)
    adapter = TypeAdapter(ResponseCreateParamsNonStreaming)
    for body in (c.body for c in online.calls):
        adapter.validate_python(body)
        assert set(body) <= known
        assert body["store"] is False
        # 型を固定する出力では、すべての項目を必須にし、余分な項目を禁じる必要がある
        assert all(t["strict"] is True for t in body.get("tools") or [])
        for obj in (o for s in _schemas(body) for o in _objects(s)):
            assert obj["additionalProperties"] is False
            assert set(obj["required"]) == set(obj["properties"])


def test_mock_replies_follow_the_published_types() -> None:
    replies = [mock_openai.say("本文"), mock_openai.say({"findings": []}), mock_openai.call_tools(("read_judgement", {}))]
    for reply in replies:
        assert isinstance(reply.body, dict)
        Response.model_validate(reply.body)
