"""この開発自体を判定処理で照合する。

固定済みの必須試験（plan.json）、試験の実行結果、開発の記録（evidence.json）を合わせて判定し、
project.json と RESULT.md を作る。使い方: python quality/collect.py
"""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from datetime import date
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

HERE = ROOT / "quality"
sys.path.insert(0, str(HERE))

from collect_lib import link_defects, rollback_record, source_findings, supply_gate, unmapped, worst  # noqa: E402

from assurance import analyze, load_catalog  # noqa: E402

SOURCES = ("*.py", "*.json", "requirements.txt")
EXCLUDE = {"quality", "tests", "__pycache__", ".venv", "out", "out-log", "sbom"}


def digest() -> str:
    """配布するソースの識別値。試験、記録、道具が作る「.」で始まるフォルダは含めない。"""
    files = sorted({p for pat in SOURCES for p in ROOT.rglob(pat) if not EXCLUDE & set(parts := p.relative_to(ROOT).parts)
                    and not any(x.startswith(".") for x in parts) and parts[0] != "samples"})  # samples は「samples」コマンドの出力
    h = hashlib.sha256()
    for p in files:
        h.update(str(p.relative_to(ROOT)).encode() + b"\0" + p.read_bytes() + b"\0")
    return h.hexdigest()[:12]


def run_tests() -> list[tuple[str, str, str]]:
    """全試験を実行し、(ファイル, 試験名, 結果) を返す。"""
    with tempfile.TemporaryDirectory() as d:
        out = Path(d) / "junit.xml"
        r = subprocess.run([sys.executable, "-m", "pytest", "-q", f"--junitxml={out}", "tests"], cwd=ROOT, capture_output=True, text=True, check=False)
        if not out.exists():
            raise SystemExit(f"試験を起動できない。\n{r.stdout[-2000:]}{r.stderr[-2000:]}")
        cases = []
        for c in ET.parse(out).getroot().iter("testcase"):
            status = next((s for tag, s in (("failure", "fail"), ("error", "error"), ("skipped", "skipped")) if c.find(tag) is not None), "pass")
            cases.append((c.get("classname", "").rsplit(".", 1)[-1] + ".py", c.get("name", ""), status))
        return cases


def read(name: str) -> dict[str, Any]:
    p = HERE / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def table(head: list[str], rows: list[list[Any]]) -> list[str]:
    def cell(v: Any) -> str:
        return str("" if v is None else v).replace("|", "\\|").replace("\n", " ")

    if not rows:
        return ["該当なし。"]
    return [f"| {' | '.join(head)} |", f"|{'|'.join('---' for _ in head)}|", *(f"| {' | '.join(cell(c) for c in r)} |" for r in rows)]


def main() -> int:
    plan, evidence, version, today = read("plan.json"), read("evidence.json"), digest(), date.today().isoformat()
    cases = run_tests()
    known = {t["testId"] for t in plan["requiredTests"]}
    condition = plan["requiredTests"][0]["condition"]
    group: dict[str, list[str]] = {}
    for _, name, status in cases:
        m = re.search(r"t[oa]\d\d", name, re.I)
        if m and m.group(0).upper() in known:
            group.setdefault(m.group(0).upper(), []).append(status)
    # 1つの必須試験に複数の確認がある場合、すべて合格したときだけ合格とする
    row = {"runId": f"RUN-{today.replace('-', '')}-{version}", "version": version, "condition": condition, "at": today}
    results = [{**row, "testId": k, "status": worst(v), "checks": len(v)} for k, v in sorted(group.items())]
    # 不具合の再現試験・依存部品と秘密情報の検査・切戻しは、実行した結果の記録からだけ入れる。記録がないか版が違えば「未確認」のままになる
    table_of, secrets = read("defect-tests.json").get("defects", {}), read("secrets.json")
    defects, repeated = link_defects(evidence.get("defects", []), table_of, cases, row)
    gates = {**plan.get("gates", {}), **evidence.get("gates", {}), **supply_gate(read("supply.json"), secrets, version)}
    project = {**plan, **evidence, "project": {**plan["project"], **evidence.get("project", {}), "candidateVersion": version}, "testResults": [*results, *repeated],
               "defects": defects, "gates": gates, **source_findings(secrets, version),
               "release": {**evidence.get("release", {}), "testedHash": version, "deliverHash": version, **rollback_record(read("rollback.json"), version)}}
    r = analyze(project, load_catalog())
    (HERE / "project.json").write_text(json.dumps(project, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    s, bad = r["audit"]["summary"], [n for _, n, st in cases if st != "pass"]
    state = {"ok": "成立", "ng": "不成立", "unknown": "未確認", "na": "対象外"}
    findings = [f for f in r["active"] if f["severity"] != "Low"]
    md = [
        f"# 判定結果: {plan['project']['name']}", "",
        f"**{r['release']['recommendation']}**。必須試験 {s['needed']}件のうち合格を確認できたのは {s['valid']}件。実行した試験は全{len(cases)}件、合格以外 {len(bad)}件。", "",
        *table(["項目", "内容"], [["対象版（ソースの識別値）", version], ["作成日", today], ["試験の条件", condition]]), "",
        "## 出荷条件", "", *table(["条件", "状態", "根拠"], [[c["label"], state[c["state"]], c["evidence"]] for c in r["release"]["checklist"]]), "",
        "## 必須試験の照合", "", *table(["試験ID", "確認内容", "判定", "理由"], [[i["testId"], i["title"], i["state"], i["reason"]] for i in r["audit"]["items"]]), "",
        "## 指摘", "", *table(["重大度", "規則", "所見", "根拠", "是正"], [[f["severity"], f["ruleId"], f["title"], f["evidence"], f["action"]] for f in findings]), "",
        "## 判定の限界", "",
        "- AIの応答は模擬サーバーで検証した。試験の合格は、実際のAPIでの動作と回答の質を保証しない。",
        "- 作成と検証は別の担当が行ったが、どちらもAIである。人による審査と決裁は済んでいない。",
        "- この結果は勧告であり、受入の決裁ではない。", "",
    ]
    (HERE / "RESULT.md").write_text("\n".join(md), encoding="utf-8")
    print(f"対象版 {version}\n実行 {len(cases)}件、合格以外 {len(bad)}件\n必須試験 {s['valid']}/{s['needed']}件（{r['audit']['verdict']}）\n{r['release']['recommendation']}")
    if missing := unmapped(defects, table_of):
        print(f"再現試験の対応がない重大な不具合: {'、'.join(missing)}")
    for c in r["release"]["checklist"]:
        if c["state"] != "ok":
            print(f"  {state[c['state']]} {c['label']}: {c['evidence']}")
    return 0 if s["valid"] == s["needed"] and not bad else 1


if __name__ == "__main__":
    raise SystemExit(main())
