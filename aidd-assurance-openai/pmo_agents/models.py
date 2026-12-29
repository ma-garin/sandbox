"""エージェントの出力の型と、実行結果の入れ物。"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

MAX_FINDINGS = 6
MAX_DECISIONS = 5
MAX_UNKNOWNS = 10


class _Output(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ExpertFinding(_Output):
    title: str = Field(description="所見の件名。40字以内")
    target: str = Field(description="対象の番号。根拠にした所見の target をそのまま書く")
    severity: Literal["Critical", "High", "Medium", "Low"] = Field(description="根拠にした所見のうち最も高い重大度")
    interpretation: str = Field(description="複数の所見を合わせて読んだときに言えること")
    cause: str = Field(description="原因の仮説。確かめていないことは仮説と書く")
    action: str = Field(description="次に行う対策")
    owner: str = Field(description="対策の担当。役割名の一覧から選ぶ")
    question: str = Field(description="人に確かめる質問。なければ空文字")
    refs: list[str] = Field(description="根拠にした所見の key。道具で読んだものをそのまま書く")


class ExpertReport(_Output):
    findings: list[ExpertFinding] = Field(description=f"最大{MAX_FINDINGS}件。根拠がなければ空")


class Decision(_Output):
    title: str = Field(description="決めること。疑問形で書く")
    decider: str = Field(description="決裁者。役割名の一覧から選ぶ")
    options: list[str] = Field(description="選択肢。2件か3件")
    recommend: str = Field(description="推奨する選択肢と理由")
    ifUndecided: str = Field(description="決めない場合に起きること")
    refs: list[str] = Field(description="根拠にした所見の key")


class Brief(_Output):
    headline: str = Field(description="決裁者が最初に読む要約。120字以内")
    decisions: list[Decision] = Field(description=f"最大{MAX_DECISIONS}件。急ぐ順")
    unknowns: list[str] = Field(description="確認できていない事項")


class Answer(_Output):
    answer: str = Field(description="質問への答え。300字以内")
    refs: list[str] = Field(description="根拠にした所見の key")
    unknowns: list[str] = Field(description="データからは分からないこと")


Status = Literal["完了", "一部失敗", "失敗", "上限到達", "キー未設定"]


@dataclass(frozen=True)
class Exclusion:
    """根拠を照合できずに除いた所見か決裁事項。title はAIが書いた件名。"""

    source: str
    reason: str
    title: str = ""


@dataclass(frozen=True)
class AgentResult:
    """1担当の実行結果。failure が空なら成功。"""

    name: str
    failure: str = ""


@dataclass(frozen=True)
class AiResult:
    status: Status
    reason: str = ""
    agents: tuple[AgentResult, ...] = ()
    findings: tuple[dict[str, Any], ...] = ()
    brief: dict[str, Any] | None = None
    exclusions: tuple[Exclusion, ...] = ()
    warnings: tuple[str, ...] = ()
    calls: int = 0
    tokens: int = 0
    usage: dict[str, Any] | None = None
    """費用とトークンの内訳。"""
    models: tuple[str, ...] = ()
    """実際に応答したモデル。"""
    prompt_hash: str = ""
    unread: tuple[str, ...] = ()
    """AIに渡せなかったか、AIが読んだ記録のない要求の番号。"""
    reused: tuple[str, ...] = ()
    """前回の途中経過を使った担当。"""

    @property
    def used(self) -> bool:
        """AIの結果を報告書に載せるか。"""
        return self.status in ("完了", "一部失敗")


@dataclass(frozen=True)
class AskResult:
    status: Status
    reason: str = ""
    answer: str = ""
    refs: tuple[str, ...] = ()
    unknowns: tuple[str, ...] = ()
    warnings: tuple[str, ...] = field(default=())
    failures: tuple[str, ...] = ()
    calls: int = 0
    usage: dict[str, Any] | None = None
    unread: tuple[str, ...] = ()
