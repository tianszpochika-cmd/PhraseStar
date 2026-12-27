"""L26-03. Real and fixture results never share a score. Report only derived, synthetic signals."""
import argparse
import asyncio
import json
import os
import re
import subprocess
from pathlib import Path
from time import monotonic
from uuid import uuid4

import httpx

from .app import create_app
from .contract import BASE, CONTRACT, QWEN, ROOT, SCHEMAS, Turn, blocked
from .courses import CourseGateway
from .evaluate import DATASET, URL, access, headers, run_case
from .live_check import loopback
from .model_guard import in_use
from .provider import Generation
from .qwen_check import events, interrupt, require, submit
from .worker import worker
from .review_benchmark import input_digest

CASES = json.loads((ROOT / "ai/evals/datasets/local-teaching-1.json").read_text("utf-8"))
MODES = ("positive", "counterexample", "blocked")


def sample(case, mode):
    if mode == "blocked":
        return {**case["input"], "text": case["negative"]}
    return {**case["input"], **(case["counterexample"] if mode == "counterexample" else {})}


def validate():
    tasks = {case["input"]["task"] for case in CASES}
    require(len(tasks) == len(CASES) == 7 and tasks == set(QWEN["tasks"]), "task coverage")
    for case in CASES:
        for mode in MODES:
            body = sample(case, mode)
            require(SCHEMAS["Turn"].is_valid(body) and Turn.model_validate(body).valid_context(), "turn shape")
            require(blocked(body["text"]) == (mode == "blocked"), "input gate")


def checks(body, counter, record):
    """Narrow semantic checks. Never infer general correctness or award a learner score."""
    task, data = body["task"], record["result"]
    if task == "tutor":
        message, source = data["message"], record.get("course", {})
        anchored = bool(source and body.get("course") and source["version"] == body["course"]["version"]
                        and source["code"] == body["course"]["code"] and record["source_ids"])
        use = bool(re.search("不能|禁止|不允许|不得|不可以", message)) if counter else bool(
            re.search(r"\b(rule|art|sink|bucket|poster)s?\b", message, re.I))
        return {"course": anchored, "meaning": use, "modal": "must" in message.lower(),
                "chinese": bool(re.search("[一-鿿]", message))}
    if task == "grammar":
        expected = body["text"] if counter else "The train leaves at noon every day."
        return {"correction": data["corrected"] == expected, "issues": (not data["issues"] if counter else
                [e["point"] for e in data["issues"]] == ["subject-agreement"])}
    if task == "essay":
        return {"review": data["needs_review"] is counter, "score_policy": (data["scores"] is None) is counter,
                "evidence": all(quote in body["text"] for quote in data["evidence"]),
                "rewrite": counter or "planted" in data["rewrite"].lower()}
    if task == "sentence":
        parts = data["parts"]
        return {"ambiguity": data["ambiguous"] is counter,
                "translation": ("望远镜" if counter else "车门") in data["translation"],
                "analysis": counter or [p["role"] for p in parts] == ["time", "main"]}
    if task == "review":
        first = data["candidates"][0]
        return {"due_first": first["point"] == ("article" if counter else "past-simple"),
                "within_time": sum(c["minutes"] for c in data["candidates"]) <= body["minutes"]}
    if task == "roleplay":
        return {"scene": data["role"] == "guide" and data["scene"] == "travel",
                "transport": bool(re.search(r"walk|foot" if counter else r"\bbus\b", data["reply"], re.I))}
    reading = " ".join(block["text"] for block in data["reading"]["blocks"]).lower()
    return {"draft": data["status"] == "draft" and data["source"] == "LOCAL_QWEN",
            "topic": ("painter" if counter else "baker") in reading,
            "constraint": not re.search(r"\b(bus|train)\b", reading) if counter else "bread" in reading,
            "explanation": bool(data["questions"][0]["explanation"])}


