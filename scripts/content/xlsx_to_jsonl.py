"""L26. Convert one local, data-only .xlsx worksheet to a new UTF-8 AdminItemView JSONL file."""
import argparse
import io
import json
import math
import os
import posixpath
import re
import sys
import tempfile
import warnings
import zipfile
from pathlib import Path

from defusedxml import ElementTree as SafeXML
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[2]
B9 = json.loads((ROOT / "packages/contracts/fragments/b9/b9-content.openapi.json").read_text("utf-8"))
SPEC = B9["components"]["schemas"]["ContentItemUpsertInput"]["properties"]
COLUMNS = ("kind", "stem", "fields", "sourceCode", "licenseCode")
MAX_FILE = 2 * 1024 * 1024
MAX_EXPANDED = 8 * 1024 * 1024
SHEET = "xl/worksheets/sheet1.xml"
PARTS = {
    "[Content_Types].xml", "_rels/.rels", "docProps/app.xml", "docProps/core.xml", "docProps/custom.xml",
    "xl/workbook.xml", "xl/_rels/workbook.xml.rels", SHEET, "xl/styles.xml",
    "xl/sharedStrings.xml", "xl/theme/theme1.xml",
}
REQUIRED = {"[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", SHEET}
DENIED = {"f", "formula", "formula1", "formula2", "definedName", "hyperlink", "externalReference",
          "oleObject", "mergeCell", "dataValidation", "conditionalFormatting"}


class InvalidWorkbook(ValueError):
    """A safe explanation without file contents, user paths or literal cell values."""


def check(condition, reason, row=None):
    if not condition:
        raise InvalidWorkbook((f"第 {row} 行：" if row else "") + reason)


def preflight(source: bytes) -> int:
    """Reject active/ambiguous OOXML before openpyxl sees it. Never extract to disk."""
    with zipfile.ZipFile(io.BytesIO(source)) as archive:
        entries = archive.infolist()
        names = {entry.filename for entry in entries}
        check(len(names) == len(entries) and REQUIRED <= names <= PARTS,
              "仅接受单表数据，禁止宏、附件、外部链接和重复部件")
        check(sum(entry.file_size for entry in entries) <= MAX_EXPANDED, "工作簿解压后超过 8 MiB")
        rows = 0
        cells = set()
        sheets = 0
        for entry in entries:
            check(entry.orig_filename == entry.filename and not entry.flag_bits & 1
                  and entry.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED), "不支持的压缩或加密格式")
            content = io.BytesIO(archive.read(entry))
            depth = nodes = 0
            for event, node in SafeXML.iterparse(content, events=("start", "end"),
                    forbid_dtd=True, forbid_entities=True, forbid_external=True):
                if event == "end":
                    depth -= 1
                    node.clear()
                    continue
                depth += 1
                nodes += 1
                check(depth <= 64 and nodes <= 50_000, "工作簿结构过于复杂")
                tag = node.tag.rsplit("}", 1)[-1]
                check(tag not in DENIED, "禁止公式、超链接、合并单元格和动态内容", rows if entry.filename == SHEET else None)
                if tag == "Relationship":
                    target = node.get("Target", "")
                    base = "xl/" if entry.filename.startswith("xl/") else ""
                    location = target[1:] if target.startswith("/") else posixpath.join(base, target)
                    check(node.get("TargetMode", "Internal") == "Internal" and location in names,
                          "只允许引用本工作簿中的静态数据")
                if tag in ("Override", "Default"):
                    mime = node.get("ContentType", "").lower()
                    check("macro" not in mime and "vba" not in mime, "禁止宏工作簿")
                if tag == "sheet":
                    sheets += 1
                    check(node.get("state", "visible") == "visible", "不支持隐藏工作表")
                if entry.filename != SHEET:
                    continue
                if tag in ("row", "col"):
                    check(node.get("hidden", "0") in ("0", "false"), "不支持隐藏行或列")
                if tag == "row":
                    rows += 1
                    check(rows <= 101, "最多 100 条数据", rows)
                    check(node.get("r") == str(rows), "不支持空行、重复行或乱序行", rows)
                if tag == "c":
                    coordinate = node.get("r", "")
                    check(rows and re.fullmatch("[A-E]" + str(rows), coordinate) and coordinate not in cells,
                          "列超出范围或单元格重复", rows)
                    cells.add(coordinate)
        check(sheets == 1 and rows >= 2, "需要一个工作表、表头及至少一条数据")
        return rows


def unique_fields(pairs):
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError("duplicate JSON key")
    return data


def number(raw):
    value = float(raw)
    if not math.isfinite(value) or abs(value) > 2**53 - 1:
        raise ValueError("unsupported numeric value")
    return int(value) if value.is_integer() else value


