"""From repository root: python -m unittest scripts.content.test_xlsx_to_jsonl -v"""
import io
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from openpyxl import Workbook

from scripts.content.xlsx_to_jsonl import COLUMNS, MAX_FILE, ROOT, SHEET, InvalidWorkbook, convert, convert_bytes

SCRIPT = Path(__file__).with_name("xlsx_to_jsonl.py")
SAMPLE = ["question", "Why did the train stop?", '{"options":["A","B"],"answerIndex":0}']


class DevWorkbookConversion(unittest.TestCase):
    def test_stdio_matches_the_same_converter_and_never_echoes_invalid_input(self):
        book = Workbook()
        sheet = book.active
        sheet.append(COLUMNS[:3])
        sheet.append(SAMPLE)
        with io.BytesIO() as stream:
            book.save(stream)
            valid = stream.getvalue()
        book.close()
        command = [sys.executable, "-I", "-B", str(SCRIPT), "--stdio"]
        result = subprocess.run(command, input=valid, capture_output=True, timeout=15)
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, convert_bytes(valid), b""))
        rejected = subprocess.run(command, input=b"invalid file content", capture_output=True, timeout=15)
        self.assertEqual((rejected.returncode, rejected.stdout, rejected.stderr), (2, b"", b""))


def example(rows=(SAMPLE,), header=COLUMNS[:3], edit=None):
    book = Workbook()
    sheet = book.active
    sheet.append(list(header))
    for row in rows:
        sheet.append(row)
    if edit:
        edit(sheet)
    output = io.BytesIO()
    book.save(output)
    book.close()
    return output.getvalue()


def rewrite(source, change):
    with zipfile.ZipFile(io.BytesIO(source)) as book:
        parts = {name: book.read(name) for name in book.namelist()}
    change(parts)
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as book:
        for key, data in parts.items():
            book.writestr(key, data)
    return output.getvalue()