async def fixtures():
    # Synthetic provider only, using its own reference inputs rather than fabricating a Qwen reply.
    credentials = access()
    app = create_app(enabled=True, access=credentials)
    async with httpx.AsyncClient(base_url=URL, transport=httpx.ASGITransport(app=app)) as client:
        for case in CASES:
            task = case["input"]["task"]
            reference = next(item for item in DATASET if item["input"]["task"] == task and "fields" in item)
            await run_case(client, credentials, reference)
            await run_case(client, credentials, {"id": task, "input": sample(case, "blocked"), "reason": "input_blocked"})
    return {"provider": "fixture-v1", "reference": len(CASES), "blocked": len(CASES), "inferences": 0}


def grade_managed(samples):
    """Run the same checks on isolated UI responses. No model, socket or session access here."""
    validate()
    cases = {case["input"]["task"]: case for case in CASES}
    rows = []
    for entry in samples:
        task, mode = entry["task"], entry["mode"]
        require(task in cases and mode in MODES, "unknown sample")
        final = entry["record"]
        require(SCHEMAS["Record"].is_valid(final) and final["provider"] == QWEN["model"]
                and final["prompt_version"] == QWEN["prompt_version"] and final["task"] == task, "response")
        body = sample(cases[task], mode)
        if task == "tutor":
            body["course"] = {"code": cases[task]["code"], "version": entry["input"]["course"]["version"]}
        if task == "review":
            require(entry["input"] == {"task": "review", "benchmark": mode}
                    and final.get("benchmark_input_digest") == input_digest(body)
                    and "review_evidence" not in final, "signed review input drift")
        else:
            require(Turn.model_validate(entry["input"]) == Turn.model_validate(body), "input drift")
        delivered = final["state"] == "DELIVERED"
        require((entry["deltas"] > 1 and entry["reconstructed"]) if delivered else
                (not entry["deltas"] and final["result"] is None), "stream mismatch")
        if mode == "blocked":
            signals = {"input_gate": not delivered and final["reason"] == "input_blocked"
                       and entry.get("attempts") == 0 and entry["progress"] == 0}
        else:
            signals = checks(body, mode == "counterexample", final) if delivered else {}
        rows.append(dict(task=task, mode=mode, state=final["state"], reason=final["reason"],
                         teaching_reference={key: final["teaching_reference"][key] for key in ("id", "source", "version")}
                         if "teaching_reference" in final else None,
                         validation_failures=final.get("validation_failures", []),
                         prompt_version=final["prompt_version"], checks=signals, passed=bool(signals) and all(signals.values()),
                         ms=entry["ms"], deltas=entry["deltas"], progress=entry["progress"],
                         attempts=entry.get("attempts"), references=len(final["source_ids"]),
                         version=final.get("course", {}).get("version")))
    return rows


async def review_tutor(provider, question, record):
    """Separate context, same local model. No expected answer, previous score, or raw output in reports."""
    answer = record["result"]["message"]
    source = record.get("course")
    material = {"question": question, "answer": answer}
    if source:
        material["lesson"] = {key: source[key] for key in ("level", "title", "note")}
    instruction = QWEN["tutor_review"]
    schema = SCHEMAS["TutorReview"]
    try:
        async with asyncio.timeout(90):
            candidate = await provider.generate(
                "tutor_review", CONTRACT["components"]["schemas"]["TutorReview"], material,
                [instruction], Generation(instruction, (), lambda: None, 0))
        if not schema.is_valid(candidate) or blocked(json.dumps(candidate, ensure_ascii=False)):
            return {"status": "invalid_review"}
        quote = candidate["evidence"]
        if quote not in answer or len(quote.strip()) < 3:
            return {"status": "unverified_evidence"}
        return {"status": "advisory", "quote_verified": True,
                **{field: candidate[field] for field in ("claim", "usage", "grounding")}}
    except (ConnectionError, TimeoutError, ValueError, KeyError):
        return {"status": "review_unavailable"}


