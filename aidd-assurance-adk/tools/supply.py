"""固定した依存部品の脆弱性検査・ライセンス検査・SBOM 作成。3つのフォルダで同じ内容を保つ。

使い方: python tools/supply.py --lock requirements.lock [--npm-lock package-lock.json] --out sbom
重大度が High 以上、または重大度が分からない脆弱性があれば失敗する。
許可していないライセンス、または分からないライセンスがあれば失敗する。
問い合わせ（OSV・PyPI）に失敗した場合も失敗する。標準ライブラリだけを使う。
"""

from __future__ import annotations

import argparse
import base64
import json
import math
import re
import sys
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path
from typing import Any, NamedTuple

OSV = "https://api.osv.dev/v1"
ALLOWED = frozenset({
    "0BSD", "Apache-2.0", "BSD", "BSD-2-Clause", "BSD-3-Clause", "CC0-1.0", "ISC", "MIT", "MIT-0", "MIT-CMU",
    "MPL-2.0", "PSF-2.0", "Python-2.0", "Unlicense", "Zlib",
})
# PyPI の分類名と自由記述の表記。ここにない表記は「分からない」として失敗させる
NAMES = {
    "MIT License": "MIT", "Apache Software License": "Apache-2.0", "BSD License": "BSD",
    "Mozilla Public License 2.0 (MPL 2.0)": "MPL-2.0", "Python Software Foundation License": "PSF-2.0",
    "ISC License (ISCL)": "ISC", "Apache 2.0": "Apache-2.0", "Apache License, Version 2.0": "Apache-2.0",
    "PSF": "PSF-2.0",
}
RANK = {"LOW": 1, "MODERATE": 2, "MEDIUM": 2, "HIGH": 3, "CRITICAL": 4}
Fetch = Callable[[str, "dict[str, Any] | None"], "dict[str, Any]"]


class Component(NamedTuple):
    ecosystem: str  # "PyPI" か "npm"
    name: str
    version: str
    hashes: tuple[tuple[str, str], ...]  # (SBOM の方式名, 16進の値)
    license: str = ""

    @property
    def purl(self) -> str:
        return f"pkg:{self.ecosystem.lower()}/{self.name}@{self.version}"


def parse_lock(text: str) -> list[Component]:
    """ハッシュ付きの lock を読む。版かハッシュのない行は失敗させる。"""
    found = []
    for line in re.sub(r"\\\r?\n", " ", text).splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        m = re.match(r"([A-Za-z0-9._-]+)(?:\[[^\]]*\])?==([^\s;]+)", line)
        hashes = re.findall(r"--hash=sha256:([0-9a-f]{64})", line)
        if not m or not hashes:
            raise ValueError(f"版とハッシュを固定していない行がある: {line[:80]}")
        name = re.sub(r"[-_.]+", "-", m[1]).lower()
        found.append(Component("PyPI", name, m[2], tuple(("SHA-256", h) for h in hashes)))
    return found


def parse_npm_lock(text: str) -> list[Component]:
    found = []
    for path, p in json.loads(text)["packages"].items():
        if not path:
            continue
        if not p.get("version") or not p.get("integrity"):
            raise ValueError(f"版とハッシュを固定していない部品がある: {path}")
        algorithm, value = p["integrity"].split("-", 1)
        hashes = ((algorithm.upper().replace("SHA", "SHA-"), base64.b64decode(value).hex()),)
        name = path.rsplit("node_modules/", 1)[-1]
        found.append(Component("npm", name, p["version"], hashes, p.get("license", "")))
    return found


def license_ok(expression: str, allowed: frozenset[str] = ALLOWED) -> bool:
    """SPDX の式を読む。OR はどれか1つ、AND はすべてが許可されていれば通す。読めない式は通さない。"""
    words = re.findall(r"\(|\)|[^\s()]+", expression)
    pos = 0

    def take() -> str:
        nonlocal pos
        word = words[pos] if pos < len(words) else ""
        pos += 1
        return word

    def peek() -> str:
        return words[pos].upper() if pos < len(words) else ""

    def atom() -> bool:
        word = take()
        if word == "(":
            value = either()
            if take() != ")":
                raise ValueError(expression)
            return value
        if word.upper() in ("", ")", "AND", "OR", "WITH"):
            raise ValueError(expression)
        return word in allowed

    def both() -> bool:
        value = atom()
        while peek() == "AND":
            take()
            value = atom() and value
        return value

    def either() -> bool:
        value = both()
        while peek() == "OR":
            take()
            value = both() or value
        return value

    try:
        return either() and pos == len(words)
    except ValueError:
        return False


def license_of(info: dict[str, Any]) -> str:
    """PyPI の info からライセンスの式を作る。分からなければ空。"""
    if info.get("license_expression"):
        return str(info["license_expression"])
    names = [c.split(" :: ")[-1] for c in info.get("classifiers") or [] if c.startswith("License ::")]
    names = [n for n in names if n != "OSI Approved"]
    if names:
        return " AND ".join(NAMES.get(n, "UNKNOWN") for n in names)
    free = str(info.get("license") or "").strip()
    return NAMES.get(free, free if free in ALLOWED else "")


