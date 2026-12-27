"""OpenAI Responses API の模擬サーバー。

実際の SDK から HTTP で受けた要求を記録し、台本に従って応答する。実 API と同じ次の制約も調べ、違反は 400 にする。
- store=false のとき、推論項目を暗号化データなしで送り返せない
- 道具の結果には、対応する呼出しが要る
"""

from __future__ import annotations

import json
import re
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

Json = dict[str, Any]
EXPERTS = ("計画・進捗管理", "第三者品質保証", "AI利用統制", "原価・投資評価")
LEAD = "統括PMO"


@dataclass(frozen=True)
class Reply:
    """HTTP応答。body が文字列ならそのまま返す。"""

    status: int = 200
    body: Json | str = field(default_factory=dict)
    delay: float = 0.0
    headers: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class Call:
    """模擬サーバーが受けた1要求。"""

    agent: str
    body: Json

    @property
    def tool_outputs(self) -> dict[str, Any]:
        names = {i["call_id"]: i["name"] for i in self.body["input"] if i.get("type") == "function_call"}
        return {names[i["call_id"]]: i["output"] for i in self.body["input"] if i.get("type") == "function_call_output"}

    @property
    def raw(self) -> str:
        return json.dumps(self.body, ensure_ascii=False)


Script = Callable[[Call], Reply]


def agent_name(body: Json) -> str:
    m = re.search(r"「([^」]+)」", body.get("instructions") or "")
    return m[1] if m else ""


def _response(output: list[Json]) -> Reply:
    """公開されている仕様で必須の項目をすべて持つ応答。"""
    return Reply(body={
        "id": f"resp_{time.monotonic_ns()}", "object": "response", "created_at": 0, "status": "completed",
        "model": "mock", "output": output, "parallel_tool_calls": True, "tool_choice": "auto", "tools": [],
        "error": None, "incomplete_details": None, "instructions": None, "metadata": {}, "temperature": 1.0,
        "top_p": 1.0, "access_programs": None,
        "usage": {"input_tokens": 100, "output_tokens": 50, "total_tokens": 150,
                  "input_tokens_details": {"cached_tokens": 0, "cache_write_tokens": 0},
                  "output_tokens_details": {"reasoning_tokens": 0}},
    })


def call_tools(*calls: tuple[str, Json]) -> Reply:
    ns = time.monotonic_ns()
    return _response([
        {"type": "reasoning", "id": f"rs_{ns}", "summary": [], "encrypted_content": f"enc-{ns}"},
        *({"type": "function_call", "id": f"fc_{ns}_{i}", "call_id": f"call_{ns}_{i}", "name": name,
           "arguments": json.dumps(args, ensure_ascii=False), "status": "completed"}
          for i, (name, args) in enumerate(calls)),
    ])


def say(value: Json | str) -> Reply:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return _response([{"type": "message", "id": f"msg_{time.monotonic_ns()}", "role": "assistant", "status": "completed",
                       "content": [{"type": "output_text", "text": text, "annotations": [], "logprobs": []}]}])


def api_error(status: int, message: str = "mock error", code: str | None = None, **headers: str) -> Reply:
    return Reply(status, {"error": {"message": message, "type": "mock", "code": code, "param": None}}, headers=headers)


def read_rows(call: Call) -> list[Json]:
    """道具が返した所見。SDK が実行した結果を、要求の本文から取り出す。"""
    rows: list[Json] = json.loads(call.tool_outputs["read_findings"])["data"]["findings"]
    return rows


def finding(row: Json, **changes: Any) -> Json:
    return {"title": f"{row['target']}の是正を先に行う", "target": row["target"], "severity": row["severity"],
            "interpretation": "同じ原因の可能性がある。", "cause": "仮説: 確認の手順がない。", "action": "担当を決めて直す。",
            "owner": row["owner"], "question": "期限はいつか。", "refs": [row["key"]], **changes}


def decision(row: Json, **changes: Any) -> Json:
    return {"title": f"{row['target']}を先に直すか", "decider": "元請PM", "options": ["直す", "見送る"],
            "recommend": "直す。根拠が確定している。", "ifUndecided": "確認できないまま残る。", "refs": [row["key"]], **changes}


def brief(rows: list[Json], **changes: Any) -> Json:
    return {"headline": "不足している証跡をそろえるまで保留とする。", "decisions": [decision(r) for r in rows],
            "unknowns": ["協力会社の追加記録"], **changes}


def default_script(call: Call) -> Reply:
    """道具を呼び、返ってきた所見から出力を作る。"""
    if not call.tool_outputs:
        return call_tools(("read_judgement", {}), ("read_findings", {"severity": "すべて"}))
    rows = read_rows(call)
    if call.agent == LEAD:
        return say(brief(rows[:2]))
    return say({"findings": [finding(r) for r in rows[:2]]})


def _violation(body: Json) -> str:
    called = {i["call_id"] for i in body["input"] if isinstance(i, dict) and i.get("type") == "function_call"}
    for item in body["input"]:
        if item.get("type") == "reasoning" and body.get("store") is False and not item.get("encrypted_content"):
            return "reasoning item not found: store is false"
        if item.get("type") == "function_call_output" and item["call_id"] not in called:
            return "No tool call found for function call output"
    return ""


class MockOpenAI:
    def __init__(self, port: int) -> None:
        self.base_url = f"http://127.0.0.1:{port}/v1"
        self.proxy_url = f"http://127.0.0.1:{port}"
        self.script: Script = default_script
        self.calls: list[Call] = []
        self.paths: list[str] = []
        self.keys: list[str] = []
        self.tunnels: list[str] = []
        self.violations: list[str] = []

    def by_agent(self, name: str) -> list[Call]:
        return [c for c in self.calls if c.agent == name]


@contextmanager
def serve() -> Iterator[MockOpenAI]:
    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def do_CONNECT(self) -> None:
            with lock:
                mock.tunnels.append(self.path)
            self.send_error(403)

        def do_POST(self) -> None:
            body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
            if isinstance(body.get("input"), str):
                body = {**body, "input": [{"role": "user", "content": body["input"]}]}
            call = Call(agent_name(body), body)
            with lock:
                mock.paths.append(self.path)
                mock.keys.append(self.headers.get("authorization", ""))
                mock.calls.append(call)
            broken = _violation(body)
            if broken:
                mock.violations.append(broken)
            reply = api_error(400, broken) if broken else mock.script(call)
            if reply.delay:
                time.sleep(reply.delay)
            data = (reply.body if isinstance(reply.body, str) else json.dumps(reply.body)).encode()
            try:
                self.send_response(reply.status)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                for name, value in reply.headers.items():
                    self.send_header(name.replace("_", "-"), value)
                self.end_headers()
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass  # 時間切れの検査では、相手が先に切る

        def log_message(self, format: str, *args: Any) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    mock = MockOpenAI(server.server_address[1])
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield mock
    finally:
        server.shutdown()
        server.server_close()
