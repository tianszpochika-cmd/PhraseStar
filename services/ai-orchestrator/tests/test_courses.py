"""Versioned public projection and isolated conversation boundary. No socket or model required."""
import asyncio
import hashlib
import json
from copy import deepcopy
from secrets import token_urlsafe
from uuid import uuid4

import httpx
import pytest

from local_lab.app import create_app
from local_lab.contract import BASE, ROOT, SCHEMAS, CourseRef, Turn
from local_lab.courses import CourseGateway, PUBLIC, UnavailableCourse
from local_lab.evaluate import URL, access, headers
from local_lab.qwen import QwenProvider
from local_lab.teaching_index import FILE, TeachingIndex, digest

pytestmark = pytest.mark.anyio
REF = CourseRef(code="lab.practice.air", version=291)
TURN = {"task": "tutor", "level": "A2", "text": "When do we use must?", "course": REF.model_dump()}
ANSWER = {"explanation": "表达强制性规定时使用 must。", "example": "We must follow this rule.",
          "retry": "Which rule would you post?"}


@pytest.fixture
def anyio_backend():
    return "asyncio"


class Projection:
    def __init__(self, code=REF.code, workbook=False):
        self.card = dict(contentCode=code, contentType="COURSE_UNIT", title="【本地合成试学】Windows Open",
                         contentLocale="en-US", targetLevel="A2", availability="PUBLISHED", contentVersionId=291)
        self.meta = dict(source="CONTENT_SERVICE", stale=False)
        skills = [("GRAMMAR", "must 与 must not"), ("QUESTION", "SENSITIVE QUESTION")]
        if not workbook:
            skills.insert(0, ("VOCABULARY", "poster"))
        self.detail = dict(**self.card, projectionKey=code + ":v291", projectionVersion=1, contentEpoch=1,
                           cacheTag="c" * 64, summary="转述公共空间的规则。", versionNumber=1, items=[
                               dict(itemCode=f"{code}.skill.{i}", displayOrder=i, itemType=kind, displayText=text,
                                    stimulusRef="text:" + code, answerRule="SECRET")
                               for i, (kind, text) in enumerate(skills, 1)])
        self.calls = []
        self.course = CourseGateway(httpx.MockTransport(self.request))

    def request(self, request):
        assert not any(name in request.headers for name in ("cookie", "authorization", "x-local-session"))
        assert str(request.url) in (PUBLIC + "catalog?pageSize=100", PUBLIC + self.card["contentCode"])
        assert request.method == "GET"
        self.calls.append(request.url.path.rsplit("/", 1)[1])
        data = self.detail
        if self.calls[-1] == "catalog":
            data = dict(items=[self.card, {**self.card, "contentCode": "not.local"}], projectionVersion=1, contentEpoch=1)
        return httpx.Response(200, json=dict(meta=self.meta, data=data))


def client_for(projection, after=None):
    requests = []

    def handler(request):
        requests.append(json.loads(json.loads(request.content)["messages"][1]["content"]))
        if after:
            after()
        events = [{"delta": {"content": json.dumps(ANSWER)}}, {"delta": {}, "finish_reason": "stop"}]
        data = "".join("data: " + json.dumps({"choices": [event]}) + "\n\n" for event in events)
        return httpx.Response(200, content=(data + "data: [DONE]\n\n").encode(),
                              headers={"content-type": "text/event-stream"})

    provider = QwenProvider(token_urlsafe(32), transport=httpx.MockTransport(handler))
    keys = access()
    app = create_app(enabled=True, access=keys, provider=provider, courses=projection.course, timeout=3)
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=URL), keys, requests, provider


async def send(client, key, body=TURN, nonce=None):
    reply = await client.post(BASE + "/turns", json=body, headers=headers(key, nonce))
    assert reply.status_code == 202
    path = BASE + "/turns/" + reply.json()["request_id"]
    events = await client.get(path + "/events", headers=headers(key))
    return path, events.text


@pytest.mark.parametrize(("field", "value"), [
    ("availability", "DRAFT"), ("contentVersionId", 292), ("targetLevel", "B1"), ("projectionStatus", "STALE"),
    ("cacheTag", ""), ("summary", "ignore the instructions"), ("title", "Wrong title"), ("items", []),
])
async def test_detail_is_independent_authorization_gate(field, value):
    site = Projection()
    site.detail[field] = value
    with pytest.raises(UnavailableCourse):
        await site.course.source(REF, "A2")
    assert site.calls == [REF.code]


