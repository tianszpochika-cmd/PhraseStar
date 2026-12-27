"""L13: validate the B9 owner input shapes without writing, publishing or inspecting any account."""
import json
import subprocess
import argparse
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[2]


def check(pilot, queue=None, supplement=False, dictionary=False):
    schemas = {}
    for name in ("b9-shared", "b9-content"):
        file = ROOT / "packages/contracts/fragments/b9" / (name + ".openapi.json")
        schemas.update(json.loads(file.read_text("utf-8"))["components"]["schemas"])
    script = """import {advancedDrafts} from './scripts/content/advanced-curriculum.mjs';
                import {pilotDrafts,pilotSource} from './scripts/content/lexical-pilot.mjs';
                import {usageDrafts} from './scripts/content/usage-supplement.mjs';
                const scope=process.argv[1];
                const drafts=['supplement','dictionary'].includes(scope)?usageDrafts({dictionary:scope==='dictionary'}):
                  (scope==='advanced'?advancedDrafts():pilotDrafts(pilotSource(scope))).drafts;
                console.log(JSON.stringify(drafts));"""
    target = "dictionary" if dictionary else "supplement" if supplement else (queue if queue else ("pilot" if pilot else "advanced"))
    result = subprocess.run(["node", "--input-type=module", "-e", script, "--", target], cwd=ROOT, timeout=60,
                            check=True, capture_output=True)
    drafts = json.loads(result.stdout)
    rows = [("B9ContentDraftInput", u["content"]) for u in drafts["readings"]]
    for batch in drafts["batches"]:
        if batch["dryRun"] is not True:
            raise ValueError("Only unpublished preflight batches are permitted")
        for entry in batch["items"]:
            if "lexeme" in entry:
                rows.append(("LexemeUpsertInput", entry["lexeme"]))
            else:
                rows.append(("ContentItemUpsertInput", entry["item"]))
    for kind, payload in rows:
        validator = Draft202012Validator({"$ref": "#/components/schemas/" + kind,
                                         "components": {"schemas": schemas}})
        validator.validate(payload)
    if not rows:
        raise AssertionError("No owner inputs were checked")
    print(json.dumps({"result": "PASS", "schemaRows": len(rows), "readingDrafts": len(drafts["readings"]),
                      "allowsLearning": False}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--lexical-pilot", action="store_true")
    source.add_argument("--queue", choices=["pilot", "frequent-02", "upper-03"])
    source.add_argument("--supplement", action="store_true")
    source.add_argument("--dictionary", action="store_true")
    options = parser.parse_args()
    check(options.lexical_pilot, options.queue, options.supplement, options.dictionary)
