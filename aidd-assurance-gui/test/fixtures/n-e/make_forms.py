"""日本の開発現場の様式の特徴を持つ、試し用の Excel・Word と正解を作る。内容はすべて架空。

使い方: python test/fixtures/n-e/make_forms.py
"""

import datetime as dt
import json
from pathlib import Path

from docx import Document
from openpyxl import Workbook
from openpyxl.styles import Border, Side

OUT = Path(__file__).parent / "forms"
BOX = Border(*[Side(style="thin")] * 4)
ANSWERS: dict = {}


def book(name, *sheets, answers):
    """sheets は (シート名, 行の並び, 仕上げの関数) の並び。"""
    wb = Workbook()
    wb.remove(wb.active)
    for title, rows, finish in sheets:
        ws = wb.create_sheet(title)
        for r in rows:
            ws.append(r)
        if finish:
            finish(ws)
    wb.save(OUT / name)
    ANSWERS[name] = {"tables": answers}


def merge(*refs):
    def run(ws):
        for ref in refs:
            ws.merge_cells(ref)

    return run


NONE = {"target": ""}


def f01():
    """表紙シート、改訂履歴、結合した2段の見出し、改行入りの見出し、実施日が本物の日付。"""
    cover = [["結合試験 成績書"], [], ["案件名", "架空の図書館システム"], ["作成日", "令和8年12月1日"], ["承認者", "架空 太郎"]]
    history = [["版", "改訂日", "改訂内容", "改訂者"], ["1.0", "2026/12/01", "初版", "見本 花子"]]
    rows = [
        ["結合試験 成績書"],
        [],
        ["項番", "試験項目", None, "実施結果", None, None],
        [None, "大項目", "確認\n内容", "合否", "実施日", "実施者"],
        ["IT-001", "貸出", "上限まで借りられる", "○", dt.date(2026, 12, 3), "見本"],
        ["IT-002", None, "上限を超えると\n断られる", "×", dt.date(2026, 12, 3), "見本"],
        ["IT-003", "返却", "延滞日数を示す", "△", dt.date(2026, 12, 4), "架空"],
        ["IT-004", None, "通知を送る", "－", None, None],
    ]

    def fin(ws):
        merge("A1:F1", "A3:A4", "B3:C3", "D3:F3", "B5:B6", "B7:B8")(ws)
        for r in ws["E5:E7"]:
            r[0].number_format = "m/d"

    book(
        "01_結合試験成績書.xlsx",
        ("表紙", cover, merge("A1:F1")),
        ("改訂履歴", history, None),
        ("試験成績", rows, fin),
        answers=[
            NONE,
            NONE,
            {
                "target": "testResults",
                "columns": {"testId": "項番", "status": "実施結果 合否", "at": "実施結果 実施日"},
                "count": 4,
                "invalid": 0,
                "items": [
                    {"testId": "IT-001", "status": "pass", "at": "2026-12-03"},
                    {"testId": "IT-002", "status": "fail"},
                    {"status": "unknown"},
                    {"status": "notrun"},
                ],
            },
        ],
    )


def f02():
    """途中の小計行、区切りの見出し行、全角の番号と数字。"""
    rows = [
        ["試験番号", "試験内容", "期待結果", "結果", "実施日"],
        ["【貸出】", None, None, None, None],
        ["ＳＴ－００１", "貸出の登録", "登録される", "合格", "２０２６／１２／０５"],
        ["ＳＴ－００２", "貸出の取消", "取り消される", "不合格", "2026年12月5日(土)"],
        ["小計", "2件", None, "1件", None],
        ["【返却】", None, None, None, None],
        ["ＳＴ－００３", "返却の登録", "登録される", "合格", "R8.12.6"],
        ["小計", "1件", None, "1件", None],
        ["合計", "3件", None, "2件", None],
    ]
    book(
        "02_総合試験_小計あり.xlsx",
        ("総合試験", rows, merge("A2:E2", "A6:E6")),
        answers=[
            {
                "target": "testResults",
                "columns": {"testId": "試験番号", "status": "結果", "at": "実施日"},
                "count": 3,
                "invalid": 0,
                "items": [{"testId": "ST-001", "at": "2026-12-05"}, {"status": "fail", "at": "2026-12-05"}, {"at": "2026-12-06"}],
            }
        ],
    )


