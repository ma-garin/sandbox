"""中断からの再開。完了した担当の結果だけを保存し、次の実行で使う。"""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

from .runlog import write_atomic

SCHEMA = "aidd-resume/1"


class Checkpoint:
    """1案件の途中経過。fingerprint は案件データ・指示文・モデル・判定規則などから作ったハッシュ。

    fingerprint が違う保存分は使わない。伏せ字を済ませた値だけを渡すこと。
    全担当が終わったら clear() で消す。消さないと、次の実行がAIを呼ばずに古い結果を返す。
    """

    def __init__(self, folder: Path | None, name: str, fingerprint: str) -> None:
        self._path = folder / "resume" / f"{name}.json" if folder else None
        self._fingerprint = fingerprint
        self._lock = threading.Lock()
        self._done: dict[str, Any] = self._load()

    def _load(self) -> dict[str, Any]:
        if self._path is None:
            return {}
        try:
            data = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        same = isinstance(data, dict) and data.get("schema") == SCHEMA and data.get("fingerprint") == self._fingerprint
        return dict(data["done"]) if same and isinstance(data.get("done"), dict) else {}

    @property
    def names(self) -> tuple[str, ...]:
        return tuple(self._done)

    def get(self, name: str) -> Any | None:
        return self._done.get(name)

    def save(self, name: str, value: Any) -> None:
        """完了した担当の結果を保存する。書けなくても分析は続ける。"""
        with self._lock:
            self._done = {**self._done, name: value}
            if self._path is None:
                return
            body = {"schema": SCHEMA, "fingerprint": self._fingerprint, "done": self._done}
            try:
                write_atomic(self._path, json.dumps(body, ensure_ascii=False))
            except OSError:
                return

    def clear(self) -> None:
        with self._lock:
            self._done = {}
            if self._path is not None:
                try:
                    self._path.unlink(missing_ok=True)
                except OSError:
                    return
