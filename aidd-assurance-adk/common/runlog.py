"""実行記録。1実行1ファイル。失敗の原因を後から追うために残す。"""

from __future__ import annotations

import json
import os
import threading
import time
from collections.abc import Callable, Mapping
from datetime import datetime
from pathlib import Path
from typing import Any

SCHEMA = "aidd-run/1"
LOG_ENV = "PMO_LOG_DIR"


def write_atomic(path: Path, text: str) -> None:
    """途中で止まっても壊れたファイルを残さない。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(f"{path.name}.{os.getpid()}.part")
    part.write_text(text, encoding="utf-8")
    part.replace(path)


def log_dir(out: Path, env: Mapping[str, str]) -> Path:
    """記録の置き場所。報告書のフォルダには混ぜず、その隣の「<名前>-log」に置く。"""
    chosen = env.get(LOG_ENV, "").strip()
    if chosen:
        return Path(chosen).expanduser()
    full = out.resolve()
    return full.parent / f"{full.name}-log"


def _now() -> str:
    return datetime.now().astimezone().isoformat(timespec="milliseconds")


class RunLog:
    """出来事のたびに書き直す。書く前に clean で鍵と伏せる語を除く。

    記録を書けなくても、分析は止めない（problem に理由が入る）。
    """

    def __init__(self, folder: Path | None, name: str, header: Mapping[str, Any], clean: Callable[[Any], Any]) -> None:
        self._lock = threading.Lock()
        self._clean = clean
        self._clock = time.monotonic()
        self._agent_clock: dict[str, float] = {}
        self.problem = ""
        self.run_id = f"{datetime.now():%Y%m%d-%H%M%S}-{os.getpid()}-{time.monotonic_ns() % 1_000_000:06d}"
        self.path = folder / f"{name}_{self.run_id}.json" if folder else None
        self._data: dict[str, Any] = {
            "schema": SCHEMA, "runId": self.run_id, **header, "startedAt": _now(), "finishedAt": None, "seconds": None,
            "status": "running", "reason": "", "exitCode": None, "agents": [], "events": [],
        }
        self._write()

    @property
    def data(self) -> dict[str, Any]:
        copied: dict[str, Any] = json.loads(json.dumps(self._data, ensure_ascii=False, default=str))
        return copied

    def _write(self) -> None:
        if self.path is None or self.problem:
            return
        try:
            write_atomic(self.path, json.dumps(self._clean(self._data), ensure_ascii=False, indent=1, default=str) + "\n")
        except OSError as e:
            self.problem = f"実行記録を書けない（{e.strerror}）"

    def event(self, kind: str, agent: str = "", **detail: Any) -> None:
        """出来事を足す。kind は api_call / retry / error / tool / limit / reuse など。"""
        with self._lock:
            row = {"at": _now(), "kind": kind, "agent": agent, **detail}
            self._data = {**self._data, "events": [*self._data["events"], row]}
            self._write()

    def agent_start(self, agent: str) -> None:
        with self._lock:
            self._agent_clock[agent] = time.monotonic()
            row = {"agent": agent, "startedAt": _now(), "finishedAt": None, "seconds": None, "outcome": "running", "failure": ""}
            self._data = {**self._data, "agents": [*(a for a in self._data["agents"] if a["agent"] != agent), row]}
            self._write()

    def agent_end(self, agent: str, outcome: str, failure: str = "", **more: Any) -> None:
        """outcome は done / failed / aborted / reused。failure は失敗の種類。"""
        with self._lock:
            began = self._agent_clock.get(agent, time.monotonic())
            old = next((a for a in self._data["agents"] if a["agent"] == agent), {"agent": agent, "startedAt": _now()})
            row = {**old, "finishedAt": _now(), "seconds": round(time.monotonic() - began, 3), "outcome": outcome,
                   "failure": failure, **more}
            self._data = {**self._data, "agents": [*(a for a in self._data["agents"] if a["agent"] != agent), row]}
            self._write()

    def finish(self, status: str, reason: str = "", exit_code: int | None = None, **more: Any) -> None:
        with self._lock:
            agents = [{**a, "outcome": "aborted", "failure": a["failure"] or reason} if a["outcome"] == "running" else a
                      for a in self._data["agents"]]
            self._data = {**self._data, **more, "agents": agents, "status": status, "reason": reason, "exitCode": exit_code,
                          "finishedAt": _now(), "seconds": round(time.monotonic() - self._clock, 3)}
            self._write()
