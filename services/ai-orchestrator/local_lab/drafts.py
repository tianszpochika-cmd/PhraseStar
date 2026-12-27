"""L13-01. Serial synthetic queue, resumable only from screened, unapproved draft checkpoints."""
import asyncio
import hashlib
import json
import os
import re
import sys
import tempfile
import unicodedata
from contextlib import AsyncExitStack
from pathlib import Path
from uuid import uuid4

from .contract import CONTRACT, QWEN, ROOT, SCHEMAS, Turn, blocked, check_result
from .session import Session
from .worker import worker

TOPICS = ROOT / "ai/experiments/local-qwen-v1/topics.json"
CACHE = ROOT / ".runtime/phase2-drafts"


def digest(turn: Turn) -> str:
    params = [QWEN, CONTRACT["components"]["schemas"]["LocalDraft"], turn.model_dump(), "screen-1"]
    return hashlib.sha256(json.dumps(params, sort_keys=True).encode()).hexdigest()


def screen(turn: Turn, entry: dict, seen: set[str]) -> str | None:
    """Revalidate cached and fresh results identically. Never grant rights or publication."""
    if not SCHEMAS["DraftCheckpoint"].is_valid(entry) or entry["fingerprint"] != digest(turn):
        return "invalid_checkpoint"
    draft, review = entry["draft"], entry["modelReview"]
    error = check_result(turn, draft, 1, local_model=True)
    if error:
        return error
    if len(draft["questions"]) != 1 or len(draft["words"]) != 1 or len(draft["reading"]["blocks"]) != 2:
        return "unexpected_shape"
    question, word = draft["questions"][0], draft["words"][0]
    if not review["valid"] or (review["selection"] + 1) % 3 != question["answerIndex"]:
        return "blind_disagreement"
    # Coarse screen only. A/B band calibration and semantic equivalence still need editorial review.
    levels = ("A1", "A2", "B1", "B2", "C1", "C2")
    text = " ".join(row["text"] for row in draft["reading"]["blocks"])
    longest = max(len(sentence.split()) for sentence in re.split(r"[.!?]", text))
    if (abs(levels.index(review["level"]) - levels.index(turn.level)) > 1
            or longest > {"A1": 14, "A2": 22, "B1": 32}[turn.level]):
        return "difficulty"
    fields = [word["headword"], word["example"]["en"], draft["reading"]["title"], question["stem"],
              *(block["text"] for block in draft["reading"]["blocks"])]
    keys = {re.sub(r"[\W_]", "", unicodedata.normalize("NFKC", value).casefold()) for value in fields}
    if "" in keys or len(keys) != len(fields) or seen.intersection(keys):
        return "duplicate"
    seen.update(keys)
    return None


async def generate(provider, turn: Turn):
    session = Session(editor=True)
    record = session.submit(turn, str(uuid4()), provider, 90)
    await record.ready.wait()
    if record.state != "DELIVERED":
        return None, record.reason
    for _ in range(2):
        try:
            async with asyncio.timeout(60):
                review = await provider.blind_review(record.result)
                if SCHEMAS["BlindAnswer"].is_valid(review):
                    return dict(fingerprint=digest(turn), status="PENDING_REVIEW", allowsLearning=False,
                                modelReview=review, draft=record.result), None
        except (ConnectionError, TimeoutError):
            continue
    return None, "review_failed"


def store(path: Path, entry: dict):
    # An interrupted write cannot replace an existing result or leave a partial cache entry.
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as output:
        json.dump(entry, output, ensure_ascii=False, indent=2)
    try:
        os.link(output.name, path)
    finally:
        os.unlink(output.name)


async def run(topics: list[dict], directory: Path, factory=worker):
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if directory.resolve() != directory.absolute():
        raise RuntimeError("Unexpected draft directory")
    seen = set()
    provider = None
    failures = []
    cached = 0
    async with AsyncExitStack() as stack:
        for index, raw in enumerate(topics, 1):
            if (not SCHEMAS["Turn"].is_valid(raw) or raw["task"] != "content"
                    or set(raw) != {"task", "text", "level"} or blocked(raw["text"])):
                failures.append([index, "invalid_topic"])
                continue
            turn = Turn.model_validate(raw)
            path = directory / (digest(turn) + ".json")
            hit = path.exists()
            if hit:
                if path.is_symlink() or path.stat().st_size > 64 * 1024:
                    failures.append([index, "invalid_cache_file"])
                    continue
                try:
                    entry = json.loads(path.read_text("utf-8"))
                except (ValueError, RecursionError):
                    failures.append([index, "invalid_cache_file"])
                    continue
            else:
                if provider is None:
                    provider = await stack.enter_async_context(factory())
                entry, error = await generate(provider, turn)
                if error:
                    failures.append([index, error])
                    continue
            if error := screen(turn, entry, seen):
                failures.append([index, error])
                continue
            if hit:
                cached += 1
            else:
                store(path, entry)
            print(json.dumps(dict(topic=index, cached=hit, status="PENDING_REVIEW")), flush=True)
    return dict(queued=len(topics), cached=cached, pending=len(topics)-len(failures),
                failed=failures, allowsLearning=False)


if __name__ == "__main__":
    report = asyncio.run(run(json.loads(TOPICS.read_text("utf-8")), CACHE))
    print(json.dumps(report))
    sys.exit(1 if report["failed"] else 0)