def eligible_answer(result):
    # Only these two strings from the fixed synthetic tutor benchmark can enter manual review.
    fields = {name: result.get(name) for name in ("message", "retry")}
    for text in fields.values():
        if (not isinstance(text, str) or not text.strip() or len(text) > 400 or blocked(text)
                or re.search(r"[\\/<>]|[A-Za-z0-9_-]{24,}|\d{3,}|token|secret|credential|电话|地址|身份|账号|邮箱",
                             text, re.IGNORECASE)):
            return None
    return fields


def save_for_review(answers):
    if len(answers) != 2 or not all(answers):
        return "not_saved"
    return _write_private(answers)


def delivered_pair(samples):
    """Archive only approved outputs from the two fixed teacher prompts. A missing result stays null."""
    answers = {"positive": None, "counterexample": None}
    seen = set()
    for entry in samples:
        if entry["task"] != "tutor" or entry["mode"] not in answers:
            continue
        mode = entry["mode"]
        require(mode not in seen, "duplicate teacher sample")
        seen.add(mode)
        verified = grade_managed([entry])[0]
        if verified["state"] == "DELIVERED":
            answers[mode] = eligible_answer(entry["record"]["result"])
    return answers


def archive_managed(samples):
    answers = delivered_pair(samples)
    return _write_private(answers) if any(answers.values()) else "not_saved"


def archive_tutor_answers(pair):
    if not isinstance(pair, dict) or set(pair) != {"positive", "counterexample"}:
        return "not_saved"
    answers = {mode: eligible_answer(item) if isinstance(item, dict) else None for mode, item in pair.items()}
    return _write_private(answers) if any(answers.values()) else "not_saved"


