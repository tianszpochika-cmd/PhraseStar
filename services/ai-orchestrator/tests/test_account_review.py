"""L44. Explicitly separate account aggregates and the three server-owned acceptance cases."""
import json
from secrets import token_urlsafe

import httpx
import pytest

from local_lab.app import create_app
from local_lab.contract import BASE, QWEN, SCHEMAS
from local_lab.evaluate import URL, access, headers
from local_lab.qwen import QwenProvider, chinese_reason
from local_lab.review_benchmark import approved_reviews, input_digest

pytestmark = pytest.mark.anyio
POINT = dict(point="grammar", pending=2, misses=3, due=True, due_count=1)
REQUEST = dict(task="review", minutes=15, confirmation=dict(source="local-skills-v1", revision=6, confirmed=True),
               snapshot=[POINT])


@pytest.fixture
def anyio_backend():
    return "asyncio"


def lab(reasons=None, prompts=None):
    requests, keys = [], access()

    def answer(request):
        body = json.loads(request.content)
        payload = json.loads(body["messages"][1]["content"])
        if prompts is not None:
            prompts.append(body["messages"][0]["content"])
        requests.append(payload)
        point = next((s for s in payload["snapshot"] if s["due"]), payload["snapshot"][0])["point"]
        reason = next(reasons) if reasons is not None else "先做一组相关练习。"
        data = dict(candidates=[dict(point=point, minutes=5, reason=reason)])
        events = [{"delta": {"content": json.dumps(data)}}, {"delta": {}, "finish_reason": "stop"}]
        text = "".join("data: " + json.dumps({"choices": [item]}) + "\n\n" for item in events)
        return httpx.Response(200, content=(text + "data: [DONE]\n\n").encode(),
                              headers={"content-type": "text/event-stream"})

    provider = QwenProvider(token_urlsafe(32), transport=httpx.MockTransport(answer))
    app = create_app(enabled=True, access=keys, provider=provider, managed_ui=True)
    return httpx.AsyncClient(base_url=URL, transport=httpx.ASGITransport(app=app)), keys, requests


@pytest.mark.parametrize("text, valid", [
    ("Currently due with 1 pending mistake: review while fresh to reinforce the rule.", False),
    ("建议：Review the difficult questions.", False),
    ("先看错因，再用 take 和 took 各写一句话。", True),
    ("请仿照 “We often have lunch at our grandparents' house.” 写一个句子。", True),
    ("这题已到期，先复习再重新作答。", True),
])
def test_chinese_reason_allows_examples(text, valid):
    assert chinese_reason(text) is valid


@pytest.mark.parametrize("recovered", [True, False])
async def test_english_only_advice_gets_one_retry_and_never_leaks(monkeypatch, recovered):
    monkeypatch.delenv("PHRASESTAR_LOCAL_AI_BENCHMARK", raising=False)
    prompts = []
    bad = "A due mistake should be reviewed first."
    client, keys, sent = lab(iter([bad, "先完成到期的练习，再总结错误原因。" if recovered else bad]), prompts)
    async with client:
        user = headers(keys["beta"])
        r = await client.post(BASE + "/turns", headers=user, json=REQUEST)
        path = BASE + "/turns/" + r.json()["request_id"]
        stream = (await client.get(path + "/events", headers=user)).text
        result = (await client.get(path, headers=user)).json()
        assert bad not in stream and bad not in str(result)
        assert len(sent) == 2 and QWEN["account_review_retry"] in prompts[1]
        assert result["validation_failures"] == ["advice_language"] * (1 if recovered else 2)
        if recovered:
            assert result["state"] == "DELIVERED" and "event: delta" in stream
        else:
            assert result["state"] == "DEGRADED" and result["result"] is None and "event: delta" not in stream