def f03():
    """1シートに縦に並ぶ2つの表（課題と不具合）。間に空行と表題。"""
    rows = [
        ["■課題一覧"],
        ["課題番号", "課題", "担当者", "期限", "状況"],
        ["K-01", "検証環境が足りない", "見本", "令和9年1月15日", "対応中"],
        ["K-02", "承認者が決まらない", "架空", "R9.1.20", "完了"],
        [],
        ["■不具合一覧"],
        ["管理番号", "不具合内容", "重大度", "状態"],
        ["B-01", "二重に貸し出せる", "重大", "対応中"],
        ["B-02", "文字が欠ける", "軽微", "完了"],
        ["B-03", "延滞の計算が違う", "高", "未対応"],
    ]
    book(
        "03_課題と不具合_1シート.xlsx",
        ("管理表", rows, merge("A1:E1", "A6:D6")),
        answers=[
            {
                "target": "issues",
                "columns": {"id": "課題番号", "title": "課題", "owner": "担当者", "due": "期限", "status": "状況"},
                "count": 2,
                "invalid": 0,
                "items": [{"due": "2027-01-15", "status": "open"}, {"due": "2027-01-20", "status": "closed"}],
            },
            {
                "target": "defects",
                "columns": {"id": "管理番号", "title": "不具合内容", "severity": "重大度", "status": "状態"},
                "count": 3,
                "invalid": 0,
                "items": [{"id": "B-01", "severity": "Critical"}, {"severity": "Low", "status": "closed"}, {"severity": "High"}],
            },
        ],
    )


def f04():
    """横に並ぶ2つの表（リスクと課題）。間に空の列。"""
    rows = [
        ["リスク番号", "リスク", "発生確率", "影響額（万円）", None, "課題番号", "課題", "担当者", "期限"],
        ["R-01", "要員が抜ける", "30%", "200", None, "K-11", "手順書がない", "見本", "2027/1/10"],
        ["R-02", "納期が延びる", "10%", "500", None, "K-12", "席が足りない", "架空", "2027/1/20"],
    ]
    book(
        "04_リスクと課題_横並び.xlsx",
        ("台帳", rows, None),
        answers=[
            {
                "target": "risks",
                "columns": {"id": "リスク番号", "title": "リスク", "probability": "発生確率", "avoidable": "影響額（万円）"},
                "count": 2,
                "invalid": 0,
                "items": [{"probability": 30}],
            },
            {
                "target": "issues",
                "columns": {"id": "課題番号", "title": "課題", "owner": "担当者", "due": "期限"},
                "count": 2,
                "invalid": 0,
                "items": [{"id": "K-11", "due": "2027-01-10"}],
            },
        ],
    )


def f05():
    """非表示の行と列、非表示のシート。"""
    rows = [
        ["不具合番号", "件名", "社内メモ", "重要度", "ステータス", "登録日"],
        ["D-1", "検索が遅い", "x", "中", "クローズ", "2026/12/1"],
        ["D-2", "予約が消える", "y", "高", "オープン", "2026/12/2"],
        ["D-3", "色が違う", "z", "低", "却下", "2026/12/3"],
    ]

    def hide(ws):
        ws.row_dimensions[3].hidden = True
        ws.column_dimensions["C"].hidden = True

    book(
        "05_不具合_非表示あり.xlsx",
        ("不具合", rows, hide),
        ("選択肢", [["区分"], ["高"], ["中"], ["低"]], lambda ws: setattr(ws, "sheet_state", "hidden")),
        answers=[
            {
                "target": "defects",
                "columns": {"id": "不具合番号", "title": "件名", "severity": "重要度", "status": "ステータス"},
                "count": 3,
                "invalid": 0,
                "items": [{"status": "closed"}, {"severity": "High", "status": "open"}, {"closedAs": "却下"}],
            },
            NONE,
        ],
    )


