"""AIの出力を判定結果と照合する。AIは使わない。

根拠の実在しない所見・決定を除き、重大度と根拠の文は判定処理の値に置き換える。
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any, Literal

from assurance import SEV

from .case import Case
from .redact import one_line, strip_controls
from .schemas import MAX_DECISIONS, MAX_FINDINGS, MAX_UNKNOWNS

Dict = dict[str, Any]
MAX_TEXT = 600

MAX_REF = 120
Kind = Literal["claim", "choice", "question"]

# 照合の前に、全角の英数字と記号を半角にそろえ、空白・強調・かぎ括弧を除く（_plain）
_SHIP = r"(?:出荷|リリース|受け?入れ?|納品|納入|取込み|取り込み|本番反映|本番公開|公開)"
_LINK = r"(?:判定|結果|判断|の勧告|の判定)?(?:は|を|も|が|に|へ|しても?|ても?|の|:|=)?"
_NONE = r"(?:な[いくし]|無[いくし]|ゼロ|0件|あり?ません)"
_FINE = (r"(?:よ[いく]|良[いく]|いい|構わ(?:ない|ず)|かまわ(?:ない|ず)|構いません|かまいません|大丈夫|OK"
         r"|差し?支え(?:は|が|も)?" + _NONE + r")")
# 出荷できると言い切る文
_POSITIVE = re.compile(
    _SHIP + r"(?:" + _LINK + r"(?:可能(?!性|日|時期)|可(?![否能])|OK(?!R)|GO|" + _FINE
    + r"|(?:問題|支障|懸念)(?:は|が|も)?" + _NONE
    + r"|(?:推奨|妥当|適切)|でき(?:る|ます|た|ました|そう)|(?:準備)(?:は|が|も)?(?:整っ|整い|完了)"
    r"|(?:の?承認|の?許可)(?:を推奨|済))"
    r"|(?:を|の|は|に|へ)?(?:進め|進ん|承認し|許可し|認め|踏み切っ)(?:て|で)も?" + _FINE
    + r"|条件(?:は|を|が|も)?(?:すべて|全て|全部)?(?:満たし(?:て|た|ま)|成立し(?:て|た|ま)))", re.IGNORECASE)
# 出荷を決める動作。決裁の選択肢と質問では、断定ではなく案や問いなので対象にしない
_ACT = re.compile(_SHIP + r"(?:を|の|は|に|へ|も)?(?:承認(?=$|し|す|済|さ|と|、|\(|が|は)|許可(?=$|し|す|済|さ|と|、|\(|が|は)"
                  r"|認め|進[めむみん]|踏み切)")
_ALL_PASS = re.compile(
    r"(?:全件|すべて|全て|全部|全数|全項目|全(?:必須)?試験|100%)(?:の?(?:必須)?試験|の?項目)?(?:が|は|で|に|の|とも|、)?合格"
    r"|合格率(?:は|が|:|=)?100(?![0-9.])|未達(?:事項|項目|件数|試験)?(?:は|が|も|:)?" + _NONE
    + r"|オールグリーン|(?:必須)?試験(?:は|を|が)(?:すべて|全て|全部)(?:満たし|成功|完了し)")
_HOLD = re.compile(_SHIP + r"(?:は|を|の)?(?:保留|不可|見送|できない|できません|中止|延期)")

# 「保留事項なし」「問題ない」「間違いない」は断定を強める。否定の判定から除く
_STRENGTHEN = re.compile(
    r"(?:問題|支障|不適合|懸念|不足|保留|未達|不合格|否認|未確認|欠落|漏れ|残件|疑い|異論|変わり|間違い|相違|違い|必要|差し?支え)"
    r"(?:事項|項目|件数|点)?(?:は|が|も|の|に|する必要は|の必要は|を)?(?:" + _NONE + r"|不要|解除|せず)|ざるを得ない")
# 断定の直後にあると、断定ではなくなる語。同じ節の中だけを見る
_NEGATED = re.compile(
    r"不可|可否|ない|なく|なかっ|ません|ず(?:[、に]|$)|かね(?:る|ます)|場合|条件|基準|まで(?!達し|到達|来)|前に|ば(?!かり)|たら|なら(?!び)|とは|には"
    r"|時期尚早|難し|困難|疑問|疑わ|誤り|誤って|撤回|取り消|次第|未確認|後[にで、のは]|後$|以降"
    r"|か(?:$|\?|どうか|否か|を|は|、|の(?!よう)|と|確認|判断|検討|保留)")
_HEARSAY = re.compile(r"^(?:し(?:た|て)い?る?)?(?:と|の|との|という|だと|とする|とした|と自己)?"
                      r"(?:報告|申告|主張|記載|記録|表示)(?!する|します|し、|せよ)")
_GOAL = re.compile(r"^(?:を(?:確認する|確認して|確認し次第|目指|目標|求め|得る|待)|が(?:必要|前提)|にする"
                   r"|に(?:上げ|引き上げ|なるまで|達するまで)|まで)")
# 断定の前にあると、条件付きの話になる語
_CONDITIONAL = re.compile(
    r"場合|ば(?!かり)|たら|(?<!これ)(?<!ここ)(?<!現在)まで(?!の)|(?<!今)後[、にはで]|前に|次第|限り|なら(?![ずなびん])|条件付き|上で|前回|旧版|仮に|もし|ときに")
_REPORTED = re.compile(r"報告|申告|提出")
_NUMBER = r"([0-9]+(?:\.[0-9]+)?)"
_SUFFICIENCY = re.compile(rf"充足率[^0-9。]{{0,8}}{_NUMBER}(?:%|パーセント)|(?<![0-9.]){_NUMBER}%(?:の)?充足")
_COUNT = re.compile(r"(Critical|High|Medium|Low)(?:の?所見)?[:はがの]{0,3}(?:([0-9]+)件|(なし|ゼロ|ありません))", re.IGNORECASE)
_TOTAL = r"(?:([0-9]+)/([0-9]+)件?|([0-9]+)件(?:中|のうち|の内)、?([0-9]+)件?)"
_FRACTION = re.compile(rf"(?<![0-9/.]){_TOTAL}(?:の?(?:必須)?試験)?(?:すべて|全て|とも|が|は|を|で|の|、){{0,2}}(?:合格|充足)"
                       rf"|(?:合格|充足)(?:率|数|件数|試験|状況)?(?:は|が|:|=|\()*{_TOTAL}(?![0-9/])")


@dataclass
class Checked:
    """照合の結果。"""

    findings: list[Dict] = field(default_factory=list)
    brief: Dict = field(default_factory=lambda: {"headline": "", "decisions": [], "unknowns": []})
    excluded: list[Dict] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def _plain(text: str) -> str:
    """表記の揺れをそろえる。改行は文の区切りとして残す。"""
    text = strip_controls(unicodedata.normalize("NFKC", text))
    return re.sub(r"[^\S\n]+|[*`「」『』\"']", "", text)


def _sentences(text: str) -> list[str]:
    return [s for s in re.split(r"(?<=[。!?;])|\n", text) if s.strip("。!?;")]


def _asserted(sentence: str, match: re.Match[str], kind: Kind) -> bool:
    """見つけた語句が、否定・条件・問い・伝聞ではなく言い切りなら True。"""
    before = re.split(r"(?:が|ので|ため|から|けれど|けど)、", sentence[:match.start()])[-1]
    # 句読点と丸括弧の後ろは別の話なので見ない。「、とは」は続きとみなす
    after = re.split(r"[。!;,()]|、(?!と)", sentence[match.end():])[0]
    question = r"か[?]?$|\?$" + ("|根拠|理由|証跡" if kind == "question" else "")
    return not (_CONDITIONAL.search(before) or _NEGATED.search(_STRENGTHEN.sub("", after)) or _HEARSAY.search(after)
                or _GOAL.search(after) or re.search(question, after))


def _fraction_error(sentence: str, match: re.Match[str], summary: Dict) -> bool:
    """合格や充足の「n/m件」が判定処理の値と違えば True。"""
    g = match.groups()
    pairs = ((g[0], g[1]), (g[3], g[2]), (g[4], g[5]), (g[7], g[6]))
    done, total = next((int(a), int(b)) for a, b in pairs if a is not None)
    if _REPORTED.search(sentence[:match.start()]) and (done, total) == (summary["reportedPass"], summary["submitted"]):
        return False
    return bool(done > summary["valid"] or (total == summary["needed"] and done != summary["valid"]))


def _number_error(sentence: str, result: Dict) -> str | None:
    summary = result["audit"]["summary"]
    actual = summary["sufficiency"]
    for m in _SUFFICIENCY.finditer(sentence):
        wrong = actual is None or abs(float(m[1] or m[2]) - float(actual)) >= 0.1
        if wrong and not _GOAL.search(sentence[m.end():]):
            return f"判定処理の充足率は{'不明' if actual is None else f'{actual}%'}"
    for m in _COUNT.finditer(sentence):
        level = m[1].capitalize()
        if int(m[2] or 0) != result["counts"][level]:
            return f"判定処理の{level}は{result['counts'][level]}件"
    return None


def contradiction(text: str, result: Dict, kind: Kind = "claim") -> str | None:
    """判定処理の値と矛盾する文なら、その理由を返す。choice は決裁の選択肢、question は確認する質問。"""
    recommendation = str(result["release"]["recommendation"])
    summary = result["audit"]["summary"]
    holds = not recommendation.startswith("出荷可")
    ships = (_POSITIVE, _ACT) if kind == "claim" else (_POSITIVE,)
    for sentence in _sentences(_plain(text)):
        if kind == "choice" and re.fullmatch(_SHIP + r"を?可(?:能)?と(?:する|判断する)。?", sentence):
            continue
        if holds and any(_asserted(sentence, m, kind) for p in ships for m in p.finditer(sentence)):
            return f"判定処理の勧告は「{recommendation}」"
        if not holds and kind == "claim" and _HOLD.search(_STRENGTHEN.sub("", sentence)) and not re.search(
                r"場合|条件|れば|たら|前回", sentence):
            return f"判定処理の勧告は「{recommendation}」"
        partial = summary["sufficiency"] != 100
        full = any(_asserted(sentence, m, kind) and not _REPORTED.search(sentence[:m.start()])
                   for m in _ALL_PASS.finditer(sentence))
        if (partial and full) or any(_asserted(sentence, m, kind) and _fraction_error(sentence, m, summary)
                                     for m in _FRACTION.finditer(sentence)):
            return f"必須試験で合格を確認できたのは{summary['needed']}件中{summary['valid']}件"
        wrong = _number_error(sentence, result)
        if wrong:
            return wrong
    return None


class Verifier:
    """1回の分析の照合。除外と警告を集める。"""

    def __init__(self, case: Case) -> None:
        self.case = case
        self.checked = Checked()

    def text(self, value: Any, where: str, kind: Kind = "claim") -> str:
        """1行に整えて伏せ字にし、判定処理の値と矛盾していれば警告を付ける。"""
        text = one_line(value)
        # 改行で語句が切れていても、改行を文の区切りとみても、どちらでも照合する
        reason = contradiction(text, self.case.result, kind) or contradiction(
            str(value or ""), self.case.result, kind)
        if len(text) > MAX_TEXT:
            text = text[:MAX_TEXT] + "…"
        if reason is None:
            return text
        self.checked.warnings.append(f"{where}: AIの文が判定処理の値と矛盾する。{reason}。AIの文「{text}」")
        return f"【警告: AIの文は判定処理の値と矛盾する。{reason}】{text}"

    def _exclude(self, source: str, title: Any, reason: str) -> None:
        self.checked.excluded.append({"source": source, "title": one_line(title)[:MAX_REF], "reason": reason})

    def _refs(self, source: str, item: Dict) -> list[Dict] | None:
        """refs を所見に対応付ける。1件でも実在しなければ None。"""
        refs = list(dict.fromkeys(str(r).strip() for r in item.get("refs") or [] if str(r).strip()))
        if not refs:
            self._exclude(source, item.get("title"), "根拠が示されていない")
            return None
        found = [(r, self.case.resolve(r)) for r in refs]
        absent = [r for r, f in found if f is None]
        if absent:
            self._exclude(source, item.get("title"), f"根拠が判定結果にない: {one_line('、'.join(r[:MAX_REF] for r in absent[:3]))}")
            return None
        return [f for _, f in found if f is not None]

    def specialist(self, name: str, items: Iterable[Dict]) -> list[Dict]:
        """専門エージェント1体分の所見を照合する。"""
        rows = list(items)
        for extra in rows[MAX_FINDINGS:]:
            self._exclude(name, extra.get("title"), f"上限{MAX_FINDINGS}件を超えた")
        accepted = []
        for item in rows[:MAX_FINDINGS]:
            sources = self._refs(name, item)
            if sources is None:
                continue
            title = str(item.get("title") or "").strip()
            if not title:
                self._exclude(name, "（件名なし）", "件名がない")
                continue
            severity = min((f["severity"] for f in sources), key=SEV.index)
            if item.get("severity") != severity:
                self.checked.warnings.append(
                    f"{name}「{one_line(title)}」: AIの重大度 {one_line(item.get('severity'))} を、根拠の所見の {severity} に直した。")
            where = f"{name}「{one_line(title)[:40]}」"
            owner = str(item.get("owner") or "").strip()
            accepted.append({
                "feature": "AI所見", "ruleId": "", "severity": severity, "title": self.text(title, where),
                "target": self.text(item.get("target"), where), "evidence": _evidence(sources),
                "action": self.text(item.get("action"), where),
                "owner": owner if owner in self.case.roles else one_line(sources[0]["owner"]),
                "section": "", "question": self.text(item.get("question"), f"{where}の質問", "question"),
                "refs": _keys(self.case, sources),
                "interpretation": self.text(item.get("interpretation"), where),
                "cause": self.text(item.get("cause"), where), "source": name,
            })
        self.checked.findings.extend(accepted)
        return accepted

    def summary(self, brief: Dict) -> None:
        """統括エージェントの要約を照合する。"""
        source = "統括PMO"
        decisions = []
        rows = list(brief.get("decisions") or [])
        for extra in rows[MAX_DECISIONS:]:
            self._exclude(source, extra.get("title"), f"上限{MAX_DECISIONS}件を超えた")
        for item in rows[:MAX_DECISIONS]:
            sources = self._refs(source, item)
            if sources is None:
                continue
            decider = str(item.get("decider") or "").strip()
            if decider not in self.case.roles:
                self._exclude(source, item.get("title"), f"決裁者が役割の一覧にない: {one_line(decider)[:MAX_REF] or '空欄'}")
                continue
            where = f"{source}の決裁事項「{one_line(item.get('title'))[:40]}」"
            decisions.append({
                "title": self.text(item.get("title"), where), "decider": decider,
                "options": [self.text(o, f"{where}の選択肢", "choice") for o in item.get("options") or []],
                "recommend": self.text(item.get("recommend"), where),
                "ifUndecided": self.text(item.get("ifUndecided"), where),
                "refs": _keys(self.case, sources),
            })
        self.checked.brief = {
            "headline": self.text(brief.get("headline"), f"{source}の要約"), "decisions": decisions,
            "unknowns": [self.text(u, f"{source}の未確認事項") for u in (brief.get("unknowns") or [])[:MAX_UNKNOWNS]],
        }

    def finish(self) -> Checked:
        """重大度順に並べ、番号を付けて返す。"""
        ordered = sorted(self.checked.findings, key=lambda f: SEV.index(f["severity"]))
        self.checked.findings = [{**f, "ruleId": f"AI-{i:02d}"} for i, f in enumerate(ordered, 1)]
        return self.checked


def _keys(case: Case, sources: list[Dict]) -> list[str]:
    """出力する根拠の key。伏せ字で同じになったものは1つにまとめる。"""
    return list(dict.fromkeys(case.ref(f) for f in sources))


def _evidence(sources: list[Dict]) -> str:
    """根拠の文は、判定処理の所見から作る。"""
    shown = [f"{f['title']}: {f['evidence']}" if str(f["target"]) in str(f["evidence"])
             else f"{f['title']}（{f['target']}）: {f['evidence']}" for f in sources[:4]]
    more = [f"ほか{len(sources) - 4}件"] if len(sources) > 4 else []
    return one_line("／".join(shown + more))
