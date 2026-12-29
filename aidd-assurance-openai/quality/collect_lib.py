"""自己照合（collect.py）の処理のうち、試験で確かめる部分。ファイルの読み書きと時刻の取得はしない。"""

from __future__ import annotations

from typing import Any

Data = dict[str, Any]
BAD = ("fail", "error", "skipped")
CHECKS = ("pinned", "vulnerabilities", "licenses", "sbom")


def worst(states: list[str]) -> str:
    """1つの試験IDに複数の確認があるとき、最も悪い結果を採る。不明・未実行も合格にしない。"""
    if not states:
        return "unknown"
    return next((s for s in BAD if s in states), None) or next((s for s in states if s != "pass"), "pass")


def matches(test: Data, file: str, name: str) -> bool:
    """対応表の試験か。引数を書かない試験名は、その試験のすべての引数に当たる。"""
    return bool(file == test["file"] and (name == test["name"] or name.startswith(f"{test['name']}[")))


def link_defects(defects: list[Data], table: Data, cases: list[tuple[str, str, str]], row: Data) -> tuple[list[Data], list[Data]]:
    """不具合を、対応する再現試験の実行結果と結び付ける。

    table は defect-tests.json の defects。cases は実行した全試験の (ファイル, 試験名, 結果)。
    対応する試験の1つでも実行結果になければ、結果を作らない。判定は「合格を確かめられない」のままになる。
    """
    linked, results = [], []
    for d in defects:
        tests = table.get(d["id"], {}).get("tests") or []
        if not tests or d.get("testId"):
            linked.append(d)
            continue
        found = [[s for f, n, s in cases if matches(t, f, n)] for t in tests]
        if all(found):
            states = [s for l_ in found for s in l_]
            results.append({**row, "testId": f"RT-{d['id']}", "status": worst(states), "checks": len(states)})
        linked.append({**d, "testId": f"RT-{d['id']}"})
    return linked, results


def unmapped(defects: list[Data], table: Data) -> list[str]:
    """閉じた重大な不具合のうち、対応する再現試験の記録がないもの。"""
    return [d["id"] for d in defects if d.get("status") == "closed" and d.get("severity") not in ("Medium", "Low")
            and not d.get("testId") and not table.get(d["id"], {}).get("tests")]


def _fresh(record: Data, version: str) -> bool:
    return bool(version) and record.get("version") == version


def supply_gate(supply: Data, secrets: Data, version: str) -> Data:
    """依存部品の検査と秘密情報の走査がどちらも対象版で合格したときだけ「成立」を申告する。

    記録がない・版が違う・読めない項目があるときは申告を作らず、判定を「未確認」のままにする。
    """
    if not _fresh(supply, version) or not _fresh(secrets, version):
        return {}
    states = [(supply.get("checks", {}).get(k) or {}).get("state") for k in CHECKS] + [secrets.get("state")]
    if "fail" in states:
        note = "依存部品か秘密情報の検査で不合格（quality/supply.json、quality/secrets.json）"
        return {"G2-6": {"state": "ng", "note": note, "version": version}}
    if any(s != "pass" for s in states):
        return {}
    note = f"quality/supply.json（{supply['at']}）と quality/secrets.json（{secrets['at']}、{secrets['files']}ファイル）"
    return {"G2-6": {"state": "ok", "note": note, "version": version}}


def source_findings(secrets: Data, version: str) -> Data:
    """対象版で走査した記録があるときだけ、指摘の一覧（0件なら空の一覧）を渡す。"""
    findings = secrets.get("findings")
    return {"sourceFindings": findings} if _fresh(secrets, version) and isinstance(findings, list) else {}


def rollback_record(record: Data, version: str) -> Data:
    """切戻しの実証。対象版で実行した記録があるときだけ、合否を入れる。

    前の版と中身が同じなら、切り戻したことにならないので入れない。
    """
    previous = (record.get("previous") or {}).get("version")
    if not _fresh(record, version) or not previous or previous == version or not isinstance(record.get("passed"), bool):
        return {}
    return {"rollbackTested": record["passed"], "rollbackVersion": version}


def supply_checks(code: int, stdout: str, stderr: str, parts: int) -> Data:
    """tools/supply.py の終了コードと出力を、検査の種類ごとの状態に分ける。最後まで動かなかった検査は合格にしない。"""
    lines = stdout.strip().splitlines()
    finished = parts > 0 and (code == 0 or bool(lines)) and not stderr.strip()
    last = (stderr.strip().splitlines() or lines or ["出力なし"])[-1][:200]

    def of(word: str) -> Data:
        hits = [x for x in lines if x.startswith(word)]
        if hits:
            return {"state": "fail", "note": "、".join(hits)[:400]}
        return {"state": "pass", "note": f"{parts}件に該当なし"} if finished else {"state": "unknown", "note": f"最後まで確かめられない: {last}"}

    if "固定していない" in stderr:
        pinned = {"state": "fail", "note": last}
    else:
        pinned = {"state": "pass", "note": "全部品に版とハッシュがある"} if finished else {"state": "unknown", "note": last}
    sbom = {"state": "pass", "note": f"{parts}件を記載"} if finished else {"state": "unknown", "note": last}
    result = {"pinned": pinned, "vulnerabilities": of("脆弱性"), "licenses": of("ライセンス"), "sbom": sbom}
    # 終了コードが失敗なのに理由を読み取れないときは、合格を残さない
    if code != 0 and not any(c["state"] == "fail" for c in result.values()):
        return {k: {"state": "unknown", "note": f"終了コード {code}: {last}"} for k in result}
    return result
