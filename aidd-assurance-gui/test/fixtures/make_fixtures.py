"""openpyxl・python-docx で取込み試験の入力を作る。python make_fixtures.py"""
import datetime as dt
import html
import io
import re
import zipfile
from pathlib import Path

import docx
import openpyxl

HERE = Path(__file__).resolve().parent


def add_furigana(path: Path, out: Path, word: str, kana: str, shared: bool) -> None:
    """日本語入力で付くふりがな（rPh）を足す。openpyxl は書けないため後から足す。

    shared=True は Excel 本体と同じく、文字列を sharedStrings.xml へ移す。
    """
    ruby = f'<rPh sb="0" eb="{len(word)}"><t>{kana}</t></rPh><phoneticPr fontId="1"/>'
    strings: list[str] = []
    files: dict[str, str] = {}
    with zipfile.ZipFile(path) as src:
        for name in src.namelist():
            files[name] = src.read(name).decode("utf-8")

    def decorate(body: str) -> str:
        return body + ruby if html.unescape(body) == f"<t>{word}</t>" else body

    def to_shared(m: re.Match[str]) -> str:
        strings.append(decorate(m.group(2)))
        return f'<c{m.group(1)} t="s"><v>{len(strings) - 1}</v></c>'

    for name in [n for n in files if n.startswith("xl/worksheets/")]:
        if shared:
            files[name] = re.sub(r'<c([^>]*?) t="inlineStr"><is>(.*?)</is></c>', to_shared, files[name])
        else:
            files[name] = re.sub(r"(?<=<is>)(.*?)(?=</is>)", lambda m: decorate(m.group(1)), files[name])
    if shared:
        ns = "http://schemas.openxmlformats.org"
        files["xl/sharedStrings.xml"] = f'<sst xmlns="{ns}/spreadsheetml/2006/main">' + "".join(f"<si>{x}</si>" for x in strings) + "</sst>"
        files["[Content_Types].xml"] = files["[Content_Types].xml"].replace("</Types>", '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>')
        files["xl/_rels/workbook.xml.rels"] = files["xl/_rels/workbook.xml.rels"].replace("</Relationships>", f'<Relationship Id="rIdSst" Type="{ns}/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>')
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as dst:
        for name, text in files.items():
            dst.writestr(name, text)
    out.write_bytes(buf.getvalue())
    check = openpyxl.load_workbook(out)
    assert check["必須試験"]["B3"].value == word, check["必須試験"]["B3"].value


def xlsx() -> None:
    wb = openpyxl.Workbook()
    a = wb.active
    a.title = "必須試験"
    a.append(["必須試験の一覧（架空）"])
    a.merge_cells("A1:D1")
    a.append(["試験ID", "確認内容", "要求ID", "条件"])
    a.append(["T01", "予約照会", "REQ-01", "認可表v3"])
    a.append(["T02", "他人の照会を拒否", "REQ-02", "認可表v3"])
    b = wb.create_sheet("試験結果")
    b.append(["試験ID", "結果", "対象版", "条件", "実行日"])
    b.append(["T01", "合格", "APP-17", "認可表v3", dt.date(2026, 4, 6)])
    b.append(["T02", "不合格", "APP-17", "認可表v3", dt.datetime(2026, 4, 7, 13, 30)])
    path = HERE / "tests.xlsx"
    wb.save(path)
    add_furigana(path, HERE / "tests-shared.xlsx", "予約照会", "ヨヤクショウカイ", shared=True)
    add_furigana(path, path, "予約照会", "ヨヤクショウカイ", shared=False)


def document() -> None:
    d = docx.Document()
    d.add_heading("要求一覧（架空）", 1)
    d.add_paragraph("利用者は貸出中の資料を一覧で確認することができる。")
    d.add_paragraph("延滞がある利用者の新規予約は受け付けないこと。")
    t = d.add_table(rows=4, cols=3)
    t.style = "Table Grid"
    t.cell(0, 0).merge(t.cell(0, 2)).text = "不具合一覧"
    for r, row in enumerate([["不具合ID", "件名", "重大度"], ["BUG-91", "返却日が表示されない", "High"], ["BUG-92", "並び順が崩れる", "Low"]], start=1):
        for c, v in enumerate(row):
            t.cell(r, c).text = v
    d.save(HERE / "requirements.docx")


def make_risks() -> None:
    """発生確率を百分率の表示形式で書いた一覧（独立検証の不具合の再現用）。"""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "リスク"
    ws.append(["リスク", "発生確率", "対策費", "回避できる損失"])
    ws.append(["接続先の停止", 0.3, 8, 40])
    ws["B2"].number_format = "0%"
    wb.save(HERE / "risks-percent.xlsx")


if __name__ == "__main__":
    xlsx()
    document()
    make_risks()
