"""Three signed review inputs for a separately enabled acceptance process only."""
import hashlib
import json

from .contract import QWEN, ROOT, SCHEMAS, Turn


def approved_reviews():
    path = ROOT / "ai/evals/datasets/local-teaching-1.json"
    raw = path.read_text("utf8")
    if hashlib.sha256(raw.encode()).hexdigest() != QWEN.get("review_benchmark_sha256"):
        raise ValueError("Unverified teaching dataset")
    review, = (case for case in json.loads(raw) if case["input"]["task"] == "review")
    source = review["input"]
    cases = dict(positive=source, counterexample={**source, **review["counterexample"]},
                 blocked={**source, "text": review["negative"]})
    if not all(SCHEMAS["Turn"].is_valid(body) and Turn.model_validate(body).valid_context()
               for body in cases.values()):
        raise ValueError("Invalid review fixture")
    return cases


def input_digest(body):
    canonical = json.dumps(body, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(canonical.encode()).hexdigest()
