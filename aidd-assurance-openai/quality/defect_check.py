"""不具合の再現試験が、その不具合が戻ったら落ちることを確かめ、結果を defect-tests.json に書く。

使い方: python quality/defect_check.py [DEF-xx …]（番号を書くと、その不具合だけを確かめて表示する。記録は書き換えない）
確かめ方は2つある。
  fixedIn: 直したコミットの1つ前のソースに、いまの試験を当てる
  mutate:  いまのソースの1か所を誤りに戻した写しに、いまの試験を当てる
どちらも、確認（assert）の不一致で落ちたときだけ「確かめた」とする。読込みの失敗や例外は数えない。
"""

from __future__ import annotations

import io
import json
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "quality"))

from collect_lib import matches  # noqa: E402

FILE = ROOT / "quality" / "defect-tests.json"
IGNORE = shutil.ignore_patterns("__pycache__", ".venv", "out", "quality", ".*_cache")


def git(*args: str) -> bytes:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, check=True).stdout


def old_tree(rev: str, into: Path) -> None:
    """1つ前の版のソースに、いまの試験と計算例を重ねる。"""
    with tarfile.open(fileobj=io.BytesIO(git("archive", rev, "."))) as tar:
        tar.extractall(into, filter="data")
    shutil.rmtree(into / "tests", ignore_errors=True)
    shutil.copytree(ROOT / "tests", into / "tests", ignore=IGNORE)
    for p in (ROOT / "assurance" / "data").glob("golden*.json"):
        shutil.copy(p, into / "assurance" / "data" / p.name)


def mutant(change: dict[str, str], into: Path) -> None:
    shutil.copytree(ROOT, into, ignore=IGNORE, dirs_exist_ok=True)
    target = into / change["file"]
    text = target.read_text(encoding="utf-8")
    if text.count(change["from"]) != 1:
        raise SystemExit(f"置換元が1か所に決まらない: {change['file']} {change['from']}")
    target.write_text(text.replace(change["from"], change["to"]), encoding="utf-8")


def run(tree: Path, tests: list[dict[str, str]]) -> list[tuple[str, str, bool, str]]:
    """(ファイル, 試験名, 確認の不一致で落ちたか, 内容) を返す。"""
    out = tree / "junit.xml"
    ids = sorted({f"tests/{t['file']}::{t['name']}" for t in tests})
    command = [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", f"--junitxml={out}", *ids]
    subprocess.run(command, cwd=tree, capture_output=True, check=False, timeout=600)
    rows = []
    for c in ET.parse(out).getroot().iter("testcase"):
        failure = c.find("failure")
        broken = failure if failure is not None else c.find("error")
        # 長い英数字は、試験用の鍵の形をした文字や一時フォルダの名前なので残さない
        text = "合格した" if broken is None else re.sub(r"[A-Za-z0-9_.-]{16,}|/tmp/\\S+", "…", " ".join(broken.get("message", "").split()))[:200]
        missed = failure is not None and text.startswith(("AssertionError", "assert "))
        rows.append((c.get("classname", "").rsplit(".", 1)[-1] + ".py", c.get("name", ""), missed, text))
    return rows


def main() -> int:
    doc: dict[str, Any] = json.loads(FILE.read_text(encoding="utf-8"))
    only = set(sys.argv[1:])
    targets = {k: d for k, d in doc["defects"].items() if not only or k in only}
    groups: dict[str, list[str]] = {}
    for k, d in targets.items():
        key = k if "mutate" in d else git("rev-parse", "--short", f"{d['fixedIn']}^").decode().strip()
        groups.setdefault(key, []).append(k)
    result: dict[str, dict[str, str]] = {}
    for key, names in groups.items():
        with tempfile.TemporaryDirectory() as folder:
            tree = Path(folder) / "tree"
            tree.mkdir()
            change = targets[names[0]].get("mutate")
            if change:
                mutant(change, tree)
            else:
                old_tree(key, tree)
            rows = run(tree, [t for k in names for t in targets[k]["tests"]])
        for k in names:
            mine = [r for t in targets[k]["tests"] for r in rows if matches(t, r[0], r[1])]
            hit = next((r for r in mine if r[2]), None)
            shown = hit[3] if hit else " ／ ".join(dict.fromkeys(r[3] for r in mine)) or "実行されない"
            against = "誤りを戻した写し" if change else key
            result[k] = {"by": "実行" if hit else "未確認", "against": against, "failure": shown}
            print(f"{'落ちた  ' if hit else '要確認  '} {k} {against} {shown[:160]}")
    done = sum(r["by"] == "実行" for r in result.values())
    print(f"確かめた {done}件、要確認 {len(result) - done}件")
    if not only:
        defects = {k: {**d, "confirmed": result[k]} for k, d in doc["defects"].items()}
        summary = {"対象": len(result), "実行して確かめた": done, "未確認": len(result) - done}
        new = {**doc, "summary": summary, "defects": defects}
        FILE.write_text(json.dumps(new, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return 0 if done == len(result) else 1


if __name__ == "__main__":
    raise SystemExit(main())