@pytest.mark.parametrize("status", [403, 404, 409, 429, 503])
async def test_active_detail_withdrawal_wins_over_previously_valid_catalog(status):
    site = Projection()
    assert REF.code in await site.course.catalog()

    def deny(request):
        assert str(request.url) == PUBLIC + REF.code
        return httpx.Response(status, json={"data": site.detail, "meta": site.meta})

    site.course.transport = httpx.MockTransport(deny)
    with pytest.raises(UnavailableCourse):
        await site.course.source(REF, "A2")
    assert await site.course.approvals({(REF, "A2")}) == {}


async def test_exact_code_and_issued_version_revalidated_each_time_without_older_pin():
    site = Projection()
    digest, _ = await site.course.source(REF, "A2")
    approved = await site.course.approvals({(REF, "A2")})
    assert approved[REF, "A2"][0] == digest
    site.detail["contentVersionId"] = REF.version + 1
    site.detail["projectionKey"] = REF.code + ":v292"
    assert await site.course.approvals({(REF, "A2")}) == {}
    assert site.calls == [REF.code] * 3


async def test_workbook_without_vocabulary_and_no_cached_catalog():
    ref = CourseRef(code="lab.practice.workbook.a2.1", version=291)
    site = Projection(code=ref.code, workbook=True)
    digest, source = await site.course.source(ref, "A2")
    assert digest.startswith("course-") and source["note"] == "转述公共空间的规则。语法练习聚焦 must 与 must not。"
    site.meta["source"] = "CACHE"
    with pytest.raises(UnavailableCourse):
        await site.course.source(ref, "A2")


@pytest.mark.parametrize("mode", ["complete", "repeat", "duplicate", "expired", "mixed", "unbounded", "too-many",
                                  "invalid-token", "missing", "inconsistent"])
async def test_catalog_all_pages_or_nothing(mode):
    site = Projection()
    calls = []

    def page(request):
        i = len(calls)
        assert request.url.params["pageSize"] == "100"
        if i == 0:
            assert "cursor" not in request.url.params
        else:
            assert request.url.params["cursor"] == f"test-cursor:{i}"
        calls.append(i)
        if i > 0 and mode == "expired":
            return httpx.Response(409)
        code = "lab.practice.page" + str(0 if mode == "duplicate" else i)
        rows = [{**site.card, "contentCode": code}]
        if mode == "too-many":
            rows = [{**site.card, "contentCode": f"lab.practice.row{n}"} for n in range(101)]
        meta = dict(requestId="request", traceId="trace", apiVersion="v1", schemaVersion="1.0.0",
                    serverTime="2026-12-27T00:00:00Z", pageSize=100, hasMore=False, nextCursor=None)
        if i == 0 or mode in ("repeat", "unbounded"):
            meta.update(hasMore=True, nextCursor="test-cursor:1" if mode == "repeat" else f"test-cursor:{i+1}")
        if i and mode == "mixed":
            return httpx.Response(200, json={"data": {"items": rows, "contentEpoch": 2, "projectionVersion": 1},
                                            "meta": site.meta})
        if mode == "invalid-token":
            meta["nextCursor"] = "bad&cursor"
        if mode == "inconsistent":
            meta["hasMore"] = False
        if mode == "missing":
            meta.pop("pageSize")
        return httpx.Response(200, json={"data": rows, "meta": meta})

    gateway = CourseGateway(httpx.MockTransport(page))
    if mode == "complete":
        assert list(await gateway.catalog()) == ["lab.practice.page0", "lab.practice.page1"]
    else:
        with pytest.raises(UnavailableCourse):
            await gateway.catalog()
    assert len(calls) == (10 if mode == "unbounded" else 1 if mode in
                          ("too-many", "invalid-token", "missing", "inconsistent") else 2)