def cvss3_score(vector: str) -> float | None:
    """CVSS 3.x の基本値。読めなければ None。"""
    if not vector.startswith("CVSS:3."):
        return None
    m = dict(part.split(":", 1) for part in vector.split("/")[1:] if ":" in part)
    try:
        changed = {"U": False, "C": True}[m["S"]]
        av = {"N": 0.85, "A": 0.62, "L": 0.55, "P": 0.2}[m["AV"]]
        ac = {"L": 0.77, "H": 0.44}[m["AC"]]
        pr = {"N": 0.85, "L": 0.68 if changed else 0.62, "H": 0.5 if changed else 0.27}[m["PR"]]
        ui = {"N": 0.85, "R": 0.62}[m["UI"]]
        c, i, a = ({"H": 0.56, "L": 0.22, "N": 0.0}[m[k]] for k in "CIA")
    except KeyError:
        return None
    iss = 1 - (1 - c) * (1 - i) * (1 - a)
    impact = 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 if changed else 6.42 * iss
    if impact <= 0:
        return 0.0
    total = (1.08 if changed else 1.0) * (impact + 8.22 * av * ac * pr * ui)
    return math.ceil(min(total, 10) * 10 - 1e-6) / 10


def rank_of(record: dict[str, Any]) -> int | None:
    """1件の記録の重大度（1=Low から 4=Critical）。分からなければ None。"""
    ranks = []
    for holder in [record, *record.get("affected", [])]:
        for key in ("database_specific", "ecosystem_specific"):
            word = str((holder.get(key) or {}).get("severity", "")).upper()
            if word in RANK:
                ranks.append(RANK[word])
        for s in holder.get("severity") or []:
            score = cvss3_score(str(s.get("score", ""))) if isinstance(s, dict) else None
            if score is not None:
                ranks.append(4 if score >= 9 else 3 if score >= 7 else 2 if score >= 4 else 1)
    return max(ranks) if ranks else None


def blocks(records: list[dict[str, Any]]) -> bool:
    """同じ脆弱性の記録（別名を含む）から、失敗にするかを決める。重大度がどこにもなければ失敗。"""
    ranks = [r for r in map(rank_of, records) if r is not None]
    return not ranks or max(ranks) >= RANK["HIGH"]


def fetch_json(url: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(url, data=data, headers={"User-Agent": "supply-check"})  # noqa: S310
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:  # noqa: S310
                loaded: dict[str, Any] = json.load(response)
                return loaded
        except urllib.error.HTTPError as e:
            if e.code < 500 or attempt == 2:
                raise
        except OSError:
            if attempt == 2:
                raise
    raise OSError(url)


def vulnerable(component: Component, fetch: Fetch) -> list[str]:
    """失敗にする脆弱性の番号を返す。"""
    query: dict[str, Any] = {"package": {"ecosystem": component.ecosystem, "name": component.name},
                             "version": component.version}
    found: list[str] = []
    while True:
        page = fetch(f"{OSV}/query", query)
        for record in page.get("vulns", []):
            if record.get("withdrawn"):
                continue
            records = [record]
            if rank_of(record) is None:
                for alias in record.get("aliases", []):
                    try:
                        records.append(fetch(f"{OSV}/vulns/{alias}", None))
                    except urllib.error.HTTPError as e:
                        if e.code != 404:
                            raise
            if blocks(records):
                found.append(record["id"])
        if not page.get("next_page_token"):
            return found
        query = {**query, "page_token": page["next_page_token"]}


def sbom(components: list[Component]) -> dict[str, Any]:
    return {
        "bomFormat": "CycloneDX", "specVersion": "1.5", "version": 1,
        "components": [{
            "type": "library", "bom-ref": c.purl, "name": c.name, "version": c.version, "purl": c.purl,
            "hashes": [{"alg": a, "content": h} for a, h in c.hashes],
            "licenses": [{"expression": c.license}] if c.license else [],
        } for c in components],
    }


def run(components: list[Component], out: Path, fetch: Fetch = fetch_json) -> list[str]:
    """SBOM とライセンス一覧を書き、失敗の理由を返す。"""
    merged: dict[str, Component] = {}
    for c in components:
        old = merged.get(c.purl)
        merged[c.purl] = c._replace(hashes=tuple(sorted({*c.hashes, *(old.hashes if old else ())})))
    listed, problems = [], []
    for c in sorted(merged.values()):
        if c.ecosystem == "PyPI":
            c = c._replace(license=license_of(fetch(f"https://pypi.org/pypi/{c.name}/{c.version}/json", None)["info"]))
        listed.append(c)
        if not license_ok(c.license):
            problems.append(f"ライセンス: {c.purl} は許可していない種類か不明（{c.license or '記載なし'}）")
        problems += [f"脆弱性: {c.purl} に High 以上か重大度不明の {v}" for v in vulnerable(c, fetch)]
    out.mkdir(parents=True, exist_ok=True)
    (out / "sbom.cdx.json").write_text(json.dumps(sbom(listed), indent=2) + "\n", encoding="utf-8")
    table = "".join(f"{c.purl}\t{c.license or 'UNKNOWN'}\n" for c in listed)
    (out / "licenses.tsv").write_text(table, encoding="utf-8")
    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lock", action="append", default=[], type=Path)
    parser.add_argument("--npm-lock", action="append", default=[], type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args(argv)
    components = [c for p in args.lock for c in parse_lock(p.read_text(encoding="utf-8"))]
    components += [c for p in args.npm_lock for c in parse_npm_lock(p.read_text(encoding="utf-8"))]
    if not components:
        print("検査する部品がない")
        return 1
    problems = run(components, args.out)
    print("\n".join(problems) or f"問題なし（{len(components)}行）")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
