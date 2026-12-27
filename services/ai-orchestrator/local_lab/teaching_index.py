"""Versioned local teaching notes. No access to assessment data or source authoring files."""
import hashlib
import json
import re
import unicodedata
from functools import lru_cache
from pathlib import Path

from .contract import ROOT, SCHEMAS, blocked

FILE = ROOT / "ai/experiments/local-qwen-v1/teaching-grammar-1.json"
SENSITIVE = re.compile(
    r"_{2,}|正确(?:选项|答案)|参考答案|作答|题干|本题|选择题|答案是|题目|待审|草稿|"
    r"(?:^|\s)[A-D][.)、]\s*|answer(?:Key|Index|Rule)|correctOption|stimulus|"
    r"ignore\s|system\s+prompt|<[^>]+>|(?:[a-z]+ ){4,}[a-z]+[.!?]", re.IGNORECASE)


def normal(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def digest(value) -> str:
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def reference_id(reference):
    return reference["id"] + ":" + reference["version"] + ":" + digest(reference)


@lru_cache(maxsize=1)
def _compile(raw: bytes, expected: str):
    index = json.loads(raw)
    if not SCHEMAS["GrammarIndex"].is_valid(index) or digest(index) != expected:
        raise ValueError("Teaching index version or shape changed")
    result, ids = {}, set()
    for entry in index["entries"]:
        if entry["id"] in ids:
            raise ValueError("Duplicate teaching reference")
        ids.add(entry["id"])
        fields = [entry["title"], entry["note"], *entry["topics"]]
        if any(not normal(text) or blocked(text) or SENSITIVE.search(text) for text in fields):
            raise ValueError("Only non-assessment teaching notes are allowed")
        if not re.search("[一-鿿]", entry["note"]):
            raise ValueError("Chinese teaching note required")
        reference = dict(source=index["source"], version=index["version"], id=entry["id"],
                         title=entry["title"], note=entry["note"])
        for level in entry["levels"]:
            for topic in entry["topics"]:
                key = level, normal(topic)
                if key in result:
                    raise ValueError("Duplicate teaching topic within a level")
                result[key] = reference
    return result


class TeachingIndex:
    def __init__(self, expected: str, file: Path = FILE):
        self.expected = expected
        self.file = file

    def match(self, level: str, grammar: list[str]):
        # Only the parsed immutable material is cached. Read the current bytes on every
        # authorized retrieval, so removing or replacing a note cannot revive a prior grant.
        if not self.expected:
            return None
        if (self.file.resolve() != self.file.absolute() or not self.file.is_file() or
                self.file.stat().st_size > 1024 * 1024 or self.file.stat().st_nlink != 1):
            raise ValueError("Unverified teaching index")
        lookup = _compile(self.file.read_bytes(), self.expected)
        references = {ref["id"]: ref for title in grammar if (ref := lookup.get((level, normal(title))))}
        if len(references) > 1:
            raise ValueError("Multiple conflicting grammar references")
        return dict(next(iter(references.values()))) if references else None
