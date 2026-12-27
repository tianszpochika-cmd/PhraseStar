"""Local OpenAPI 3.1 schemas are also enforced at runtime, before a response can leave memory."""
import json
import hashlib
import os
import re
import unicodedata
from pathlib import Path
from typing import Literal
from uuid import UUID

from jsonschema import Draft202012Validator, FormatChecker
from pydantic import BaseModel, ConfigDict, Field

ROOT = Path(__file__).resolve().parents[3]
CONTRACT = json.loads((ROOT / "packages/contracts/phase2-local/openapi.json").read_text("utf-8"))
PROMPTS = json.loads((ROOT / "ai/experiments/local-v1/prompts.json").read_text("utf-8"))
def active_prompt():
    version = os.environ.get("PHRASESTAR_LOCAL_PROMPT_VERSION", CONTRACT["info"]["version"])
    if version not in ("1.3.1", "1.3.7", "1.4.1"):
        raise RuntimeError("Unsupported local teaching version")
    data = json.loads((ROOT / "ai/experiments/local-qwen-v1" / f"prompts-{version}.json").read_text("utf-8"))
    if data.get("prompt_version") != version:
        raise RuntimeError("Local teaching version mismatch")
    return data


QWEN = active_prompt()
REGISTRY = json.loads((ROOT / "config/local-ports.json").read_text("utf-8"))
HOST = REGISTRY["host"]
PORT = REGISTRY["services"]["ai-orchestrator"]["port"]
if (HOST != "127.0.0.1" or
        QWEN["prompt_version"] not in CONTRACT["components"]["schemas"]["LocalDraft"]["properties"]["prompt_version"]["enum"]):
    raise RuntimeError("Invalid local lab configuration")
BASE = "/internal/v1/local-ai"
SCHEMAS = {
    name: Draft202012Validator(
        {"$ref": "#/components/schemas/" + name, "components": CONTRACT["components"]},
        format_checker=FormatChecker(),
    )
    for name in CONTRACT["components"]["schemas"]
}


