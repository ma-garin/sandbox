"""AIの出力の型。"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

MAX_FINDINGS = 6
MAX_DECISIONS = 5
MAX_UNKNOWNS = 10


class AiFinding(BaseModel):
    """専門エージェントの所見。"""

    title: str = Field(description="問題を一文で書く")
    target: str = Field(description="対象の番号か名称")
    severity: Literal["Critical", "High", "Medium", "Low"] = Field(description="根拠にした所見の重大度をそのまま書く")
    interpretation: str = Field(description="複数の所見を合わせて読み取れる意味")
    cause: str = Field(description="原因の仮説。断定しない")
    action: str = Field(description="次に行う作業")
    owner: str = Field(description="担当の役割名。役割の一覧から選ぶ")
    question: str = Field(description="関係者に確認する質問")
    refs: list[str] = Field(description="根拠にした所見の key。1件以上")


class SpecialistReport(BaseModel):
    """専門エージェントの出力。"""

    findings: list[AiFinding] = Field(description=f"所見。最大{MAX_FINDINGS}件。根拠がなければ空")


class Decision(BaseModel):
    """決裁者に求める判断。"""

    title: str = Field(description="決めてほしいこと")
    decider: str = Field(description="決裁者。役割の一覧から選ぶ")
    options: list[str] = Field(description="選択肢")
    recommend: str = Field(description="推奨する選択肢と理由")
    ifUndecided: str = Field(description="決めない場合に起きること")  # noqa: N815
    refs: list[str] = Field(description="根拠にした所見の key。1件以上")


class Brief(BaseModel):
    """統括PMOエージェントの出力。"""

    headline: str = Field(description="決裁者向けの要約。3文以内")
    decisions: list[Decision] = Field(description=f"決裁事項。最大{MAX_DECISIONS}件")
    unknowns: list[str] = Field(description="確認できていないこと")


class Answer(BaseModel):
    """質問への回答。"""

    answer: str = Field(description="質問への答え")
    refs: list[str] = Field(description="根拠にした所見の key")
    unknowns: list[str] = Field(description="案件データからは分からないこと")


OUTPUT_KEYS = frozenset(
    name for model in (AiFinding, SpecialistReport, Decision, Brief, Answer) for name in model.model_fields
) | {"feature", "ruleId", "evidence", "section", "source", "notice", "data", "error", "judgement", "specialists", "failed"}
"""AIとの受渡しと所見データの項目名。伏せる語の対象にしない。"""
