"""切戻しの実証。いまの版の案件データを前の版で使い、もう一度いまの版に戻して使えることを、実際に動かして確かめる。

使い方: python quality/rollback.py [前の版のコミット]（既定は daf9427）
順に、いまの版・前の版・いまの版で、同じ案件データと同じ出力先に対して analyze を実行する。結果は rollback.json に書く。
APIキーは渡さないので、AIへの送信は行わない。
"""

from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import tarfile
import tempfile
from datetime import date
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "quality"))

from collect import digest  # noqa: E402

PREVIOUS = "daf9427"
PACKAGE = next(p.parent.name for p in ROOT.glob("*/__main__.py"))
KEYS = ("API_KEY", "GOOGLE_", "GEMINI_", "OPENAI_", "VERTEX")
JUDGE = """
import json, sys
from assurance import analyze, load_catalog
r = analyze(json.load(open(sys.argv[1], encoding="utf-8")), load_catalog())
s = r["audit"]["summary"]
print(json.dumps({"recommendation": r["release"]["recommendation"], "audit": r["audit"]["verdict"], "valid": s["valid"], "needed": s["needed"],
                  "findings": len(r["findings"]), "gates": [g["result"] for g in r["gates"]["gates"]]}))
"""
WRITE = """
import json, sys
from pathlib import Path
from assurance import load_samples
for p in load_samples():
    text = json.dumps(p, ensure_ascii=False, indent=1) + "\\n"
    Path(sys.argv[1], p["project"]["id"] + ".json").write_text(text, encoding="utf-8")
"""


def call(tree: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not any(w in k for w in KEYS)}
    return subprocess.run([sys.executable, *args], cwd=tree, capture_output=True, text=True, encoding="utf-8", check=False,
                          env={**env, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"})


def use(tree: Path, project: Path, out: Path) -> dict[str, Any]:
    """1つの版で判定し、報告書と所見データを書き出す。problems が空なら使えている。"""
    judged = call(tree, "-c", JUDGE, str(project))
    if judged.returncode:
        return {"problems": [f"判定できない: {judged.stderr[-300:]}"]}
    result: dict[str, Any] = json.loads(judged.stdout)
    r = call(tree, "-m", PACKAGE, "analyze", str(project), "--out", str(out))
    reports, data = sorted(out.glob("*report.md")), sorted(out.glob("*findings*.json"))
    # common/exitcodes.py を持つ版は、出荷保留を3で返す。それより前の版は、勧告によらず0を返す
    hold = (tree / "common" / "exitcodes.py").is_file() and result["recommendation"] != "出荷可の勧告"
    problems = [] if r.returncode == (3 if hold else 0) else [f"終了コード {r.returncode}: {r.stderr[-300:]}"]
    if not reports or not data:
        return {**result, "problems": [*problems, "報告書か所見データがない"]}
    report = reports[0].read_text(encoding="utf-8")
    source = json.loads(project.read_text(encoding="utf-8"))
    if result["recommendation"] not in report or f"{result['valid']}/{result['needed']}件" not in r.stdout + report:
        problems.append("報告書の勧告か充足の件数が、判定の結果と違う")
    if source["project"]["name"] not in report:
        problems.append("報告書に案件名がない")
    if json.loads(data[0].read_text(encoding="utf-8"))["projectId"] != source["project"]["id"]:
        problems.append("所見データの案件IDが違う")
    return {**result, "reportLines": len(report.splitlines()), "problems": problems}


def judgement(step: dict[str, Any]) -> dict[str, Any]:
    """報告書の行数と問題点を除いた、判定の値だけ。"""
    return {k: v for k, v in step.items() if k not in ("reportLines", "problems")}


def main() -> int:
    revision = sys.argv[1] if len(sys.argv) > 1 else PREVIOUS
    archive = subprocess.run(["git", "archive", revision, "."], cwd=ROOT, capture_output=True, check=True).stdout
    cases: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        old, data = work / "previous", work / "data"
        old.mkdir()
        data.mkdir()
        with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
            tar.extractall(old, filter="data")
        previous = call(old, "-c", "import sys; sys.path.insert(0, 'quality'); from collect import digest; print(digest())").stdout.strip()
        written = call(ROOT, "-c", WRITE, str(data))
        if written.returncode:
            raise SystemExit(written.stderr)
        for project in sorted(data.glob("*.json")):
            before, out = project.read_bytes(), work / "out" / project.stem
            steps = {"current": use(ROOT, project, out), "previous": use(old, project, out), "returned": use(ROOT, project, out)}
            problems = [f"{k}: {p}" for k, s in steps.items() for p in s["problems"]]
            if steps["returned"] != steps["current"]:
                problems.append("戻した後の結果が、切り戻す前と違う")
            if project.read_bytes() != before:
                problems.append("案件データが書き換わった")
            cases.append({"project": project.stem, "sameJudgement": judgement(steps["previous"]) == judgement(steps["current"]), **steps, "problems": problems})
    passed = bool(cases) and bool(previous) and not any(c["problems"] for c in cases)
    record = {"version": digest(), "previous": {"commit": revision, "version": previous}, "at": date.today().isoformat(), "passed": passed,
              "how": "同じ案件データと出力先に対し、いまの版・前の版・いまの版の順に analyze を実行した", "cases": cases}
    (ROOT / "quality" / "rollback.json").write_text(json.dumps(record, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"対象版 {record['version']}、前の版 {previous}（{revision}）: {'合格' if passed else '不合格'}")
    for c in cases:
        print(f"  {c['project']} 前の版の勧告 {c['previous'].get('recommendation')}、同じ判定 {c['sameJudgement']} {c['problems'] or ''}")
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
