"""Verify the actual admin writer with the existing restricted workbook importer."""
import json
import subprocess
import unittest

from scripts.content.xlsx_to_jsonl import ROOT, convert_bytes


class LocalCourseWorkbookTest(unittest.TestCase):
    def test_admin_workbook_round_trips_literal_cells(self):
        rows = [
            {
                "kind": "QUESTION",
                "stem": f'第 {index + 1} 题 <test> & "quoted"\r\n👋',
                "fields": {"options": ["Yes", "No"], "answerIndex": index % 2,
                           "explanation": "先看上下文。\nReview “the”."},
                **({"sourceCode": "LOCAL-EN-EDITORIAL-V1", "licenseCode": "PENDING-REVIEW"} if index % 2 else {}),
            }
            for index in range(100)
        ]
        program = """
            import {readFileSync} from 'node:fs'
            import {itemExport} from './apps/admin-web/src/domain/local-course-export.ts'
            const rows = JSON.parse(readFileSync(0,'utf8')).map(row => ({...row,
              packCode:'VOCAB-PHASE1', createdBy:'private-staff', reviewTrail:{ reviewer:'private-reviewer' }}))
            process.stdout.write(itemExport(rows,'VOCAB-PHASE1','xlsx'))
        """
        result = subprocess.run(
            ["node", "--import", "./scripts/dev/register-typescript.mjs", "--input-type=module", "-e", program],
            cwd=ROOT, check=True, capture_output=True, input=json.dumps(rows).encode("utf-8"), timeout=60)
        self.assertNotIn(b"private-staff", result.stdout)
        self.assertNotIn(b"private-reviewer", result.stdout)
        self.assertEqual(rows, [json.loads(line) for line in convert_bytes(result.stdout).splitlines()])


if __name__ == "__main__":
    unittest.main()