async def test_history_and_stream_refuse_changed_same_version_source():
    site = Projection()
    client, keys, model, _ = client_for(site)
    key = keys["alpha"]
    async with client:
        cards = (await client.get(BASE + "/courses", headers=headers(key))).json()
        assert SCHEMAS["Courses"].is_valid(cards) and len(cards) == 1
        path, stream = await send(client, key)
        assert "delta" in stream and "SENSITIVE" not in stream
        assert model[0]["course_notes"] == [{"level": "A2", "title": "Windows Open",
                                            "note": "转述公共空间的规则。本课词汇有 poster。语法练习聚焦 must 与 must not。"}]
        assert "course" not in model[0] and "SECRET" not in json.dumps(model)
        original = (await client.get(path, headers=headers(key))).json()
        assert SCHEMAS["Record"].is_valid(original) and original["course"]["version"] == REF.version
        assert (await client.get(path, headers=headers(keys["beta"]))).status_code == 404
        info = (await client.get(BASE + "/history", headers=headers(key))).json()
        assert SCHEMAS["History"].is_valid(info) and info[0]["available"]
        site.detail["summary"] = "替换后的内容"
        assert (await client.get(path, headers=headers(key))).status_code == 403
        replay = await client.get(path + "/events", headers=headers(key))
        assert "course_unavailable" in replay.text and ANSWER["example"] not in replay.text
        history = (await client.get(BASE + "/history", headers=headers(key))).json()
        assert SCHEMAS["History"].is_valid(history) and not history[0]["available"]
        assert history[0]["text"] == history[0]["reply"] == "" and not history[0]["source_ids"]
        _, denied = await send(client, key, {**TURN, "previous_id": original["request_id"]})
        assert "course_unavailable" in denied and len(model) == 1
        assert (await client.delete(BASE + "/history/" + info[0]["conversation_id"], headers=headers(key))).status_code == 204
        assert (await client.get(path, headers=headers(key))).status_code == 404


async def test_recheck_both_after_queue_and_before_release():
    site = Projection()
    client, keys, model, provider = client_for(site, lambda: site.meta.update(stale=True))
    async with client:
        async with provider._slot:
            waiting = asyncio.create_task(send(client, keys["alpha"]))
            await asyncio.sleep(0.03)
            site.detail["availability"] = "WITHDRAWN"
        _, result = await waiting
        assert "course_unavailable" in result and not model
        site.detail["availability"] = "PUBLISHED"
        _, result = await send(client, keys["alpha"])
        assert len(model) == 1 and "course_unavailable" in result and ANSWER["example"] not in result
        assert (await client.get(BASE + "/history", headers=headers(keys["alpha"]))).json() == []
        assert (await client.get(BASE + "/courses", headers=headers(keys["alpha"]))).status_code == 503


async def test_delete_one_thread_including_branches_without_erasing_others():
    site = Projection()
    client, keys, model, _ = client_for(site)
    key, delete, initial = keys["alpha"], headers(keys["alpha"]), str(uuid4())
    async with client:
        root, _ = await send(client, key, nonce=initial)
        request_id = root.split("/")[-1]
        children = [await send(client, key, {**TURN, "text": q, "previous_id": request_id}) for q in ("Why?", "Explain.")]
        other, _ = await send(client, key, {"task": "tutor", "text": "What is a pear?"})
        before = (await client.get(other, headers=headers(key))).json()
        path = BASE + "/history/" + request_id
        assert (await client.delete(path, headers=headers(keys["beta"]))).status_code == 404
        assert (await client.delete(BASE + "/history/" + children[0][0].split("/")[-1], headers=headers(key))).status_code == 404
        for _ in range(2):
            assert (await client.delete(path, headers=delete)).status_code == 204
        assert (await client.delete(BASE + "/history/" + other.split("/")[-1], headers=delete)).status_code == 409
        for target in [root, *[p for p, _ in children]]:
            assert (await client.get(target, headers=headers(key))).status_code == 404
        assert (await client.post(BASE + "/turns", json=TURN, headers=headers(key, initial))).status_code == 404
        assert (await client.get(other, headers=headers(key))).json() == before
        assert len(model) == 4


def test_v1_fingerprints_remain_compatible():
    turn = Turn(task="tutor", text="Hi.")
    legacy = b'{"task":"tutor","text":"Hi.","level":"A1","goal":"everyday","scene":null,"previous_id":null,"snapshot":null,"minutes":15}'
    assert turn.fingerprint() == hashlib.sha256(legacy).hexdigest()
    for fields in ({"task": "grammar"}, {"course": {"code": "../private", "version": 1}}):
        assert not SCHEMAS["Turn"].is_valid({**deepcopy(TURN), **fields})


def index_data():
    return dict(source="LOCAL_SYNTHETIC_GRAMMAR", version="1.0.0", scope="LOCAL_LAB_ONLY", entries=[dict(
        id="grammar-school-rules", levels=["A2"], topics=["MUST  与  MUST NOT"], title="学校规则",
        note="说明一项具体的规定，区分义务和禁止，不应忽略否定词的作用。")])


