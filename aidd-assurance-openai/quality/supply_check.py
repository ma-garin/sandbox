"""依存部品の検査を対象版に対して動かし、結果を supply.json に書く。

使い方: python quality/supply_check.py。検査そのものは tools/supply.py が行う。
tools/supply.py か固定の一覧（*.lock）がなければ、記録を作らず「未確認」のままにする。
外部の照会先（OSV・PyPI）につながらないときも、不合格ではなく「確認できない」と書く。
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import tempfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "quality"))

from collect import digest  # noqa: E402
from collect_lib import supply_checks  # noqa: E402

LOCKS = ("requirements.lock", "requirements-dev.lock")


def main() -> int:
    tool, locks = ROOT / "tools" / "supply.py", [n for n in LOCKS if (ROOT / n).is_file()]
    record = ROOT / "quality" / "supply.json"
    if not tool.is_file() or not locks:
        record.unlink(missing_ok=True)
        print("tools/supply.py か固定の一覧がないため、検査しない（未確認）")
        return 1
    with tempfile.TemporaryDirectory() as folder:
        out = Path(folder)
        r = subprocess.run([sys.executable, str(tool), *(a for n in locks for a in ("--lock", n)), "--out", str(out)],
                           cwd=ROOT, capture_output=True, text=True, encoding="utf-8", check=False)
        sbom = out / "sbom.cdx.json"
        parts = len(json.loads(sbom.read_text(encoding="utf-8"))["components"]) if sbom.is_file() else 0
    checks = supply_checks(r.returncode, r.stdout, r.stderr, parts)
    hashes = {n: hashlib.sha256((ROOT / n).read_bytes()).hexdigest() for n in locks}
    body = {"version": digest(), "at": date.today().isoformat(), "tool": "tools/supply.py", "exitCode": r.returncode, "locks": hashes,
            "components": parts, "checks": checks}
    record.write_text(json.dumps(body, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"対象版 {body['version']}、部品 {parts}件")
    for k, c in checks.items():
        print(f"  {k}: {c['state']} {c['note']}")
    return 0 if all(c["state"] == "pass" for c in checks.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
