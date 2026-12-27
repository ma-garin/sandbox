"""案件データと同梱データの読み書き。"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

DATA_DIR = Path(__file__).resolve().parent / "data"
SCHEMA = "aidd-assurance/1"

_LIST_KEYS = ("requirements", "designs", "changes", "requiredTests", "testResults", "exemptions", "repeats", "defects",
              "aiRuns", "controls", "controlTests", "vendors", "people", "roleNeeds", "risks", "issues",
              "sourceFindings", "aiFindings")
_DICT_KEYS = ("diagnosis", "gates", "aiPolicy", "harness", "metrics", "trend", "capacity", "schedule", "budget",
              "release", "mutation", "findingStatus")


def _read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError as e:
        raise FileNotFoundError(f"ファイルがありません: {path}") from e
    except OSError as e:
        raise OSError(f"ファイルを読めません: {path}（{e.strerror}）") from e
    except UnicodeDecodeError as e:
        raise ValueError(f"UTF-8 で読めません: {path}") from e
    except json.JSONDecodeError as e:
        raise ValueError(f"JSON の形式が正しくありません: {path}（{e.lineno}行目）") from e


def load_catalog() -> dict[str, Any]:
    catalog: dict[str, Any] = _read_json(DATA_DIR / "catalog.json")
    return catalog


def load_project(path: str | Path) -> dict[str, Any]:
    """案件データを読み、schema と必須キーを検査する。"""
    data = _read_json(Path(path))
    if not isinstance(data, dict):
        raise ValueError("案件データの最上位はオブジェクトにしてください。")  # noqa: TRY004
    if data.get("schema") != SCHEMA:
        raise ValueError(f'schema が "{SCHEMA}" ではありません: {data.get("schema")!r}')
    project = data.get("project")
    if not isinstance(project, dict):
        raise ValueError("必須キー project がありません。")  # noqa: TRY004
    for key in ("id", "name"):
        if not isinstance(project.get(key), str) or not project[key].strip():
            raise ValueError(f"必須キー project.{key} がありません。")
    for keys, kind, label in ((_LIST_KEYS, list, "配列"), (_DICT_KEYS, dict, "オブジェクト")):
        for key in keys:
            if data.get(key) is not None and not isinstance(data[key], kind):
                raise ValueError(f"{key} は{label}にしてください。")
    return data


def load_samples() -> list[dict[str, Any]]:
    """同梱の架空案件を読む。"""
    return [load_project(path) for path in sorted((DATA_DIR / "samples").glob("*.json"))]


def dump_json(data: Any, path: str | Path | None = None) -> str:
    """JSON 文字列にする。path を指定すれば書き出す。"""
    body = json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    if path is not None:
        try:
            Path(path).write_text(body, encoding="utf-8")
        except OSError as e:
            raise OSError(f"書き出せません: {path}（{e.strerror}）") from e
    return body
