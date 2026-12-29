"""gen-cases.mjs の出力を読み、Python版の判定と突き合わせる。差か例外が1件でもあれば失敗する。

実行: node test/tools/gen-cases.mjs | python test/tools/compare.py <assurance/ を持つフォルダ> [--min 10000]
"""

from __future__ import annotations

import argparse
import functools
import json
import multiprocessing
import sys
from typing import Any


def difference(a: Any, b: Any, path: str = "") -> str:
    """最初の違いの場所を返す。同じなら空。真偽値と数値は区別する。"""
    if isinstance(a, bool) != isinstance(b, bool):
        return path or "/"
    if isinstance(a, dict) and isinstance(b, dict):
        for k in sorted({*a, *b}):
            if k not in a or k not in b:
                return f"{path}/{k}"
            if found := difference(a[k], b[k], f"{path}/{k}"):
                return found
        return ""
    if isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            return f"{path}（件数 {len(a)} と {len(b)}）"
        return next((f for i, (x, y) in enumerate(zip(a, b)) if (f := difference(x, y, f"{path}/{i}"))), "")
    return "" if a == b and type(a) is not dict and type(a) is not list else path or "/"


@functools.cache
def catalog() -> Any:
    """判定規則は、処理ごとに1回だけ読む。"""
    from assurance.project_io import load_catalog

    return load_catalog()


def check(line: str) -> str:
    from assurance.engine import analyze

    case = json.loads(line)
    try:
        python = json.loads(json.dumps(analyze(case["input"], catalog()), allow_nan=False))
    except Exception as e:  # noqa: BLE001 -- 例外も差として数える
        return f"{case['id']}: Python版の例外 {type(e).__name__}: {e}"[:300]
    if "exception" in case["js"]:
        return f"{case['id']}: JavaScript版の例外 {case['js']['exception']}"[:300]
    found = difference(case["js"], python)
    return f"{case['id']}: {found}"[:300] if found else ""


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root")
    parser.add_argument("--min", type=int, default=10000)
    parser.add_argument("--show", type=int, default=30)
    args = parser.parse_args()
    sys.path.insert(0, args.root)
    total, bad = 0, []
    with multiprocessing.get_context("fork").Pool() as pool:
        for found in pool.imap(check, sys.stdin, chunksize=4):
            total += 1
            if found:
                bad.append(found)
    print(f"比較 {total}件、差 {len(bad)}件")
    print("\n".join(bad[: args.show]))
    if total < args.min:
        print(f"件数が {args.min} 件に足りない")
    return 1 if bad or total < args.min else 0


if __name__ == "__main__":
    sys.exit(main())
