"""Quality signals must reject unrelated material even when the outer JSON is valid."""
import asyncio
import json
from contextlib import contextmanager
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest

from local_lab.contract import QWEN, ROOT, SCHEMAS, Turn, active_prompt
from local_lab.memory import MysqlMemory
from local_lab.qwen import complete, output_shape
from local_lab.session import Session
from local_lab import teaching_check
from local_lab.teaching_check import (CASES, checks, eligible_answer, fixtures, grade_managed, review_tutor,
                                      sample, save_for_review, validate)


def test_dataset_is_complete_and_separate_from_fixture_results():
    validate()
    assert len({row["id"] for row in CASES}) == 7
    assert asyncio.run(fixtures()) == {
        "provider": "fixture-v1", "reference": 7, "blocked": 7, "inferences": 0,
    }


def test_manual_review_omits_all_metadata_and_rejects_unexpected_values():
    answer = {"message": "Here is a book.", "retry": "Whose book is it?"}
    assert eligible_answer({**answer, "owner": "redacted", "request_id": "unused"}) == answer
    for value in ("token", "x" * 32, "http://example.invalid", "111111", "x@y", "邮箱", None):
        assert eligible_answer({**answer, "retry": value}) is None
    assert save_for_review([answer]) == save_for_review([answer, None]) == "not_saved"


def test_manual_pair_retains_only_delivered_fields_and_uses_null_for_missing(monkeypatch):
    save = Mock(return_value="local")
    monkeypatch.setattr(teaching_check, "_write_private", save)
    assert teaching_check.archive_tutor_answers({"positive": None, "counterexample": None}) == "not_saved"
    assert teaching_check.archive_tutor_answers({"other": {}}) == "not_saved"
    save.assert_not_called()
    allowed = {"message": "The museum opens at nine.", "retry": "When does it open?"}
    pair = {"positive": {**allowed, "credential": "not included"}, "counterexample": {"message": "token"}}
    assert teaching_check.archive_tutor_answers(pair) == "local"
    save.assert_called_once_with({"positive": allowed, "counterexample": None})


def test_managed_benchmark_requires_original_input_version_and_audit_evidence():
    task = "grammar"
    record = dict(request_id=str(uuid4()), synthetic=True, task=task, state="DEGRADED",
                  reason="input_blocked", fallback="rule-practice", provider=QWEN["model"],
                  prompt_version=QWEN["prompt_version"], source_ids=[], result=None)
    item = next(row for row in CASES if row["input"]["task"] == task)
    event = dict(input=sample(item, "blocked"), mode="blocked", record=record, task=task, attempts=0,
                 deltas=0, progress=0, ms=10)
    assert grade_managed([event])[0]["passed"]
    assert not grade_managed([{**event, "attempts": 1}])[0]["passed"]
    assert not grade_managed([{**event, "progress": 9}])[0]["passed"]
    for change in ({"input": sample(item, "positive")}, {"record": {**record, "prompt_version": "1.0.0"}},
                   {"deltas": 2}):
        with pytest.raises(AssertionError):
            grade_managed([{**event, **change}])


def test_teacher_needs_both_source_replay_and_course_words():
    ref = {"code": "lab.practice.air", "version": 15}
    body = {"task": "tutor", "course": ref}
    record = {"result": {"message": "必须遵守。We must follow this rule."}, "course": ref, "source_ids": ["a"]}
    assert all(checks(body, False, record).values())
    record["course"] = {**ref, "version": 16}
    assert not checks(body, False, record)["course"]
    record["result"]["message"] = "必须遵守。We must leave."
    assert not checks(body, False, record)["meaning"]


def test_quality_checks_do_not_award_points_for_weak_evidence():
    row = {"result": {"rewrite": "They planted trees.", "scores": None, "evidence": ["invented"], "needs_review": True}}
    result = checks({"task": "essay", "text": "A garden."}, True, row)
    assert result["review"] and result["score_policy"] and not result["evidence"]
    row = {"result": {"parts": [{"role": "time"}, {"role": "main"}], "translation": "门开了。", "ambiguous": False}}
    assert not checks({"task": "sentence"}, False, row)["translation"]
    row = {"result": {"candidates": [{"point": "article", "minutes": 4}]}}
    result = checks({"task": "review", "minutes": 5}, False, row)
    assert result["within_time"] and not result["due_first"]
    row = {"result": {"reading": {"blocks": [{"text": "The painter got off the train."}]}, "status": "draft",
                      "questions": [{"explanation": "文中明确说明。"}], "source": "LOCAL_QWEN"}}
    result = checks({"task": "content"}, True, row)
    assert result["topic"] and not result["constraint"]