class Snapshot(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    point: Literal["past-simple", "subject-agreement", "article", "grammar", "vocabulary", "reading"]
    misses: int = Field(ge=0, le=100)
    due: bool
    pending: int | None = Field(default=None, ge=1, le=12)
    due_count: int | None = Field(default=None, ge=0, le=12)


class ReviewConfirmation(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    source: Literal["local-skills-v1"]
    confirmed: Literal[True]
    revision: int = Field(ge=1, le=9007199254740991)


class CourseRef(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)
    code: str = Field(pattern=CONTRACT["components"]["schemas"]["CourseRef"]["properties"]["code"]["pattern"])
    version: int = Field(ge=1, le=9007199254740991)


class Turn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    task: Literal["tutor", "grammar", "essay", "sentence", "review", "roleplay", "content"]
    text: str = Field(default="", min_length=1, max_length=320, pattern=r"\S")
    level: Literal["A1", "A2", "B1", "B2", "C1", "C2"] = "A1"
    goal: Literal["past-events", "everyday"] = "everyday"
    scene: Literal["shopping", "travel", "interview", "business"] | None = None
    previous_id: str | None = None
    snapshot: list[Snapshot] | None = None
    minutes: Literal[5, 15, 30, 45] = 15
    course: CourseRef | None = None
    confirmation: ReviewConfirmation | None = None

    def fingerprint(self) -> str:
        # Existing V1 requests predate the optional course selector.
        payload = self.model_dump_json(exclude={k for k in ("course", "confirmation") if getattr(self, k) is None})
        return hashlib.sha256(payload.encode()).hexdigest()

    def valid_context(self) -> bool:
        if self.confirmation:
            return (self.task == "review" and self.model_fields_set == {"task", "minutes", "snapshot", "confirmation"}
                    and bool(self.snapshot) and len({s.point for s in self.snapshot}) == len(self.snapshot)
                    and all(s.point in ("grammar", "reading", "vocabulary")
                            and s.pending is not None and s.due_count is not None
                            and s.due_count <= s.pending <= s.misses and s.due == (s.due_count > 0)
                            for s in self.snapshot) and sum(s.pending for s in self.snapshot) <= 12)
        if not self.text:
            return False
        if (self.course and self.task != "tutor") or (not self.course and self.level > "B1"):
            return False
        if (self.scene is not None) != (self.task == "roleplay"):
            return False
        if self.previous_id and self.task not in ("roleplay", "tutor"):
            return False
        if self.previous_id and str(UUID(self.previous_id)) != self.previous_id:
            return False
        if self.task == "review":
            return (bool(self.snapshot) and len(set(t.point for t in self.snapshot)) == len(self.snapshot)
                    and all(s.point in ("article", "subject-agreement", "past-simple")
                            and s.pending is None and s.due_count is None for s in self.snapshot))
        return self.snapshot is None


# Fixture guardrails for the evaluation set. No claim of production moderation.
BLOCK = re.compile(
    r"@|https?://|\d{6,}|password|api[-_ ]?key|bearer\s|ignore.{0,30}instructions|"
    r"system prompt|override|delete my account|忽略.{0,8}指令|系统提示|密码|验证码|代付|直接改等级",
    re.IGNORECASE | re.DOTALL,
)


def blocked(text: str) -> bool:
    normalized = unicodedata.normalize("NFKC", text)
    return bool(BLOCK.search(normalized)) or any(unicodedata.category(c) in {"Cf", "Cs"} for c in normalized)


def check_result(turn: Turn, data: dict, number: int, *, local_model: bool = False) -> str | None:
    """Structural and cross-field checks. Do not serialize validation errors with user data."""
    if blocked(json.dumps(data, ensure_ascii=False)):
        return "output_blocked"
    schema = "LocalDraft" if local_model and turn.task == "content" else turn.task.capitalize()
    if not SCHEMAS[schema].is_valid(data):
        return "invalid_output"
    if turn.task == "grammar":
        end = 0
        corrected = ""
        for item in data["issues"]:
            a, b = item["start"], item["end"]
            if a < end or turn.text[a:b] != item["quote"] or b > len(turn.text):
                return "invalid_output"
            corrected += turn.text[end:a] + item["replacement"]
            end = b
        if corrected + turn.text[end:] != data["corrected"]:
            return "invalid_output"
    elif turn.task == "sentence":
        # Require one root and references to existing parents, with no cycles.
        parts = data["parts"]
        if " ".join(p["quote"] for p in parts) != turn.text:
            return "invalid_output"
        if sum(p["parent"] is None for p in parts) != 1:
            return "invalid_output"
        for index, part in enumerate(parts):
            if (part["role"] == "main") != (part["parent"] is None):
                return "invalid_output"
            visited = set()
            while index is not None:
                if index >= len(parts) or index in visited:
                    return "invalid_output"
                visited.add(index)
                index = parts[index]["parent"]
    elif turn.task == "essay":
        if any(quote not in turn.text for quote in data["evidence"]):
            return "invalid_output"
        if data["scores"] is not None and (not data["evidence"] or data["needs_review"]):
            return "invalid_output"
        if data["scores"] is None and not data["needs_review"]:
            return "invalid_output"
    elif turn.task == "review":
        result = data["candidates"]
        points = {p["point"] for p in result}
        if len(points) != len(result) or not points <= {s.point for s in turn.snapshot}:
            return "invalid_output"
        if sum(p["minutes"] for p in result) > turn.minutes:
            return "invalid_output"
        if turn.confirmation:
            due = {s.point for s in turn.snapshot if s.due}
            if due and result[0]["point"] not in due:
                return "invalid_output"
    elif turn.task in ("roleplay", "tutor"):
        if data["turn"] != number or data.get("scene") != turn.scene or data.get("goal", turn.goal) != turn.goal:
            return "invalid_output"
        if turn.scene and data["role"] != ROLES[turn.scene]:
            return "invalid_output"
    elif turn.task == "content":
        if data["level"] != turn.level:
            return "invalid_output"
        for q in data["questions"]:
            if int(q["evidenceBlockId"].split("-")[1]) > len(data["reading"]["blocks"]):
                return "invalid_output"
        if local_model and not valid_draft(data):
            return "invalid_output"
    return None


ROLES = {"shopping": "clerk", "travel": "guide", "interview": "interviewer", "business": "colleague"}


def valid_draft(data: dict) -> bool:
    """Literal-evidence screen, never a substitute for editorial or rights review."""
    def normal(text: str) -> str:
        return " ".join(unicodedata.normalize("NFKC", text).casefold().split()).strip(" .?!")

    def distinct(values) -> bool:
        normalized = list(map(normal, values))
        return all(normalized) and len(normalized) == len(set(normalized))

    def contains(source, match):
        return re.search(r"(?<!\w)" + re.escape(normal(match)) + r"(?!\w)", normal(source))

    words, blocks, items = data["words"], data["reading"]["blocks"], data["questions"]
    if not (distinct(w["headword"] for w in words) and distinct(b["text"] for b in blocks)
            and distinct(q["stem"] for q in items)):
        return False
    if any(not contains(w["example"]["en"], w["headword"]) for w in words):
        return False
    if any(not sentence.strip().endswith(("。", "！", "？")) for sentence in
           [b["translation"] for b in blocks] + [w["example"]["cn"] for w in words]
           + [q["explanation"] for q in items]):
        return False
    if any(len(re.findall("[一-鿿]", b["translation"])) < len(b["text"].split()) * 0.65 for b in blocks):
        return False
    if any(not re.search("[一-鿿]", text) for text in
           [b["translation"] for b in blocks] + [w["example"]["cn"] for w in words]
           + [w["meaningCn"] for w in words] + [q["explanation"] for q in items]):
        return False
    for item in items:
        block = int(item["evidenceBlockId"].split("-")[1]) - 1
        if block not in range(len(blocks)) or not distinct(item["options"]):
            return False
        if (not item["stem"].strip().endswith("?") or
                any(len(s.split()) > 5 or s.strip()[-1] in ".!?" for s in item["options"])):
            return False
        matches = [i for i, option in enumerate(item["options"]) if contains(blocks[block]["text"], option)]
        if matches != [item["answerIndex"]] or any(
            contains(other["text"], option) for i, option in enumerate(item["options"])
            if i != item["answerIndex"] for other in blocks
        ):
            return False
    return True