class ExcelConversionTest(unittest.TestCase):
    def test_cli_jsonl_round_trips_through_admin_parser(self):
        with tempfile.TemporaryDirectory() as folder:
            src = Path(folder, "英语 练习.xlsx")
            dest = Path(folder, "练习.jsonl")
            src.write_bytes(example([SAMPLE + ["ORIGINAL", "PENDING"], ["EXAMPLE", '你好，"世界"\nHello!', '{}']], COLUMNS))
            subprocess.run([sys.executable, str(SCRIPT), str(src), str(dest)], check=True, capture_output=True)
            data = dest.read_bytes()
            self.assertEqual(data.count(b"\n"), 2)
            expected = [dict(kind="QUESTION", stem=SAMPLE[1], fields=json.loads(SAMPLE[2]),
                             sourceCode="ORIGINAL", licenseCode="PENDING"),
                        dict(kind="EXAMPLE", stem='你好，"世界"\nHello!', fields={})]
            self.assertEqual([json.loads(line) for line in data.splitlines()], expected)
            # Exercise the checked-in UI parser, not a re-implementation.
            js = """
            import ts from 'typescript';
            import fs from 'node:fs';
            const source = fs.readFileSync('apps/admin-web/src/platform/item-import.ts', 'utf8');
            const js = ts.transpileModule(source, {compilerOptions: {
              module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022 }}).outputText;
            const {parseItemBatch} = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
            const rows = parseItemBatch(fs.readFileSync(0, 'utf8'), 'TEST', key => key);
            console.log(JSON.stringify(rows.map(entry => entry.item)));
            """
            parsed = subprocess.run(["node", "--input-type=module", "-e", js], cwd=ROOT, input=data,
                                    capture_output=True, timeout=15, check=True)
            self.assertEqual(json.loads(parsed.stdout), expected)

    def test_max_batch_and_only_optional_license(self):
        rows = [("exercise", f"练习 {i}", "{}", "PENDING") for i in range(100)]
        data = convert_bytes(example(rows, COLUMNS[:3] + ("licenseCode",)))
        self.assertEqual(len(data.splitlines()), 100)
        self.assertEqual(json.loads(data.splitlines()[-1])["licenseCode"], "PENDING")
        with self.assertRaisesRegex(InvalidWorkbook, "100"):
            convert_bytes(example(rows + [SAMPLE]))

    def test_reject_duplicate_despite_json_order_numeric_spelling_or_license(self):
        other = ["QUESTION", " " + SAMPLE[1], '{"answerIndex":0.0,"options":["A","B"]}', "OTHER", "PENDING"]
        with self.assertRaisesRegex(InvalidWorkbook, "第 3 行.*第 2 行重复"):
            convert_bytes(example([SAMPLE, other], COLUMNS))

    def test_bad_rows_report_exact_line(self):
        for row in (["bad", "x", "{}"], ["EXAMPLE", " ", "{}"], ["EXAMPLE", 42, "{}"],
                    ["EXAMPLE", "x" * 2049, "{}"], ["EXAMPLE", "x", "{}","extra"],
                    ["EXAMPLE", "x", "[]"], ["EXAMPLE", "x", "{not-json"],
                    ["EXAMPLE", "x", '{"x":true,"x":false}'], ["EXAMPLE", "x", '{"x":NaN}'],
                    ["EXAMPLE", "x", '{"x":9007199254740992}']):
            with self.subTest(row=row), self.assertRaisesRegex(InvalidWorkbook, "第 3 行"):
                convert_bytes(example([SAMPLE, row]))

    def test_invalid_headers_and_blank_rows(self):
        for source in (example([]), example(header=["kind", "fields", "stem"]),
                       example(header=["kind", "stem", "fields", "unexpected"]),
                       example([SAMPLE, [], ["EXAMPLE", "text", "{}"]])):
            with self.assertRaises(InvalidWorkbook):
                convert_bytes(source)

    def test_formula_cells_and_formula_text_rejected(self):
        for text in ("=1+1", "  =SUM(1,2)"):
            with self.assertRaisesRegex(InvalidWorkbook, "第 2 行.*公式"):
                convert_bytes(example([["QUESTION", text, "{}"]]))

    def test_real_links_and_hidden_content_rejected(self):
        for edit in (lambda sheet: setattr(sheet["B2"], "hyperlink", "https://example.invalid/"),
                     lambda sheet: setattr(sheet.row_dimensions[2], "hidden", True),
                     lambda sheet: setattr(sheet.column_dimensions["C"], "hidden", True),
                     lambda sheet: sheet.parent.create_sheet("extra"),
                     lambda sheet: sheet.merge_cells("A1:B1")):
            with self.assertRaises(InvalidWorkbook):
                convert_bytes(example(edit=edit))

    def test_macro_and_external_relationship_rejected_before_reader(self):
        def macro(parts):
            parts["[Content_Types].xml"] = parts["[Content_Types].xml"].replace(
                b"spreadsheetml.sheet.main+xml", b"sheet.macroEnabled.main+xml")

        def external(parts):
            parts["_rels/.rels"] = parts["_rels/.rels"].replace(b'Target="xl/workbook.xml"',
                                                               b'TargetMode="External" Target="https://example.invalid"')

        for change in (macro, external, lambda parts: parts.update({"xl/vbaProject.bin": b"fixture"})):
            with patch("scripts.content.xlsx_to_jsonl.load_workbook") as reader:
                with self.assertRaises(InvalidWorkbook):
                    convert_bytes(rewrite(example(), change))
                reader.assert_not_called()

    def test_corrupt_zip_expansion_and_xml_declarations_are_rejected(self):
        def dtd(parts):
            parts[SHEET] = b'<!DOCTYPE worksheet>' + parts[SHEET]
        for source in (b"bad zip", b"x" * (MAX_FILE + 1), rewrite(example(), dtd),
                       rewrite(example(), lambda parts: parts.update({"xl/sharedStrings.xml": b"x" * (8 * 1024**2)}))):
            with self.assertRaises(InvalidWorkbook):
                convert_bytes(source)

    def test_workbook_dimensions_do_not_hide_rows(self):
        def dimensions(parts):
            parts[SHEET] = parts[SHEET].replace(b'ref="A1:C2"', b'ref="A1:A1"')
        self.assertEqual(json.loads(convert_bytes(rewrite(example(), dimensions)))["stem"], SAMPLE[1])

    def test_file_failure_never_overwrites_or_uploads_partial_output(self):
        with tempfile.TemporaryDirectory() as folder:
            src = Path(folder, "items.xlsx")
            dest = Path(folder, "items.jsonl")
            src.write_bytes(example([SAMPLE, ["EXAMPLE", "sensitive-literal", "bad-json"]]))
            failed = subprocess.run([sys.executable, str(SCRIPT), str(src), str(dest)], capture_output=True)
            self.assertEqual(failed.returncode, 2)
            self.assertNotIn(b"sensitive-literal", failed.stderr)
            self.assertFalse(dest.exists())
            src.write_bytes(example())
            dest.write_text("existing", encoding="utf-8")
            with self.assertRaises(InvalidWorkbook):
                convert(src, dest)
            self.assertEqual(dest.read_text("utf-8"), "existing")

    def test_output_created_between_check_and_commit_is_preserved(self):
        with tempfile.TemporaryDirectory() as folder:
            src = Path(folder, "items.xlsx")
            dest = Path(folder, "items.jsonl")
            src.write_bytes(example())

            def race(temp, path):
                path.write_bytes(b"other")
                raise FileExistsError

            with patch("scripts.content.xlsx_to_jsonl.os.link", side_effect=race), self.assertRaises(FileExistsError):
                convert(src, dest)
            self.assertEqual(dest.read_bytes(), b"other")
            self.assertEqual(len(list(Path(folder).iterdir())), 2)


if __name__ == "__main__":
    unittest.main()
