"""PDFの表の境目と、列からはみ出した文字の試験の入力を作る。python make.py（LibreOffice が要る）"""

import subprocess
import tempfile
from pathlib import Path

import openpyxl
from openpyxl.styles import Alignment, Border, Side

HERE = Path(__file__).resolve().parent
LINE = Border(**{k: Side(style="thin") for k in ("left", "right", "top", "bottom")})
BUG = ["不具合ID", "件名", "重大度", "状態"]
TASK = ["課題ID", "課題", "担当", "状態"]
LEVEL = ["Critical", "High", "Medium", "Low"]


def bugs(n: int) -> list[list[str]]:
    return [[f"BUG-{i:03d}", f"不具合の件名{i}", LEVEL[i % 4], "未対応" if i % 3 else "完了"] for i in range(1, n + 1)]


def tasks(n: int) -> list[list[str]]:
    return [[f"KD-{i:02d}", f"課題の内容{i}", f"担当{i}", "対応中"] for i in range(1, n + 1)]


def free(n: int) -> list[list[str]]:
    """番号も決まった語もなく、続きかどうかを決められない表。"""
    words = "春夏秋冬朝昼夕夜東西南北上下左右前後内外天地人山川海空花鳥風月雪雨雲星光影音色香味声歌絵本紙筆墨"
    return [["観点", "よい点", "困った点", "次に試すこと"], *[[f"{w}の観点", f"{w}がよい", f"{w}に困った", f"{w}を試す"] for w in words[:n]]]


def book(name: str, sheets: list[tuple[str, list[list[list[str]]]]], *, line: bool = True, height: float = 15, repeat: bool = False, widths: tuple[int, ...] = (14, 30, 14, 14), wrap: bool = False) -> None:
    """sheets は (シート名, 表の並び)。1つのシートに2つ以上の表を置くときは、間を2行あける。"""
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    wb.properties.creator = ""
    for title, tables in sheets:
        ws = wb.create_sheet(title)
        at = 1
        for rows in tables:
            for row in rows:
                for c, v in enumerate(row, start=1):
                    x = ws.cell(at, c, v)
                    if line:
                        x.border = LINE
                    if wrap:
                        x.alignment = Alignment(wrap_text=True, vertical="top")
                ws.row_dimensions[at].height = height
                at += 1
            at += 2
        for c, w in zip("ABCD", widths, strict=True):
            ws.column_dimensions[c].width = w
        ws.oddHeader.center.text = ""
        ws.page_setup.paperSize = 9
        if repeat:
            ws.print_title_rows = "1:1"
    with tempfile.TemporaryDirectory() as tmp:
        wb.save(Path(tmp) / f"{name}.xlsx")
        subprocess.run(["soffice", f"-env:UserInstallation=file://{tmp}/home", "--headless", "--convert-to", "pdf", "--outdir", str(HERE), f"{tmp}/{name}.xlsx"], check=True, capture_output=True, timeout=180)


if __name__ == "__main__":
    two = [("不具合", [[BUG, *bugs(40)]]), ("課題", [[TASK, *tasks(4)]])]
    book("two-sheets", two)
    book("two-sheets-plain", two, line=False)
    book("full-page", [("不具合", [[BUG, *bugs(45)]]), ("課題", [[TASK, *tasks(4)]])])
    book("one-over", [("不具合", [[BUG, *bugs(46)]]), ("課題", [[TASK, *tasks(4)]])])
    book("one-over-plain", [("不具合", [[BUG, *bugs(46)]]), ("課題", [[TASK, *tasks(4)]])], line=False)
    book("long", [("不具合", [[BUG, *bugs(120)]]), ("課題", [[TASK, *tasks(4)]])])
    book("long-repeat", [("不具合", [[BUG, *bugs(120)]]), ("課題", [[TASK, *tasks(4)]])], repeat=True)
    book("two-tables", [("一覧", [[TASK, *tasks(4)], [BUG, *bugs(60)]])])
    book("free-text", [("所感", [free(48)])])
    book("full-free", [("所感", [free(45)]), ("合意事項", [[["話題", "決まったこと", "決めた人", "次の予定"], ["朝会", "十時に始める", "全員", "来週に見直す"], ["席", "窓側に移す", "全員", "月末に移る"]]])])
    spill = [[f"BUG-{i:03d}", f"画面を開き直すと{'前の値が残る' if i % 5 else '前の利用者の値がそのまま残って見える'}。{i}行目の説明", LEVEL[i % 4], "未対応"] for i in range(1, 31)]
    book("spill", [("不具合", [[BUG, *spill]])], widths=(12, 36, 12, 12))
    book("spill-plain", [("不具合", [[BUG, *spill]])], line=False, widths=(12, 36, 12, 12))
    # 右の列が空の行だけ、長い件名がそのまま右へ伸びる
    blank = [[f"BUG-{i:03d}", f"画面を開き直すと前の利用者の値がそのまま残って見える。{i}行目" if i % 4 == 0 else f"件名{i}", "" if i % 4 == 0 else LEVEL[i % 4], "未対応"] for i in range(1, 21)]
    book("spill-blank", [("不具合", [[BUG, *blank]])], widths=(12, 30, 14, 12))
    book("spill-blank-plain", [("不具合", [[BUG, *blank]])], line=False, widths=(12, 30, 14, 12))
    # 行の高さが足りず、折り返した2行目から下の行に重なる
    low = [[f"BUG-{i:03d}", f"画面を開き直すと前の利用者の値がそのまま残って見える。{i}行目の説明", LEVEL[i % 4], "未対応"] for i in range(1, 11)]
    book("spill-low", [("不具合", [[BUG, *low]])], widths=(12, 30, 14, 12), wrap=True)