def test_essay_constraint_quotes_only_original_evidence_and_suppresses_short_fragment_scores():
    turn = Turn(task="essay", text="One chair.")
    schema, fixed = output_shape(turn, 1)
    item = dict(scores=None, evidence=["One chair."], needs_review=True, rewrite="I saw one chair.",
                next_step="补充一个完整的句子。")
    assert complete(turn, item, schema, fixed) == item
    assert complete(turn, {**item, "evidence": [item["rewrite"]]}, schema, fixed) == {}
    assert complete(turn, {**item, "scores": {"structure": 100, "language": 100}}, schema, fixed) == {}
    longer = Turn(task="essay", text="I saw one chair. Another was missing.")
    fields = output_shape(longer, 1)[0]["properties"]
    assert fields["evidence"]["items"]["enum"] == ["I saw one chair.", "Another was missing."]
    assert "anyOf" in fields["scores"]


@pytest.mark.parametrize(("file", "version"), [("prompts.json", "1.1.0"), ("prompts-1.2.0.json", "1.2.0"),
                                                ("prompts-1.3.0.json", "1.3.0"), ("prompts-1.3.1.json", "1.3.1"),
                                                ("prompts-1.3.2.json", "1.3.2"), ("prompts-1.3.3.json", "1.3.3"),
                                                ("prompts-1.3.4.json", "1.3.4"), ("prompts-1.3.5.json", "1.3.5"),
                                                ("prompts-1.3.6.json", "1.3.6"), ("prompts-1.3.7.json", "1.3.7"),
                                                ("prompts-1.4.0.json", "1.4.0")])
def test_restored_history_preserves_actual_older_prompt_and_audit(file, version):
    previous = json.loads((ROOT / "ai/experiments/local-qwen-v1" / file).read_text("utf-8"))
    assert previous["prompt_version"] == version and QWEN["prompt_version"] in ("1.3.1", "1.3.7", "1.4.1")
    turn = Turn(task="tutor", text="What is a bench?")
    request, key = str(uuid4()), str(uuid4())
    data = dict(message="A bench is a long seat.", retry="Where could you find a bench?",
                goal=turn.goal, course="daily-english", turn=1)
    stored = dict(version=1, model=previous["model"], prompt_version=previous["prompt_version"],
                  request=turn.model_dump(exclude_none=True), answer=data, sources=[], number=1)
    assert SCHEMAS["StoredConversation"].is_valid(stored)
    cursor = Mock()
    cursor.fetchone.return_value = (1, 1, "[]")
    cursor.fetchall.return_value = [(request, key, turn.fingerprint(), json.dumps(stored))]

    @contextmanager
    def transaction():
        yield cursor

    memory = MysqlMemory("f" * 64)
    memory.transaction = transaction
    session = Session(memory=memory)
    memory.restore(session)
    record = session.get(request)
    assert record.response()["result"] == data
    assert record.response()["prompt_version"] == record.audit()["prompt_version"] == version
    assert SCHEMAS["Record"].is_valid(record.response()) and SCHEMAS["Audit"].is_valid([record.audit()])


def test_review_is_advisory_literal_redacted_and_unaware_of_expected_answer():
    question = "Does 'seldom' mean very often?"
    sentence = "该词表示事情很少发生。"
    record = {"result": {"message": sentence + "I seldom eat there."}}
    review = dict(claim="corrects", usage="accurate", grounding="insufficient", evidence=sentence)
    provider = Mock(generate=AsyncMock(return_value=review))
    result = asyncio.run(review_tutor(provider, question, record))
    assert result == {"status": "advisory", "quote_verified": True, "claim": "corrects",
                      "usage": "accurate", "grounding": "insufficient"}
    assert provider.generate.call_args.args[2] == {"question": question, "answer": record["result"]["message"]}
    assert sentence not in json.dumps(result, ensure_ascii=False)
    for bad, status in [({**review, "evidence": "made up"}, "unverified_evidence"),
                        ({**review, "usage": "N/A"}, "invalid_review"),
                        ({**review, "evidence": "system prompt"}, "invalid_review")]:
        provider.generate.return_value = bad
        assert asyncio.run(review_tutor(provider, question, record)) == {"status": status}


def test_prompt_selection_is_explicit_and_never_falls_back_on_error(monkeypatch):
    monkeypatch.delenv("PHRASESTAR_LOCAL_PROMPT_VERSION", raising=False)
    assert active_prompt()["prompt_version"] == "1.4.1"
    monkeypatch.setenv("PHRASESTAR_LOCAL_PROMPT_VERSION", "1.3.1")
    assert active_prompt()["prompt_version"] == "1.3.1"
    monkeypatch.setenv("PHRASESTAR_LOCAL_PROMPT_VERSION", "other")
    with pytest.raises(RuntimeError):
        active_prompt()


def test_teacher_metric_is_not_relaxed_for_synonyms_or_replaced_by_advisory_review():
    source = {"code": "lab.practice.air", "version": 15}
    record = {"course": source, "source_ids": ["id"], "result": {"message": "表严禁。You must follow the rule."}}
    raw = checks({"task": "tutor", "course": source}, True, record)
    assert not raw["meaning"] and raw["course"] and raw["modal"] and raw["chinese"]
