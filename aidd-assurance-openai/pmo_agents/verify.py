"""AIの出力を判定結果と照合する。AIは使わない。"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any

from .models import MAX_DECISIONS, MAX_FINDINGS, MAX_UNKNOWNS, Answer, Brief, Exclusion, ExpertFinding
from .redact import one_line, plain, redact, strip_controls
from .views import SEVERITIES, Data

NO_REFS = "根拠の記載なし"
UNKNOWN_REFS = "判定結果に実在しない根拠"
OVER_LIMIT = "件数の上限超過"
UNDECIDED = "要確認"

_SHIPPING = r"(?:出荷|リリース)"
_NONE = r"(?:なし|無し|な(?:い|く)|無(?:い|く)|ありません|ございません|見当たら(?:ない|ず)|見当たりません|ゼロ|0\s*件)"
_FINE = (r"(?:よい|良い|よろしい|いい|構わない|かまわない|構いません|かまいません|大丈夫|OK|オーケー"
         rf"|(?:問題|支障|懸念|差し支え)(?:は|も|が)?{_NONE}|差支え(?:は|も|が)?{_NONE})")
_MET = r"(?:満た(?:す|した|しました|しており|している|しています)|達し(?:た|ました|ており|ている|ています))"

# 断定の後ろにこれらが続く文は、否定・条件・疑問とみなす
_NOT_CLAIM = re.compile(
    r"否|不可|不足|不十分|不明|未|誤|な[いかくけ]|ません|せず|できず|保留|には|まで|とは|条件|場合|基準|前提|見送"
    r"|かどうか|か(?:を|は|の|が|も|$|判断|判定|確|検討|決|調)|を確(?:かめる|かめて|認する|認して)|\?|れば|たら|なら|次第|てから|(?:後|うえ|上)で|ため(?:に|の)"
    r"|(?:状態|よう)に(?:する|なる|整え|戻)")
# 「保留事項なし」「条件を満たす」は断定を強める言い方なので、上の判定から外す
_STRENGTHEN = re.compile(
    rf"(?:問題|支障|懸念|差し支え|保留|未達|不合格|否認|不足|欠落|失敗|未確認|例外|漏れ)(?:事項|項目|点|件数)?(?:は|も|が|:)?{_NONE}"
    rf"|(?:条件|基準)(?:を|に)(?:すべて|全て)?{_MET}|(?:まで|に)(?:は|も)?{_MET}|(?:未達|不合格|保留)(?:事項|項目)?は?解消済")
_SHIP = re.compile(
    rf"{_SHIPPING}(?:は|を|が|も|に|して(?:も)?|しても)?(?:可(?!否|視|決|能性|能日|能量|能時期)|でき(?=る|ます)|{_FINE})"
    rf"|{_SHIPPING}(?:を|は|へ|に)?(?:承認|許可|実施|推奨)(?:する|します|できる|できます|すべき|して(?:も)?{_FINE})"
    rf"|{_SHIPPING}(?:を|は)?推奨(?=[。、,\s]|$)|{_SHIPPING}すべき"
    rf"|{_SHIPPING}(?:を|へ|に)?(?:進め|進ん|踏み切っ|移っ|移行し|行っ)[てで](?:も)?{_FINE}"
    rf"|{_SHIPPING}(?:を|へ|に)?(?:進められ(?:る|ます)|進めるべき|踏み切(?:れる|れます|るべき))"
    rf"|{_SHIPPING}(?:に|は|には|にあたり|について)(?:は|も)?(?:問題|支障|懸念|差し支え|差支え)(?:は|も|が)?{_NONE}"
    rf"|{_SHIPPING}(?:の)?(?:判定|判断|可否)(?:は|:)「?(?:合格|可(?!否)|OK)|(?:総合|最終)(?:判定|評価|判断)(?:は|:)合格"
    rf"|{_SHIPPING}(?:の)?(?:条件|基準|要件)(?:は|を|に|が)?(?:すべて|全て|全部)?(?:{_MET}|成立し(?:た|ている|ています))"
    rf"(?!項目|もの|のは|件数)"
    rf"|{_SHIPPING}(?:の)?準備(?:は|が)?(?:整っ(?:た|ている|ています)|完了)"
    rf"|(?:見送る|止める|保留(?:に)?(?:と)?する|保留の)(?:必要|理由)(?:は|も|が)?{_NONE}"
    rf"|{_SHIPPING}?保留(?:は|を)(?:不要|解除(?:できる|できます|して(?:も)?{_FINE}))",
    re.IGNORECASE)
_ACCEPT = re.compile(
    rf"受(?:け)?入(?:れ)?(?:は|を|が|も|て(?:も)?|しても|して)?(?:可(?!否|能性)|でき(?=る|ます)|{_FINE})"
    r"|受け入れられ(?:る|ます)(?=[。、]|$|と)",
    re.IGNORECASE)
_ALL = r"(?:全件|全て|すべて|全試験|全テスト|全項目|全数|全部|全\d+件|\d+件とも)"
_PASSED = r"(?:合格|パス|成功|通過|クリア|OK)(?!率|基準|条件|者)"
_ALL_PASS = re.compile(
    rf"{_ALL}(?:の|で|に|が|は|とも)?(?:必須)?(?:の)?(?:試験|テスト|項目)?(?:が|は|に|で|も|とも)?{_PASSED}"
    r"|必須試験(?:は|が|を)?(?:すべて|全て|全件)(?:充足|満た(?:した|している|しています))"
    r"|合格率(?:は|が|:)?100(?:\.0+)?(?:%|パーセント)",
    re.IGNORECASE)
_FRACTION = re.compile(
    rf"(\d+)(?:/|件中(?:の)?)(\d+)(?:件)?(?:の)?(?:必須)?(?:試験|テスト|項目)?(?:すべて|全て)?(?:が|は|に|で|とも)?{_PASSED}")
_PASSED_COUNT = re.compile(r"(?:合格|充足)(?:数)?(?:は|が|:)?\s*(\d+)/(\d+)")
_HOLD = re.compile(
    rf"{_SHIPPING}(?:は|を|が)?(?:保留|不可|見送|でき(?:ない|ません))"
    rf"(?!(?:事項|項目|点)?(?:は|も|が)?(?:{_NONE}|不要|解除|解消))"
    r"(?!.{0,8}(?:必要|理由|条件)(?:は|も)?(?:ない|ありません))")
_RATE = re.compile(r"充足率[^0-9%。]{0,10}(\d+(?:\.\d+)?)(?:%|パーセント)")
# 「充足率を100%にする」は目標であって、現在の値ではない
_GOAL = re.compile(
    r"^(?:に|へ|と)(?:する|なる|なれば|戻す|上げ|引き上げ|高め|し(?:て|た)(?:から|後|うえ|上))|^(?:でなければ|ではない|とは)")
_COUNT = re.compile(r"(Critical|High|Medium|Low)[^0-9。、]{0,6}(\d+)件", re.IGNORECASE)
# 「全件合格すれば出荷できる」の前半。「結果によれば」は条件ではない
_IF_BEFORE = re.compile(r"(?:(?<!と)(?<!から)すれば|できれば|なれば|であれば|満たせば|そろえば|したら|なら|次第)、?[^、。]{0,6}$")
_CHOICE = re.compile(r"(?:能)?(?:と|に)?する")
SHIP_OK = "出荷可の勧告"
ACCEPT_OK = "受入可の勧告"


def _denied(rest: str) -> bool:
    """断定の後ろが否定・条件・疑問か。句読点と括弧の先は別の文とみなして見ない。"""
    if re.match(r"[^()]{0,3}\([^()]*\)(?:とは|では)", rest):
        return True
    parts = re.split(r"([、。,;:!()\[\]「『/\n])", re.sub(r"[」』\"'”’]", "", rest))
    near = parts[0]
    # 「出荷可と判断するのは、誤り」のように主題で切れたときは、続きも見る
    if near.endswith("は") and len(parts) > 2 and parts[1] in "、,":
        near += parts[2]
    return bool(_NOT_CLAIM.search(_STRENGTHEN.sub("", near[:32])[:18]))


def _claims(pattern: re.Pattern[str], sentence: str, choice: bool = False) -> bool:
    for m in pattern.finditer(sentence):
        before, rest = sentence[:m.start()], sentence[m.end():]
        if _denied(rest) or _IF_BEFORE.search(before):
            continue
        # 選択肢の「出荷可とする」「出荷を承認する」は、行動の候補であって断定ではない
        ending = re.sub(r"[。\s]+$", "", rest)
        if choice and not re.search(r"ため|ので", before) and (
                _CHOICE.fullmatch(ending) or (not ending and m[0].endswith("する"))):
            continue
        return True
    return False


def _sentences(text: str) -> list[str]:
    """文に分ける。改行は文の切れ目とみなす場合と、語の途中とみなす場合の両方を調べる。"""
    text = re.sub(r"[*`~]", "", strip_controls(unicodedata.normalize("NFKC", strip_controls(text))))
    blank = r"(?<=[^\x00-\x7f])[^\S\n]+|[^\S\n]+(?=[^\x00-\x7f])|(?<=\d)\s+(?=[%/])|(?<=/)\s+(?=\d)"
    text = re.sub(blank, "", text)
    variants = [text, text.replace("\n", "")] if "\n" in text else [text]
    return [s for v in variants for s in re.split(r"(?<=[。!?\n])", v) if s.strip()]


def contradictions(text: str, analysis: Data, *, whole_counts: bool = False, choice: bool = False) -> list[str]:
    """判定処理の値と食い違う文を探す。言い回しで探すため、見逃しはありうる。choice は選択肢の文。"""
    recommendation = analysis["release"]["recommendation"]
    verdict = analysis["audit"]["verdict"]
    summary = analysis["audit"]["summary"]
    valid, needed, actual = summary["valid"], summary["needed"], summary["sufficiency"]
    complete = needed > 0 and valid == needed
    found: list[str] = []
    for sentence in _sentences(text):
        if recommendation != SHIP_OK and _claims(_SHIP, sentence, choice):
            found.append(f"勧告は「{recommendation}」だが、出荷できると読める")
        if recommendation == SHIP_OK and not choice and _HOLD.search(sentence):
            found.append(f"勧告は「{recommendation}」だが、出荷できないと読める")
        if verdict != ACCEPT_OK and _claims(_ACCEPT, sentence, choice):
            found.append(f"試験結果の判定は「{verdict}」だが、受け入れられると読める")
        if not complete and _claims(_ALL_PASS, sentence):
            found.append(f"必須試験の充足は{valid}/{needed}件だが、全件合格と読める")
        for m in (*_FRACTION.finditer(sentence), *_PASSED_COUNT.finditer(sentence)):
            total, passed = (int(m[1]), int(m[2])) if "件中" in m[0] else (int(m[2]), int(m[1]))
            about_required = total == needed or "必須" in sentence[:m.end()]
            if about_required and (passed, total) != (valid, needed) and not _denied(sentence[m.end():]):
                found.append(f"必須試験の充足は{valid}/{needed}件だが、{passed}/{total}件が合格と書いている")
        for m in _RATE.finditer(sentence):
            if _GOAL.search(sentence[m.end():]):
                continue
            if actual is None or abs(float(m[1]) - float(actual)) > 0.05:
                shown = "不明" if actual is None else f"{actual}%"
                found.append(f"充足率は{shown}だが、{m[1]}%と書いている")
        if whole_counts:
            for m in _COUNT.finditer(sentence):
                name = m[1].capitalize()
                if int(m[2]) != analysis["counts"][name]:
                    found.append(f"{name}の所見は{analysis['counts'][name]}件だが、{m[2]}件と書いている")
    return list(dict.fromkeys(found))


def caution(notes: Sequence[str]) -> str:
    """警告欄を持たない画面でも食い違いが分かるように、文の前に付ける印。"""
    return f"【警告: {'、'.join(notes)}】" if notes else ""


def role_names(catalog: Data) -> tuple[str, ...]:
    names = [r["name"] for r in catalog["roles"]] + [g["decider"] for g in catalog["gates"]]
    return tuple(dict.fromkeys(names))


@dataclass(frozen=True)
class Verified:
    """照合を通った項目と、除外・警告の記録。"""

    items: tuple[dict[str, Any], ...] = ()
    exclusions: tuple[Exclusion, ...] = ()
    warnings: tuple[str, ...] = ()


class Verifier:
    def __init__(self, analysis: Data, catalog: Data, index: dict[str, Data], secrets: tuple[str, ...] = ()) -> None:
        self._analysis = analysis
        self._index = index
        self._secrets = secrets
        self._roles = role_names(catalog)

    def _refused(self, refs: Sequence[str]) -> str:
        """根拠が使えない理由。1件でも実在しなければ、その項目ごと除く。"""
        if not refs:
            return NO_REFS
        return UNKNOWN_REFS if any(redact(r, self._secrets) not in self._index for r in refs) else ""

    def _title(self, title: str) -> str:
        return plain(title, self._secrets)

    def _sources(self, refs: Iterable[str]) -> list[Data]:
        return [self._index[r] for r in dict.fromkeys(redact(r, self._secrets) for r in refs)]

    def _role(self, name: str) -> str | None:
        return next((r for r in self._roles if r == name.strip()), None)

    def _check(self, texts: Iterable[str], *, choices: Iterable[str] = (), whole_counts: bool = False) -> list[str]:
        """食い違いの説明を返す。項目をまたいで文がつながらないよう、1つずつ調べる。"""
        found = [c for t in texts for c in contradictions(t, self._analysis, whole_counts=whole_counts)]
        found += [c for t in choices for c in contradictions(t, self._analysis, choice=True)]
        return list(dict.fromkeys(found))

    def _plain(self, row: dict[str, Any]) -> dict[str, Any]:
        def clean(value: Any) -> Any:
            return [clean(v) for v in value] if isinstance(value, list) else plain(str(value), self._secrets)

        return {k: clean(v) for k, v in row.items()}

    def findings(self, agent: str, rows: Sequence[ExpertFinding]) -> Verified:
        items: list[dict[str, Any]] = []
        exclusions = [Exclusion(agent, OVER_LIMIT, self._title(r.title)) for r in rows[MAX_FINDINGS:]]
        warnings: list[str] = []
        for n, row in enumerate(rows[:MAX_FINDINGS], 1):
            refused = self._refused(row.refs)
            if refused:
                exclusions.append(Exclusion(agent, refused, self._title(row.title)))
                continue
            sources = self._sources(row.refs)
            label = f"{agent}の所見{n}"
            severity = min((s["severity"] for s in sources), key=SEVERITIES.index)
            if severity != row.severity:
                warnings.append(f"{label}: AIの重大度 {row.severity} を、根拠の所見に合わせて {severity} に直した")
            owner = self._role(row.owner)
            if owner is None:
                owner = str(sources[0]["owner"])
                warnings.append(f"{label}: 担当が役割名の一覧にないため、根拠の所見の担当に直した")
            targets = [str(s["target"]) for s in sources]
            target = row.target if row.target in targets else targets[0]
            text = self._plain(row.model_dump())
            notes = self._check((row.title, row.interpretation, row.cause, row.action, row.question))
            warnings.extend(f"{label}: {c}" for c in notes)
            basis = "、".join(f"{s['title']}（{s['target']}: {s['evidence']}）" for s in sources)
            evidence = (f"{caution(notes)}判定処理の根拠: {one_line(basis)}／AIの解釈: {text['interpretation']}"
                        f"／AIが考えた原因（仮説）: {text['cause']}")
            items.append({
                "severity": severity, "title": text["title"], "target": target, "evidence": evidence,
                "action": text["action"], "owner": owner, "question": text["question"],
                "refs": [s["key"] for s in sources], "agent": agent, "interpretation": text["interpretation"],
                "cause": text["cause"], "warnings": notes,
            })
        return Verified(tuple(items), tuple(exclusions), tuple(warnings))

    def brief(self, agent: str, brief: Brief) -> tuple[dict[str, Any], Verified]:
        exclusions = [Exclusion(agent, OVER_LIMIT, self._title(r.title)) for r in brief.decisions[MAX_DECISIONS:]]
        headline_notes = self._check((brief.headline,), whole_counts=True)
        warnings = [f"要約: {c}" for c in headline_notes]
        unknowns: list[str] = []
        for unknown in brief.unknowns[:MAX_UNKNOWNS]:
            notes = self._check((unknown,))
            warnings.extend(f"確認できていない事項: {c}" for c in notes)
            unknowns.append(caution(notes) + plain(unknown, self._secrets))
        decisions: list[dict[str, Any]] = []
        for n, row in enumerate(brief.decisions[:MAX_DECISIONS], 1):
            refused = self._refused(row.refs)
            if refused:
                exclusions.append(Exclusion(agent, refused, self._title(row.title)))
                continue
            label = f"決裁事項{n}"
            decider = self._role(row.decider)
            if decider is None:
                decider = UNDECIDED
                warnings.append(f"{label}: 決裁者が役割名の一覧にないため「{UNDECIDED}」とした")
            notes = self._check((row.title, row.recommend, row.ifUndecided), choices=row.options)
            warnings.extend(f"{label}: {c}" for c in notes)
            decisions.append({
                **self._plain(row.model_dump()), "decider": decider,
                "refs": [s["key"] for s in self._sources(row.refs)],
                "warnings": notes,
            })
        headline = plain(brief.headline, self._secrets)
        if headline_notes:
            # 所見データだけを取り込む画面でも、食い違いが分かるようにする
            headline = f"【判定処理の勧告は「{self._analysis['release']['recommendation']}」。次の文は判定と食い違う】{headline}"
        result = {"headline": headline, "decisions": decisions, "unknowns": unknowns}
        return result, Verified((), tuple(exclusions), tuple(warnings))

    def answer(self, answer: Answer) -> tuple[str, tuple[str, ...], tuple[str, ...], tuple[str, ...]]:
        """本文・実在する根拠・分からないこと・警告を返す。根拠が照合できなければ本文を空にする。"""
        refused = self._refused(answer.refs)
        if refused:
            return "", (), (), (f"回答を表示しない: {refused}",)
        refs = tuple(str(s["key"]) for s in self._sources(answer.refs))
        warnings = tuple(f"回答: {c}" for c in self._check((answer.answer, *answer.unknowns)))
        unknowns = tuple(plain(u, self._secrets) for u in answer.unknowns)
        return plain(answer.answer, self._secrets), refs, unknowns, warnings
