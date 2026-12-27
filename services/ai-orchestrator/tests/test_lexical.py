import asyncio
import json
from copy import deepcopy

import pytest

from local_lab import lexical


def sample():
    plan,_=lexical.intake("pilot")
    group=plan["batches"][0]
    edited=json.loads((lexical.ROOT/"content/curriculum/tracks/lexical-pilot.json").read_text("utf-8"))
    return group,lexical.edited_batch(group,edited)


def rubric(group,candidate):
    jobs=lexical.blind_questions(group,candidate)
    return {"answers":[{"choice":target,"level":"A1","natural":True} for _,_,_,target in jobs]}


def test_pilot_excludes_all_known_vocabulary_and_deferred_batch_has_no_stale_inputs():
    pilot,_=lexical.intake("pilot")
    pending,seen=lexical.intake("frequent-02")
    pilot_terms={row[0] for batch in pilot["batches"] for row in batch}
    pending_terms={row[0] for batch in pending["batches"] for row in batch}
    assert len(pilot_terms)==24 and len(pending_terms)==45
    assert pilot_terms<=seen and not pending_terms.intersection(seen)
    with pytest.raises(ValueError):
        lexical.intake("../private")
    for change in ("status","user","duplicate","original","hint","grade","rights"):
        data=deepcopy(pending)
        if change=="status":
            data["status"]="published"
        elif change=="user":
            data["batches"][1][2][4]="contact me at mail@example.invalid"
        elif change=="duplicate":
            data["batches"][-1][0][0]=data["batches"][0][0][0]
        elif change=="original":
            data["batches"][-1][0][0]="office"
        elif change=="hint":
            data["batches"][0][2][4]=data["batches"][0][1][4].upper()
        elif change=="grade":
            data["batches"][0][0][3]="X9"
        else:
            data["authorizationEvidenceRef"]="fake"
        with pytest.raises(ValueError):
            lexical.validate_queue(data,seen)


def test_bilingual_cloze_has_one_blank_and_no_key_or_headword_metadata():
    group,candidate=sample()
    jobs=lexical.blind_questions(group,candidate)
    assert len(jobs)==6
    for question,word,index,target in jobs:
        assert set(question)=={"stem","cn","options"}
        assert question["options"][target]==word and question["stem"].count("___")==1
        assert word not in lexical.normalize(question["stem"]).split()
        assert question["cn"] and index in (0,1)
    rows=lexical.examine(group,candidate,rubric(group,candidate),set())
    assert all(r["correct"]==r["measured"]==2 and not r["flags"] for r in rows)


def test_unmasked_answers_are_never_shipped_or_counted_and_bad_translation_is_flagged():
    group,candidate=sample()
    first=candidate["items"][0]["examples"][0]
    first["en"]="This sentence omits the target."
    first["cn"]="这句有 leftover English。"
    jobs=lexical.blind_questions(group,candidate)
    item=next(q for q,word,index,_ in jobs if word=="milk" and index==0)
    assert not item["stem"] and not item["cn"]
    result=lexical.examine(group,candidate,rubric(group,candidate),set())[0]
    assert result["measured"]==result["correct"]==1
    assert {"unmasked","sentence","mixed_translation"}<=set(result["flags"])


def test_duplicate_and_difficulty_screen_cannot_be_overridden_by_a_matching_answer():
    group,candidate=sample()
    first=candidate["items"][0]
    first["examples"][1]=first["examples"][0]
    answer=rubric(group,candidate)
    for row in answer["answers"]:
        row.update(level="C2",natural=False)
    result=lexical.examine(group,candidate,answer,set())[0]
    assert {"duplicate_example","near_duplicate","naturalness","difficulty"}<=set(result["flags"])


def test_missing_checkpoint_in_offline_mode_never_starts_a_worker(tmp_path,monkeypatch):
    monkeypatch.setattr(lexical,"DIRECTORY",tmp_path)
    monkeypatch.setattr(lexical,"model_files",lambda:pytest.fail("Unexpected worker"))
    with pytest.raises(ValueError,match="Missing lexical checkpoint"):
        asyncio.run(lexical.run(1,cached_only=True))


def test_canonical_input_revision_changes_invalidate_only_their_batch():
    plan,_=lexical.intake("frequent-02")
    group=plan["batches"][0]
    changed=deepcopy(group)
    changed[0][4]="an entirely different meal"
    digest=lexical.checkpoint(plan,group)
    assert digest!=lexical.checkpoint(plan,changed)
    assert digest!=lexical.checkpoint({**plan,"version":plan["version"]+1},group)


def test_edited_checks_do_not_imply_an_answer_or_a_review(tmp_path,monkeypatch):
    monkeypatch.setattr(lexical,"DIRECTORY",tmp_path)
    monkeypatch.setattr(lexical,"model_files",lambda:pytest.fail("Unexpected worker"))
    report=lexical.check_edits("frequent-02")
    assert report["terms"]==45 and report["examples"]==90
    assert report["termsByLevel"]=={"A1":12,"A2":12,"B1":12,"B2":6,"C1":3}
    assert not report["flagged"] and not report["measured"] and not report["blindCacheFiles"]
    assert not report["loaded"] and not report["allowsLearning"] and not list(tmp_path.iterdir())
    assert report["status"]=="PENDING_EDITORIAL_REVIEW"
    group,candidate=sample()
    candidate["items"][0]["examples"][0]["cn"]="很奇怪的 mixed 译文。"
    first=lexical.examine(group,candidate,None,set())[0]
    assert first["correct"]==first["measured"]==0
    assert "mixed_translation" in first["flags"]


def test_blind_review_revision_binds_to_the_edited_sentences():
    group,candidate=sample()
    plan,_=lexical.intake("pilot")
    revised=deepcopy(candidate)
    revised["items"][0]["examples"][0]["cn"]="那杯牛奶有点凉了。"
    key=lexical.edited_checkpoint(plan,group,candidate)
    assert key!=lexical.edited_checkpoint(plan,group,revised)
    assert key!=lexical.checkpoint(plan,group)
