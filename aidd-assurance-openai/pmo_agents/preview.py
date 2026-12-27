"""送信する内容の事前確認。通信はしない。"""

from __future__ import annotations

from .redact import redact
from .runner import Case
from .team import (
    ASK_NOTE,
    EXPERT_INPUT,
    EXPERTS,
    LEAD_NAME,
    LEAD_NOTE,
    ask_instructions,
    expert_instructions,
    lead_instructions,
)
from .tools import contents, pack
from .views import SEVERITIES, Area, build_view, list_findings


def _agent(case: Case, name: str, area: Area, instructions: str, text: str) -> list[str]:
    view = build_view(case.project, case.analysis, area, case.secrets)
    tools = contents(view)
    if list_findings(view)["omitted"]:
        # 件数が多いと、エージェントは重大度を分けて読む。その場合に送る分も示す
        tools |= {f"read_findings（{s}）": pack(list_findings(view, s)) for s in SEVERITIES}
    lines = [f"=== {name} ===", "--- 指示文", redact(instructions, case.secrets).rstrip(), "--- 入力", text]
    for tool, body in tools.items():
        lines += [f"--- 道具 {tool} の返却内容（エージェントが呼んだときに送る）", redact(body, case.secrets)]
    return [*lines, ""]


def render(case: Case, question: str | None = None) -> str:
    roles = case.roles()
    s = case.settings
    lines = [
        "送信内容の確認（送信していない）",
        f"接続先: {redact(s.base_url, case.secrets)}",
        f"モデル: {redact(s.model, case.secrets)}",
        "保存: しない（store=false）、トレース送信: しない",
        f"上限: 1担当{s.max_turns}応答、合計{s.max_calls}回、{s.max_tokens}トークン、{s.timeout_seconds:g}秒",
        "",
    ]
    if question is None:
        lead = _agent(case, LEAD_NAME, "lead", lead_instructions(roles), LEAD_NOTE)
    else:
        text = f"{redact(question, case.secrets)}\n{ASK_NOTE}"
        lead = _agent(case, LEAD_NAME, "lead", ask_instructions(roles), text)
    experts = [
        line for e in EXPERTS
        for line in _agent(case, e.name, e.area, expert_instructions(e, roles),
                           EXPERT_INPUT if question is None else "（統括が作る質問文）")
    ]
    parts = [*experts, *lead] if question is None else [*lead, *experts]
    return "\n".join([*lines, *parts])
