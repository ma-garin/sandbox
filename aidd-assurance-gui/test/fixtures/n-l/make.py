"""旧形式とPDFの取込み試験の入力を作る。python make.py（LibreOffice が要る）"""

import datetime as dt
import subprocess
import tempfile
from pathlib import Path

import docx
import openpyxl
from openpyxl.styles import Alignment, Border, Side

HERE = Path(__file__).resolve().parent
LINE = Border(**{k: Side(style="thin") for k in ("left", "right", "top", "bottom")})


def book() -> None:
    wb = openpyxl.Workbook()
    a = wb.active
    a.title = "必須試験"
    a.append(["必須試験の一覧（架空）"])
    a.merge_cells("A1:D1")
    a.append(["試験ID", "確認内容", "要求ID", "条件"])
    a.append(["T01", "予約照会 𠮷田様", "REQ-01", "認可表v3"])
    a.append(["T02", "他人の照会を拒否", "REQ-02", "認可表v3"])
    b = wb.create_sheet("試験結果")
    b.append(["試験ID", "結果", "対象版", "条件", "実行日"])
    b.append(["T01", "合格", "APP-17", "認可表v3", dt.date(2026, 4, 6)])
    b.append(["T02", "不合格", "APP-17", "認可表v3", dt.date(2026, 4, 7)])
    c = wb.create_sheet("リスク")
    c.append(["リスク", "発生確率", "対策費", "回避できる損失", "受容"])
    c.append(["接続先の停止", 0.3, 8, 40.25, True])
    c.append(["鍵の漏えい", 0.125, 1234567, -3.5, False])
    c["B2"].number_format = "0%"
    c["B3"].number_format = "0.0%"
    d = wb.create_sheet("計算")
    d.append(["項目", "値", "文字", "誤り"])
    d.append(["合計", "=1+2.5", '="あ"&"い"', "=1/0"])
    d.append(["真偽", "=1=1", '=REPT("長い",5)', "=NA()"])
    for ws in wb:
        for i, w in enumerate([16, 26, 24, 18, 14]):
            ws.column_dimensions["ABCDE"[i]].width = w
        ws.oddHeader.center.text = ""
        ws.page_setup.orientation = "landscape"
    for ws in (a, c):
        for row in ws.iter_rows():
            for x in row:
                x.border = LINE
    wb.save(HERE / "book.xlsx")


def long_book() -> None:
    """共有文字列が続きのレコード（CONTINUE）をまたぐ大きさ。日本語と英数字を混ぜる。"""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "要求"
    ws.append(["要求ID", "要求", "版"])
    for i in range(1, 401):
        text = f"利用者{i}は自分の予約だけを照会できる。" if i % 2 else f"User {i} can view only own reservations. "
        ws.append([f"REQ-{i:03d}", text * (1 + i % 5), f"v{i % 7}"])
    ws.column_dimensions["B"].width = 60
    for r in ws["B"]:
        r.alignment = Alignment(wrap_text=True)
    for row in ws.iter_rows():
        for x in row:
            x.border = LINE
    ws.print_title_rows = "1:1"
    wb.save(HERE / "long.xlsx")


def document() -> None:
    d = docx.Document()
    d.add_heading("要求一覧（架空）", 1)
    d.add_paragraph("利用者は貸出中の資料を一覧で確認することができる。")
    d.add_paragraph("延滞がある利用者の新規予約は受け付けないこと。" + "督促の通知を送った日から、延滞が解消した日までの間は、窓口と画面のどちらからの予約も同じ理由を示して断る。" * 2)
    d.add_heading("不具合の一覧", 2)
    t = d.add_table(rows=5, cols=3)
    t.style = "Table Grid"
    t.cell(0, 0).merge(t.cell(0, 2)).text = "不具合一覧"
    rows = [["不具合ID", "件名", "重大度"], ["BUG-91", "返却日が表示されない", "High"], ["BUG-92", "並び順が崩れる。画面を開き直すまで、古い並びのまま残ることがある。", "Low"]]
    for r, row in enumerate(rows, start=1):
        for c, v in enumerate(row):
            t.cell(r, c).text = v
    t.cell(4, 0).text = "BUG-93"
    t.cell(3, 2).merge(t.cell(4, 2))
    t.cell(3, 2).text = "Low"
    t.cell(4, 1).text = "二つの段落\nの件名"
    d.add_paragraph("REQ-07 The system shall reject a request from an expired session.")
    t = d.add_table(rows=2, cols=2)
    t.style = "Table Grid"
    for i, v in enumerate(["要求ID", "要求", "REQ-08", ""]):
        t.cell(i // 2, i % 2).text = v
    d.save(HERE / "document.docx")


def convert(name: str, to: str, out: Path = HERE) -> None:
    with tempfile.TemporaryDirectory() as home:
        subprocess.run(["soffice", f"-env:UserInstallation=file://{home}", "--headless", "--convert-to", to, "--outdir", str(out), str(HERE / name)], check=True, capture_output=True, timeout=180)


if __name__ == "__main__":
    book()
    long_book()
    document()
    for name, to in [("book.xlsx", "xls:MS Excel 97"), ("book.xlsx", "pdf"), ("long.xlsx", "xls:MS Excel 97"), ("long.xlsx", "pdf"), ("document.docx", "doc:MS Word 97"), ("document.docx", "pdf")]:
        convert(name, to)
    # 数式の結果は openpyxl では入らないため、LibreOffice で計算した xlsx に置き換える
    with tempfile.TemporaryDirectory() as out:
        convert("book.xlsx", "xlsx:Calc MS Excel 2007 XML", Path(out))
        (HERE / "book.xlsx").write_bytes((Path(out) / "book.xlsx").read_bytes())