def f06():
    """月と日だけの文字の日付（年が分からない）、改行入りのセル、罫線だけの空行。"""
    rows = [
        ["No.", "テストケースID", "テスト\n結果", "実施日", "備考"],
        ["1", "UT-101", "OK", "12/29", "1行目\n2行目"],
        ["2", "UT-102", "NG", "12/29", None],
        ["3", "UT-103", "OK", "2026/12/29", None],
    ]

    def box(ws):
        for r in ws["A1:E30"]:
            for c in r:
                c.border = BOX

    book(
        "06_単体試験_月日だけ.xlsx",
        ("単体", rows, box),
        answers=[
            {
                "target": "testResults",
                "columns": {"testId": "テストケースID", "status": "テスト\n結果", "at": "実施日"},
                "count": 3,
                "invalid": 2,
                "items": [{"status": "pass", "at": ""}, {"status": "fail", "at": ""}, {"at": "2026-12-29"}],
            }
        ],
    )


def f07():
    """1回目・2回目の合否。どちらを使うかは人が選ぶので、結果と実施日の列は対応付けないのが正しい。"""
    rows = [
        ["試験ID", "確認内容", "1回目", None, "2回目", None],
        [None, None, "合否", "実施日", "合否", "実施日"],
        ["T-01", "登録できる", "×", "2026/12/1", "○", "2026/12/2"],
        ["T-02", "削除できる", "○", "2026/12/1", None, None],
    ]
    book(
        "07_再試験あり.xlsx",
        ("受入試験", rows, merge("A1:A2", "B1:B2", "C1:D1", "E1:F1")),
        answers=[{"target": "testResults", "columns": {"testId": "試験ID"}, "count": 2, "invalid": 0}],
    )


def f08():
    """要件定義書の一覧。見出しの前に表題と作成日、分類の縦の結合、○を付ける列。"""
    rows = [
        ["機能要件一覧", None, None, None, "作成日", "2026/12/1"],
        [],
        ["要件ID", "分類", "要件内容", "重要", "承認者", "版"],
        ["FR-01", "貸出", "1人が借りられる数を10冊までに制限すること", "○", "架空 太郎", "1.0"],
        ["FR-02", None, "延滞があるときは\n新しい貸出を断ること", "○", "架空 太郎", "1.0"],
        ["FR-03", "検索", "書名の一部で探せること", "－", "架空 太郎", "1.0"],
    ]
    book(
        "08_機能要件一覧.xlsx",
        ("機能要件", rows, merge("A4:A4", "B4:B5")),
        answers=[
            {
                "target": "requirements",
                "columns": {"id": "要件ID", "text": "要件内容", "critical": "重要", "approvedBy": "承認者", "version": "版"},
                "count": 3,
                "invalid": 0,
                "items": [{"id": "FR-01", "critical": True}, {"critical": True}, {"critical": False}],
            }
        ],
    )


def f09():
    """印刷用に途中でくり返す見出し行、改ページの空行。"""
    head = ["変更管理番号", "変更内容", "担当者", "レビュー者", "対応する要件ID"]
    rows = [
        head,
        ["CH-01", "上限の値を直す", "見本", "架空", "FR-01"],
        ["CH-02", "通知の文を直す", "見本", "架空", "FR-02、FR-03"],
        head,
        ["CH-03", "検索の並びを直す", "架空", "見本", "FR-03"],
    ]
    book(
        "09_変更管理台帳_見出しくり返し.xlsx",
        ("変更", rows, None),
        answers=[
            {
                "target": "changes",
                "columns": {"id": "変更管理番号", "title": "変更内容", "author": "担当者", "reviewer": "レビュー者", "reqIds": "対応する要件ID"},
                "count": 3,
                "invalid": 0,
                "items": [{"id": "CH-01"}, {"reqIds": ["FR-02", "FR-03"]}, {"id": "CH-03"}],
            }
        ],
    )


def f10():
    """左の列が大項目・中項目の結合になった試験項目書（結果はまだない）。"""
    rows = [
        ["試験項目書"],
        ["大項目", "中項目", "試験ID", "試験手順", "期待結果", "要件番号", "重要度"],
        ["貸出", "登録", "ST-11", "1. 開く\n2. 押す", "登録される", "FR-01", "高"],
        [None, "取消", "ST-12", "1. 開く\n2. 押す", "取り消される", "FR-01", "低"],
        ["検索", "書名", "ST-21", "1. 入れる", "見つかる", "FR-03", "中"],
    ]
    book(
        "10_試験項目書.xlsx",
        ("項目書", rows, merge("A1:G1", "A3:A4")),
        answers=[
            {
                "target": "requiredTests",
                "columns": {"testId": "試験ID", "title": "期待結果", "reqId": "要件番号", "critical": "重要度"},
                "count": 3,
                "invalid": 0,
                "items": [{"testId": "ST-11", "critical": True}, {"critical": False}, {"reqId": "FR-03"}],
            }
        ],
    )