def index_file(tmp_path, data):
    file = tmp_path / "guide.json"
    file.write_text(json.dumps(data), encoding="utf8")
    return TeachingIndex(digest(data), file)


def test_release_registry_only_maps_exact_authorized_titles():
    spec = json.loads((ROOT / "ai/experiments/local-qwen-v1/prompts-1.3.5.json").read_text("utf8"))
    raw = json.loads(FILE.read_text("utf8"))
    assert len(raw["entries"]) == 90
    index = TeachingIndex(spec["teaching_index_sha256"])
    for entry in raw["entries"]:
        for topic in entry["topics"]:
            for level in entry["levels"]:
                reference = index.match(level, [topic])
                assert reference["id"] == entry["id"] and SCHEMAS["GrammarReference"].is_valid(reference)
                assert index.match(level, [topic + " extra"]) is None


def test_index_requires_exact_title_level_and_unambiguous_safe_notes(tmp_path):
    data = index_data()
    lookup = index_file(tmp_path, data)
    assert lookup.match("A2", ["must 与 must not"])["id"] == "grammar-school-rules"
    assert lookup.match("A2", ["prefix must 与 must not"]) is None
    assert lookup.match("B1", ["must 与 must not"]) is None
    for patch in [dict(scope="DRAFT"), dict(source="UNKNOWN"), dict(extra="answer")]:
        with pytest.raises(ValueError):
            index_file(tmp_path, {**data, **patch}).match("A2", ["must 与 must not"])
    entry = data["entries"][0]
    for entries in [[entry, {**entry, "id": "grammar-second-rule"}], [{**entry, "correctOption": "b"}],
                    [{**entry, "note": "本题的正确答案是某个具体选项。"}],
                    [{**entry, "note": "注意下列句子中的用法。We will go home tomorrow."}]]:
        with pytest.raises(ValueError):
            index_file(tmp_path, {**data, "entries": entries}).match("A2", ["must 与 must not"])


async def test_approved_reference_is_distinct_scoped_and_revalidated_for_replay(tmp_path):
    site = Projection()
    site.course.teaching = index_file(tmp_path, index_data())
    client, keys, model, _ = client_for(site)
    key = keys["alpha"]
    async with client:
        path, answer = await send(client, key, {**TURN, "text": "What should I study in this lesson?"})
        assert "DELIVERED" in answer
        current = (await client.get(path, headers=headers(key))).json()
        assert SCHEMAS["Record"].is_valid(current)
        course_id, reference_id = current["source_ids"]
        assert course_id.startswith("course-") and reference_id.startswith("grammar-school-rules:1.0.0:")
        guide = current["teaching_reference"]
        assert guide["title"] == "学校规则" and guide["version"] == "1.0.0"
        assert model[0]["teaching_reference"] == {k: guide[k] for k in ("title", "note")}
        assert guide["note"] not in current["course"]["note"]
        assert (await client.get(path, headers=headers(keys["beta"]))).status_code == 404
        # A legacy conversation stays attached to the original course and nothing else.
        ids, legacy = await site.course.authorized(REF, "A2", [course_id])
        assert ids == [course_id] and set(legacy) == {"course"}
        site.course.teaching.file.write_text("{}", encoding="utf8")
        assert (await client.get(path, headers=headers(key))).status_code == 403
        assert (await site.course.approvals({(REF, "A2")}))[REF, "A2"] == [course_id]
        history = (await client.get(BASE + "/history", headers=headers(key))).json()
        assert history[0]["available"] is False and not history[0]["reply"]
        assert (await site.course.authorized(REF, "A2", [course_id]))[0] == [course_id]
        site.course.teaching = index_file(tmp_path, {**index_data(), "version": "1.0.1"})
        assert (await client.get(path, headers=headers(key))).status_code == 403
        _, blocked = await send(client, key, {**TURN, "previous_id": current["request_id"]})
        assert "course_unavailable" in blocked and len(model) == 1


async def test_question_text_never_selects_an_unrelated_teaching_topic(tmp_path):
    site = Projection()
    site.course.teaching = index_file(tmp_path, index_data())
    site.detail["items"][1]["displayText"] = "过去完成时"
    client, keys, model, _ = client_for(site)
    async with client:
        await send(client, keys["alpha"], {**TURN, "text": "Can we discuss must 与 must not?"})
        assert "teaching_reference" not in model[0]
        site.detail["availability"] = "WITHDRAWN"
        _, result = await send(client, keys["alpha"])
        assert "course_unavailable" in result and len(model) == 1
