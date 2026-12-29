"""秘密情報の走査。git で管理しているファイル（未追加の新しいファイルを含む）を、判定処理のソース走査で調べる。

使い方: python quality/secrets_check.py。結果は secrets.json に書く。該当した文字は書かない。
"""

from __future__ import annotations

import json
import subprocess
import sys
from datetime import date
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "quality")]

from collect import digest  # noqa: E402

from assurance import scan_source  # noqa: E402

RULES = ("SC-01", "SC-02")


def secrets_in(files: list[dict[str, str]]) -> list[dict[str, Any]]:
    return [f for f in scan_source(files)["findings"] if f["ruleId"] in RULES]


def works() -> bool:
    """走査が、認証情報の形の文字を実際に見つけるか。鍵の形の文字をこのファイルに残さないよう、組み立てて渡す。"""
    planted = [("AK" + "IA" + "A" * 16, "SC-01"), ("pass" + 'word = "' + "k9" * 6 + '"', "SC-02")]
    return all([f["ruleId"] for f in secrets_in([{"path": "x", "text": text}])] == [rule] for text, rule in planted)


def main() -> int:
    listed = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "."],
                            cwd=ROOT, capture_output=True, check=True).stdout.decode().split("\0")
    # この走査の記録は、走査のたびに変わるので除く
    names = sorted({n for n in listed if n and n != "quality/secrets.json" and (ROOT / n).is_file()})
    files = [{"path": n, "text": (ROOT / n).read_text(encoding="utf-8", errors="replace")} for n in names]
    found = secrets_in(files)
    state = "pass" if files and works() and not found else "fail"
    record = {"version": digest(), "at": date.today().isoformat(), "rules": list(RULES), "files": len(files), "state": state, "findings": found}
    (ROOT / "quality" / "secrets.json").write_text(json.dumps(record, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"対象版 {record['version']}、{len(files)}ファイル: {'該当なし' if state == 'pass' else '不合格'}")
    for f in found:
        print(f"  {f['ruleId']} {f['target']}")
    return 0 if state == "pass" else 1


if __name__ == "__main__":
    raise SystemExit(main())