async def test_confirmed_payload_is_small_and_withdrawable(monkeypatch):
    monkeypatch.delenv("PHRASESTAR_LOCAL_AI_BENCHMARK", raising=False)
    client, keys, sent = lab()
    async with client:
        url = BASE + "/turns"
        owner = headers(keys["beta"])
        for bad in [approved_reviews()["positive"], {"task": "review", "benchmark": "positive"}]:
            assert (await client.post(url, headers=owner, json=bad)).status_code == 403
        assert (await client.post(url, headers=headers(keys["editor"]), json=REQUEST)).status_code == 403
        assert not sent
        response = await client.post(url, headers=owner, json=REQUEST)
        assert response.status_code == 202
        path = url + "/" + response.json()["request_id"]
        await client.get(path + "/events", headers=owner)
        record = (await client.get(path, headers=owner)).json()
        assert SCHEMAS["Record"].is_valid(record) and record["state"] == "DELIVERED"
        assert sent == [{"minutes": 15, "snapshot": [POINT]}]
        proof = dict(source="local-skills-v1", confirmed=True, minutes=15, snapshot=[POINT])
        assert record["review_evidence"] == proof
        audit = (await client.get(BASE + "/audit", headers=owner)).json()
        assert SCHEMAS["Audit"].is_valid(audit) and audit[0]["review_evidence"] == proof
        assert (await client.get(path, headers=headers(keys["alpha"]))).status_code == 404
        assert (await client.delete(path + "/suggestion", headers=headers(keys["alpha"]))).status_code == 404
        assert (await client.delete(path + "/suggestion", headers=headers(keys["beta"]))).status_code == 200
        withdrawn = (await client.get(path, headers=owner)).json()
        assert withdrawn["state"] == "WITHDRAWN" and withdrawn["result"] is None and "review_evidence" not in withdrawn
        assert (await client.get(BASE + "/history", headers=owner)).json() == []
        assert (await client.delete(BASE + "/consent", headers=headers(keys["beta"]))).status_code == 204
        assert (await client.post(url, headers=headers(keys["beta"]), json=REQUEST)).status_code == 403
        assert len(sent) == 1


@pytest.mark.parametrize("patch", [
    {"text": "private"}, {"level": "B1"}, {"snapshot": []}, {"snapshot": [POINT, POINT]},
    {"snapshot": [{**POINT, "point": "article"}]}, {"snapshot": [{**POINT, "due": False}]},
    {"snapshot": [{**POINT, "due_count": 3}]}, {"snapshot": [{**POINT, "misses": 1}]},
    {"snapshot": [{**POINT, "identity": "injected"}]},
    {"confirmation": {**REQUEST["confirmation"], "confirmed": False}},
])
async def test_confirmation_shape_and_consistency_before_model(patch):
    client, keys, sent = lab()
    async with client:
        response = await client.post(BASE + "/turns", headers=headers(keys["beta"]), json={**REQUEST, **patch})
        assert response.status_code == 422 and not sent


async def test_acceptance_process_owns_fixed_review_inputs_and_rejects_real_progress(monkeypatch):
    monkeypatch.setenv("PHRASESTAR_LOCAL_AI_BENCHMARK", "1")
    client, keys, sent = lab()
    async with client:
        url = BASE + "/turns"
        sample = {"task": "review", "benchmark": "counterexample"}
        for role in ("alpha", "editor"):
            assert (await client.post(url, headers=headers(keys[role]), json=sample)).status_code == 403
        assert (await client.post(url, headers=headers(keys["beta"]), json=REQUEST)).status_code == 403
        assert (await client.post(url, headers=headers(keys["beta"]), json={**sample, "text": "custom"})).status_code == 422
        assert not sent
        for mode, expected in approved_reviews().items():
            auth = headers(keys["beta"])
            response = await client.post(url, headers=auth, json={**sample, "benchmark": mode})
            assert response.status_code == 202
            path = url + "/" + response.json()["request_id"]
            await client.get(path + "/events", headers=auth)
            record = (await client.get(path, headers=auth)).json()
            assert SCHEMAS["Record"].is_valid(record) and "review_evidence" not in record
            assert record["benchmark_input_digest"] == input_digest(expected)
            if mode == "blocked":
                assert record["reason"] == "input_blocked" and len(sent) == 2
            else:
                assert sent[-1]["snapshot"] == expected["snapshot"] and sent[-1]["text"] == expected["text"]