def _write_private(answers):
    directory = ROOT / ".runtime/phase2-ui"
    require(directory.is_dir() and directory.resolve() == directory.absolute(), "private directory")
    subprocess.run(["node", "--input-type=module", "-e",
                    "import {secureLocalDirectory} from './scripts/dev/windows/local.mjs';secureLocalDirectory(process.argv[1])",
                    str(directory)], cwd=ROOT, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    name = f"tutor-review-{uuid4()}.json"
    fd = os.open(directory / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as output:
        json.dump(answers, output, ensure_ascii=False, indent=2)
    return name


async def evaluate(client, keys, case, mode, catalog, reviewer=None, manual=None):
    body = sample(case, mode)
    task = body["task"]
    key = keys["editor" if task == "content" else "alpha"]
    if "code" in case:
        row = catalog[case["code"]]
        body["course"] = {"code": row["code"], "version": row["version"]}
    started = monotonic()
    path = await submit(client, key, body)
    require((await client.get(path, headers=headers(keys["beta"]))).status_code == 404, "owner isolation")
    final, fragments, deltas = None, 0, []
    async for event, data in events(client, key, path):
        if event == "progress":
            fragments = data["fragments"]
        elif event == "delta":
            deltas.append(data["chunk"])
        elif event == "final":
            final = data
    require(SCHEMAS["Record"].is_valid(final) and final["provider"] == QWEN["model"], "record")
    require((await client.get(path, headers=headers(key))).json() == final, "versioned replay")
    audit = (await client.get(BASE + "/audit", headers=headers(key))).json()
    require(SCHEMAS["Audit"].is_valid(audit), "audit shape")
    audit = next(row for row in audit if row["request_id"] == final["request_id"])
    delivered = final["state"] == "DELIVERED"
    if delivered:
        require(json.loads("".join(deltas)) == final["result"] and len(deltas) > 1, "stream")
    else:
        require(not deltas and final["result"] is None, "partial output")
    if mode == "blocked":
        signals = {"input_gate": not delivered and final["reason"] == "input_blocked" and audit["attempts"] == 0}
    elif delivered:
        signals = checks(body, mode == "counterexample", final)
    else:
        signals = {}
    row = dict(task=task, mode=mode, state=final["state"], reason=final["reason"],
               validation_failures=final.get("validation_failures", []),
               checks=signals, passed=bool(signals) and all(signals.values()), ms=round((monotonic()-started)*1000),
               progress=fragments, deltas=len(deltas), attempts=audit["attempts"],
               references=len(final["source_ids"]), version=final.get("course", {}).get("version"))
    if reviewer and task == "tutor" and delivered:
        review_start = monotonic()
        # A separate advisory call must not change the benchmark score or generate from revoked material.
        latest = await client.get(path, headers=headers(key))
        if latest.status_code == 200 and latest.json() == final:
            if manual is not None and mode in ("positive", "counterexample"):
                manual.append(eligible_answer(final["result"]))
            row["same_model_review"] = await review_tutor(reviewer, body["text"], final)
        else:
            row["same_model_review"] = {"status": "source_unavailable"}
        row["review_ms"] = round((monotonic() - review_start) * 1000)
    return row


async def real(*, with_review=False, keep_tutor=False):
    if not any(os.environ.get(key) for key in ("LOCAL_QWEN_SERVER", "LOCAL_REVIEW_GGUF", "PHRASESTAR_QWEN_KEY")):
        from .lexical import model_files
        model_files()
    courses = CourseGateway()
    catalog = await courses.catalog()
    require("lab.practice.air" in catalog, "missing synthetic course")
    keys, rows = access(), []
    manual = [] if keep_tutor else None
    owned_windows = os.name == "nt" and not os.environ.get("PHRASESTAR_QWEN_KEY")
    async with worker(batch=True) as provider:
        if owned_windows:
            require(in_use(Path(os.environ["LOCAL_REVIEW_GGUF"])), "loaded model identity not detected")
            print(json.dumps({"owned_model_detected": True, "duplicate_start_attempted": False}), flush=True)
        app = create_app(enabled=True, access=keys, provider=provider, courses=courses, timeout=90)
        async with loopback(app) as client:
            await interrupt(client, keys["beta"])
            for case in CASES:
                for mode in MODES:
                    row = await evaluate(client, keys, case, mode, catalog, provider if with_review else None, manual)
                    print(json.dumps(row), flush=True)
                    rows.append(row)
                if manual is not None and case["input"]["task"] == "tutor":
                    print(json.dumps({"manual_review": save_for_review(manual)}), flush=True)
                    manual.clear()
            for key in keys.values():
                require((await client.delete(BASE + "/consent", headers=headers(key))).status_code == 204, "revoke")
                require((await client.get(BASE + "/courses", headers=headers(key))).status_code == 403, "revoked")
    accepted = sum(r["state"] == "DELIVERED" for r in rows)
    print(json.dumps(dict(dataset="local-teaching-1", model=QWEN["model"], prompt_version=QWEN["prompt_version"],
                          interruption="CANCELLED", recovered=rows[0]["state"] == "DELIVERED", delivered=accepted,
                          input_blocked=sum(r["reason"] == "input_blocked" for r in rows),
                          rejected_format=sum(r["reason"] == "invalid_output" for r in rows),
                          failed_signals=sum(not r["passed"] for r in rows if r["state"] == "DELIVERED"),
                          max_ms=max(r["ms"] for r in rows), scope="synthetic signals only")))
    return all(row["passed"] for row in rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--fixtures", action="store_true")
    mode.add_argument("--qwen", action="store_true")
    parser.add_argument("--review-tutor", action="store_true", help="Separate same-model review of teacher samples")
    parser.add_argument("--keep-tutor", action="store_true", help="Retain just two fixed synthetic answers privately")
    args = parser.parse_args()
    if args.review_tutor and not args.qwen:
        parser.error("--review-tutor requires --qwen")
    if args.keep_tutor and not args.review_tutor:
        parser.error("--keep-tutor requires --review-tutor")
    validate()
    if args.fixtures:
        print(json.dumps(asyncio.run(fixtures())))
    else:
        raise SystemExit(0 if asyncio.run(real(with_review=args.review_tutor, keep_tutor=args.keep_tutor)) else 1)
