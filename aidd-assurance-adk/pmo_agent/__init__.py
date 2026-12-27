"""AI駆動開発の第三者品質保証・PMO支援（Google ADK版）。

root_agent と app は、参照されたときに読み込む。CLI では対話用のエージェントを作らない。
"""

from __future__ import annotations

from typing import Any

__all__ = ["app", "root_agent"]


def __getattr__(name: str) -> Any:
    if name in __all__:
        from importlib import import_module

        return getattr(import_module(f"{__name__}.agent"), name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
