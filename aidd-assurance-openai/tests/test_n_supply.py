"""依存部品の検査の判定。通信はせず、問い合わせの応答を差し替える。"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from tools import supply

H = "a" * 64
LOCK = f"# c\nurllib3==1.26.4 ; sys_platform == 'win32' \\\n    --hash=sha256:{H}\n    # via x\n"


def fake(vulns: list[dict[str, Any]], license_: str = "MIT", aliases: dict[str, Any] | None = None) -> supply.Fetch:
    def fetch(url: str, body: dict[str, Any] | None) -> dict[str, Any]:
        if "pypi.org" in url:
            return {"info": {"license_expression": license_}}
        if url.endswith("/query"):
            return {"vulns": vulns}
        return dict((aliases or {})[url.rsplit("/", 1)[1]])

    return fetch


def vuln(severity: str) -> dict[str, Any]:
    return {"id": "GHSA-x", "database_specific": {"severity": severity}}


def check(tmp_path: Path, fetch: supply.Fetch) -> list[str]:
    return supply.run(supply.parse_lock(LOCK), tmp_path, fetch)


@pytest.mark.parametrize("severity", ["HIGH", "CRITICAL"])
def test_n45_vulnerable_version_of_high_or_above_fails(tmp_path: Path, severity: str) -> None:
    assert "GHSA-x" in check(tmp_path, fake([vuln(severity)]))[0]


@pytest.mark.parametrize("severity", ["LOW", "MODERATE"])
def test_n45_below_high_passes(tmp_path: Path, severity: str) -> None:
    assert check(tmp_path, fake([vuln(severity)])) == []


def test_n45_unknown_severity_fails(tmp_path: Path) -> None:
    assert check(tmp_path, fake([{"id": "PYSEC-1"}]))
    assert check(tmp_path, fake([{"id": "PYSEC-1", "severity": [{"type": "CVSS_V4", "score": "CVSS:4.0/AV:N"}]}]))


def test_n45_severity_is_taken_from_alias_and_cvss(tmp_path: Path) -> None:
    record = {"id": "PYSEC-1", "aliases": ["GHSA-y"]}
    assert check(tmp_path, fake([record], aliases={"GHSA-y": vuln("LOW")})) == []
    assert check(tmp_path, fake([record], aliases={"GHSA-y": vuln("HIGH")}))
    assert supply.cvss3_score("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H") == 9.8
    assert supply.cvss3_score("CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N") == 1.8


def test_n45_query_failure_fails(tmp_path: Path) -> None:
    def fetch(url: str, body: dict[str, Any] | None) -> dict[str, Any]:
        raise OSError("offline")

    with pytest.raises(OSError, match="offline"):
        check(tmp_path, fetch)


@pytest.mark.parametrize(("expression", "ok"), [
    ("MIT", True), ("Apache-2.0 OR GPL-3.0-only", True), ("BSD-3-Clause AND MIT", True),
    ("(MIT OR GPL-3.0-only) AND GPL-2.0-only", False), ("GPL-3.0-only", False), ("MIT AND", False), ("", False),
])
def test_n45_license_rule(tmp_path: Path, expression: str, ok: bool) -> None:
    assert supply.license_ok(expression) is ok
    assert (check(tmp_path, fake([], expression)) == []) is ok


def test_n45_lock_without_hash_is_refused() -> None:
    with pytest.raises(ValueError, match="固定していない"):
        supply.parse_lock("urllib3>=1.0\n")


def test_n45_sbom_and_license_list_are_written(tmp_path: Path) -> None:
    check(tmp_path, fake([]))
    bom = json.loads((tmp_path / "sbom.cdx.json").read_text(encoding="utf-8"))
    assert bom["bomFormat"] == "CycloneDX"
    assert bom["components"][0]["purl"] == "pkg:pypi/urllib3@1.26.4"
    assert (tmp_path / "licenses.tsv").read_text(encoding="utf-8") == "pkg:pypi/urllib3@1.26.4\tMIT\n"
