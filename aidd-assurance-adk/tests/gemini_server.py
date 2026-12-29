"""Gemini API(:generateContent)の形で応答するローカルの模擬サーバー。

届いた要求を記録する。既定の応答は、道具の一覧を見て呼び出し、返ってきた所見の key を根拠に使う。
key は要求の中身からだけ得るので、道具の結果が届かなければ所見を作れない。
"""

from __future__ import annotations

import json
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

Dict = dict[str, Any]
AREA_NAMES = ("計画・進捗管理", "第三者品質保証", "AI利用統制", "原価・投資評価")
CHIEF = "統括PMO"
CHAT = "質問"


@dataclass
class Request:
    """届いた要求。"""

    agent: str
    path: str
    body: Dict
    headers: Dict

    @property
    def text(self) -> str:
        return json.dumps(self.body, ensure_ascii=False)

    @property
    def tool_names(self) -> list[str]:
        return [d["name"] for t in self.body.get("tools") or [] for d in t.get("functionDeclarations") or []]

    def parts(self, kind: str) -> list[Any]:
        return [p[kind] for c in self.body["contents"] for p in c.get("parts") or [] if kind in p]

    def tool_data(self, name: str) -> Any:
        for r in self.parts("functionResponse"):
            if r["name"] == name:
                return r["response"]["data"]
        return None


@dataclass
class Reply:
    """返す応答。"""

    parts: list[Dict] = field(default_factory=list)
    status: int = 200
    delay: float = 0.0
    raw: str | None = None


def call(name: str, **args: Any) -> Dict:
    return {"functionCall": {"name": name, "args": args}}


def finding(refs: list[str], severity: str = "High", **extra: Any) -> Dict:
    return {"title": "模擬の所見", "target": "対象A", "severity": severity, "interpretation": "模擬の解釈",
            "cause": "模擬の仮説", "action": "模擬の対策", "owner": "元請PM", "question": "模擬の質問", "refs": refs,
            **extra}


def decision(refs: list[str], **extra: Any) -> Dict:
    return {"title": "不足した試験を再実行するか", "decider": "元請PM", "options": ["再実行する", "範囲を縮小する"],
            "recommend": "再実行する", "ifUndecided": "不足が残る", "refs": refs, **extra}


def finish(request: Request, output: Dict) -> Reply:
    """型付きの出力を返す。道具で返す指定ならその道具を呼ぶ。"""
    if "set_model_response" in request.tool_names:
        return Reply([call("set_model_response", **output)])
    return Reply([{"text": json.dumps(output, ensure_ascii=False)}])


def read_tools(request: Request) -> Reply | None:
    """まだ道具を呼んでいなければ、呼出しを返す。"""
    if request.parts("functionResponse"):
        return None
    return Reply([call("get_judgement"), call("list_findings", severity="ALL"), call("get_area_details")])


def default_reply(request: Request) -> Reply:
    if request.agent == CHIEF:
        given = json.loads(next(t for t in request.parts("text") if t.startswith("{")))
        refs = [r for rows in given["specialists"].values() for f in rows for r in f["refs"]]
        return finish(request, {"headline": "必須試験の不足を先に解消する。",
                                "decisions": [decision(refs[:2])] if refs else [], "unknowns": ["代替手順の有無"]})
    first = read_tools(request)
    if first:
        return first
    rows = request.tool_data("list_findings")
    if request.agent == CHAT:
        judgement = request.tool_data("get_judgement")
        key = rows[0]["key"] if rows else ""
        if "set_model_response" in request.tool_names:
            return finish(request, {"answer": f"勧告は「{judgement['recommendation']}」。", "refs": [key], "unknowns": []})
        return Reply([{"text": f"勧告は「{judgement['recommendation']}」。[[{key}]]"}])
    return finish(request, {"findings": [
        finding([r["key"]], r["severity"], title=f"{request.agent}の所見{i}") for i, r in enumerate(rows[:2], 1)]})


class GeminiServer:
    """模擬サーバー。replies に担当名ごとの応答関数を入れると既定の応答を置き換える。"""

    def __init__(self) -> None:
        self.requests: list[Request] = []
        self.replies: dict[str, Callable[[Request], Reply]] = {}
        self.version = ""  # 応答に載せるモデルの版。空なら要求と同じ名前
        self._lock = threading.Lock()
        outer = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_POST(self) -> None:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                request = Request(_agent_of(body), self.path, body, dict(self.headers))
                with outer._lock:
                    outer.requests.append(request)
                reply = outer.replies.get(request.agent, default_reply)(request)
                if reply.delay:
                    time.sleep(reply.delay)
                self._send(reply)

            def _send(self, reply: Reply) -> None:
                if reply.raw is not None:
                    text = reply.raw
                elif reply.status != 200:
                    text = json.dumps({"error": {"code": reply.status, "message": "模擬の失敗", "status": "ERROR"}})
                else:
                    text = json.dumps({
                        "modelVersion": outer.version or self.path.split("/")[-1].split(":")[0],
                        "candidates": [{"content": {"role": "model", "parts": reply.parts}, "finishReason": "STOP",
                                        "index": 0}],
                        "usageMetadata": {"promptTokenCount": 80, "candidatesTokenCount": 20, "totalTokenCount": 100}})
                data = text.encode()
                stream = "alt=sse" in self.path
                if stream and reply.status == 200:
                    data = b"data: " + data + b"\r\n\r\n"
                try:
                    self.send_response(reply.status)
                    self.send_header("Content-Type", "text/event-stream" if stream else "application/json")
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                except (BrokenPipeError, ConnectionResetError):
                    self.close_connection = True

            def log_message(self, *args: Any) -> None:
                return

        class Server(ThreadingHTTPServer):
            def handle_error(self, request: Any, client_address: Any) -> None:
                """中断の試験で相手が接続を切っても、記録を汚さない。"""

        self._server = Server(("127.0.0.1", 0), Handler)
        self._server.daemon_threads = True
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self._server.server_address[1]}"

    def of(self, agent: str) -> list[Request]:
        return [r for r in self.requests if r.agent == agent]

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()


def _agent_of(body: Dict) -> str:
    instruction = json.dumps(body.get("systemInstruction") or {}, ensure_ascii=False)
    if "あなたは統括PMO" in instruction:
        return CHIEF
    return next((n for n in AREA_NAMES if f"「{n}」の専門担当" in instruction), CHAT)