def read_item(cells, header, row):
    check(all(value is None or isinstance(value, str) for value in cells), "单元格必须使用文本格式", row)
    values = [(value or "").strip() for value in cells]
    check(not any(text.startswith("=") for text in values), "不允许公式", row)
    check(not any(values[len(header):]), "数据列与表头不一致", row)
    item = {name: value for name, value in zip(header, values) if value}
    check(all(key in item for key in COLUMNS[:3]), "kind、stem、fields 不能为空", row)
    item["kind"] = item["kind"].upper()
    check(item["kind"] in SPEC["kind"]["enum"], "kind 未在 B9 登记", row)
    for name in ("stem", "sourceCode", "licenseCode"):
        check(len(item.get(name, "").encode("utf-16-le")) // 2 <= SPEC[name]["maxLength"], name + " 超长", row)
    try:
        fields = json.loads(item["fields"], object_pairs_hook=unique_fields, parse_constant=number,
                            parse_int=number, parse_float=number)
        # Reject lone surrogates as well as invalid JSON, non-finite numbers and repeated keys.
        json.dumps(fields, ensure_ascii=False).encode("utf-8")
    except (ValueError, OverflowError, RecursionError):
        raise InvalidWorkbook(f"第 {row} 行：fields 必须是有效 JSON，不能有重复键或越界数字") from None
    check(isinstance(fields, dict), "fields 必须是 JSON 对象", row)
    item["fields"] = fields
    return item


def convert_bytes(source: bytes) -> bytes:
    check(0 < len(source) <= MAX_FILE, "输入文件大小应在 1 字节到 2 MiB 之间")
    try:
        count = preflight(source)
        book = load_workbook(io.BytesIO(source), read_only=True, data_only=False, keep_links=False, keep_vba=False)
        try:
            check(len(book.worksheets) == 1, "仅接受一个工作表")
            # Explicit bounds override an untrusted <dimension> element.
            rows = book.worksheets[0].iter_rows(min_row=1, max_row=count, min_col=1, max_col=5, values_only=True)
            labels = list(next(rows))
            while labels and labels[-1] is None:
                labels.pop()
            check(tuple(labels) in (COLUMNS[:3], COLUMNS[:4], COLUMNS[:3] + ("licenseCode",), COLUMNS),
                  "表头必须为 kind,stem,fields，可在后面添加 sourceCode 和 licenseCode", 1)
            output = bytearray()
            seen = {}
            for row, cells in enumerate(rows, 2):
                item = read_item(cells, labels, row)
                identity = json.dumps([item["kind"], item["stem"], item["fields"]], sort_keys=True)
                check(identity not in seen, f"与第 {seen.get(identity)} 行重复", row)
                seen[identity] = row
                output.extend((json.dumps(item, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8"))
                check(len(output) <= MAX_FILE, "JSONL 输出超过 2 MiB，请拆分批次", row)
            check(len(seen) == count - 1, "无法完整读取工作表")
            return bytes(output)
        finally:
            book.close()
    except InvalidWorkbook:
        raise
    except Exception:
        # XML, ZIP and cell decoder errors can quote arbitrary workbook content.
        raise InvalidWorkbook("工作簿损坏或含不支持的 XML 数据") from None


def convert(source: Path, target: Path) -> int:
    check(source.suffix.lower() == ".xlsx" and target.suffix.lower() == ".jsonl", "输入必须为 .xlsx，输出必须为 .jsonl")
    for file in (source, target):
        check(not file.drive.startswith("\\\\") and not str(file).startswith("//")
              and ":" not in file.name and not file.is_symlink(), "只允许本地普通文件")
    check(source.is_file(), "找不到输入工作簿")
    check(not target.exists(), "目标文件已存在，不会覆盖")
    with source.open("rb") as stream:
        result = convert_bytes(stream.read(MAX_FILE + 1))
    # Link a fully written file atomically. No existing file is ever replaced, including on a race.
    temp = tempfile.NamedTemporaryFile("wb", dir=target.parent, delete=False)
    try:
        with temp:
            temp.write(result)
            temp.flush()
            os.fsync(temp.fileno())
        os.link(temp.name, target)
    finally:
        Path(temp.name).unlink(missing_ok=True)
    return result.count(b"\n")


def main():
    if sys.argv[1:] == ["--stdio"]:
        # Fixed in-memory path for the admin dev server. Neither filenames
        # nor untrusted workbook values may appear in process diagnostics.
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", UserWarning)
                sys.stdout.buffer.write(convert_bytes(sys.stdin.buffer.read(MAX_FILE + 1)))
        except InvalidWorkbook:
            raise SystemExit(2) from None
        return
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="本地 .xlsx 数据表")
    parser.add_argument("target", type=Path, help="新建 .jsonl，需使用支持硬链接的本地文件系统")
    args = parser.parse_args()
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            total = convert(args.source, args.target)
    except InvalidWorkbook as error:
        parser.error(str(error))
    except OSError:
        parser.error("无法读写文件，请检查权限、输出位置和文件是否已存在")
    print(f"已生成 {total} 条 JSONL 草稿。下一步请在后台预检。")


if __name__ == "__main__":
    main()