def f11():
    """試験の表の下に、集計の小さな表が付く。"""
    rows = [
        ["ケースID", "条件", "判定", "実施日"],
        ["C-01", "Windows", "○", 46385],
        ["C-02", "Windows", "○", 46386],
        [],
        ["判定", "件数"],
        ["○", 2],
        ["×", 0],
    ]

    def dates(ws):
        for r in ws["D2:D3"]:
            r[0].number_format = '[$-411]ggge"年"m"月"d"日"'

    book(
        "11_判定の集計つき.xlsx",
        ("結果", rows, dates),
        answers=[
            {
                "target": "testResults",
                "columns": {"testId": "ケースID", "condition": "条件", "status": "判定", "at": "実施日"},
                "count": 2,
                "invalid": 0,
                "items": [{"testId": "C-01", "at": "2026-12-29"}, {"at": "2026-12-30"}],
            },
            NONE,
        ],
    )


def table(doc, rows, merges=()):
    t = doc.add_table(rows=len(rows), cols=len(rows[0]))
    for i, r in enumerate(rows):
        for j, v in enumerate(r):
            t.cell(i, j).text = v
    for a, b in merges:
        t.cell(*a).merge(t.cell(*b))


def d12():
    """Word の要件定義書。見出し、番号つきの段落、箇条書き、要件の表、改訂履歴の表。"""
    d = Document()
    d.add_heading("要件定義書", 0)
    table(d, [["版", "改訂日", "改訂内容"], ["1.0", "2026/12/1", "初版"]])
    d.add_heading("1. 目的", 1)
    d.add_paragraph("貸出の手間を減らすこと。")
    d.add_heading("2. 機能要件", 1)
    d.add_paragraph("REQ-01 会員は10冊まで借りられる。", style="List Bullet")
    d.add_paragraph("REQ-02 延滞があるときは、新しい貸出を断る。", style="List Bullet")
    d.add_paragraph("対象: 架空の図書館", style="List Bullet")
    table(
        d,
        [["要件番号", "要件", "承認者"], ["NFR-01", "検索は3秒以内に\n答えを返すこと", "架空 太郎"], ["NFR-02", "停止は月に1回までとすること", "架空 太郎"]],
        [((1, 2), (2, 2))],
    )
    d.save(OUT / "12_要件定義書.docx")
    ANSWERS["12_要件定義書.docx"] = {
        "tables": [
            NONE,
            {
                "target": "requirements",
                "columns": {"id": "要件番号", "text": "要件", "approvedBy": "承認者"},
                "count": 2,
                "invalid": 0,
                "items": [{"id": "NFR-01"}, {"id": "NFR-02"}],
            },
        ],
        "candidates": 3,
    }


def d13():
    """Word の試験報告書。項目名を左に置いた縦の表と、結果の表。"""
    d = Document()
    d.add_heading("試験報告書", 1)
    table(d, [["案件名", "架空の図書館"], ["対象版", "V1.2"], ["実施日", "2026/12/29"]])
    d.add_paragraph("結果は次のとおり。")
    table(d, [["試験番号", "試験内容", "結果"], ["ST-01", "登録", "合格"], ["ST-02", "取消", "不合格"], ["合計", "2件", "合格1件"]])
    d.save(OUT / "13_試験報告書.docx")
    ANSWERS["13_試験報告書.docx"] = {
        "tables": [
            NONE,
            {
                "target": "testResults",
                "columns": {"testId": "試験番号", "status": "結果"},
                "count": 2,
                "invalid": 0,
                "items": [{"status": "pass"}, {"status": "fail"}],
            },
        ],
    }


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    for f in (f01, f02, f03, f04, f05, f06, f07, f08, f09, f10, f11, d12, d13):
        f()
    text = json.dumps(ANSWERS, ensure_ascii=False, indent=2)
    (OUT / "正解.json").write_text(text + "\n", encoding="utf-8")
