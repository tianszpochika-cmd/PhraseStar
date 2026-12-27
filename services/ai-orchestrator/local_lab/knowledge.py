"""Small, explicit synthetic course index. No access to unpublished or learner-owned material."""
import json
import re
import unicodedata

from .contract import ROOT, SCHEMAS, Turn, blocked

INDEX = json.loads((ROOT / "ai/experiments/local-qwen-v1/knowledge.json").read_text("utf-8"))
NOTES = [{k: v for k, v in item.items() if k != "terms"} for item in INDEX]
if (not SCHEMAS["Knowledge"].is_valid(NOTES) or len({n["id"] for n in NOTES}) != len(NOTES)
        or blocked(json.dumps(INDEX, ensure_ascii=False))):
    raise RuntimeError("Invalid synthetic course index")


def retrieve(turn: Turn) -> tuple[dict, ...]:
    if turn.task != "tutor" or blocked(turn.text):
        return ()
    text = unicodedata.normalize("NFKC", turn.text).casefold()
    candidates = []
    for note, indexed in zip(NOTES, INDEX):
        if note["level"] > turn.level:
            continue
        matches = sum(bool(re.search(r"(?<![a-z])" + re.escape(term) + r"(?![a-z])", text))
                      for term in indexed["terms"])
        if matches:
            candidates.append((matches, note))
    return tuple(note for _, note in sorted(candidates, key=lambda pair: -pair[0])[:2])
