"""Offline ASGI checks. Run from services/ai-orchestrator with python -m pytest."""
import asyncio
import json
import subprocess
from contextlib import asynccontextmanager
from uuid import uuid4

import httpx
import pytest
from jsonschema import Draft202012Validator

from local_lab.app import create_app
from local_lab.contract import BASE, CONTRACT, HOST, PORT, PROMPTS, ROOT, SCHEMAS, Turn, check_result
from local_lab.evaluate import DATASET, URL, access, headers, run_case
from local_lab.provider import FixtureProvider

POST = BASE + "/turns"
PAST = {"task": "grammar", "text": "He go to school yesterday."}
pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


@asynccontextmanager
async def lab(**options):
    keys = access()
    app = create_app(enabled=True, access=keys, **options)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=URL) as client:
        yield client, keys


async def submit(client, key, body, code=202, nonce=None):
    response = await client.post(POST, json=body, headers=headers(key, nonce))
    assert response.status_code == code
    if code == 202:
        return POST + "/" + response.json()["request_id"]
    assert response.json().keys() == {"detail"}


async def read(client, key, path):
    async with asyncio.timeout(2):
        while True:
            record = (await client.get(path, headers=headers(key))).json()
            assert SCHEMAS["Record"].is_valid(record)
            if record["state"] not in ("CREATED", "PRECHECKED", "RUNNING", "POSTCHECK", "PERSISTED"):
                return record
            await asyncio.sleep(0.01)


async def test_contract_paths_and_disabled_by_default():
    runtime = json.loads((ROOT / "config/v2-runtime-services.json").read_text("utf-8"))
    assert "ai-orchestrator" in runtime["disabledPhaseServices"]
    assert not any(s["id"] == "ai-orchestrator" for s in runtime["services"])
    app = create_app()
    assert {(route.path, method.lower()) for route in app.routes for method in route.methods} == {
        (path, method) for path, ops in CONTRACT["paths"].items() for method in ops}
    for schema in CONTRACT["components"]["schemas"].values():
        Draft202012Validator.check_schema(schema)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=URL) as client:
        assert (await client.post(POST, json=PAST)).status_code == 404
    with pytest.raises(ValueError):
        create_app(enabled=True)
    duplicate = access()["alpha"]
    with pytest.raises(ValueError):
        create_app(enabled=True, access={"alpha": duplicate, "editor": duplicate})


@pytest.mark.parametrize("case", DATASET, ids=[c["id"] for c in DATASET])
async def test_reference_case(case):
    async with lab() as (client, keys):
        record = await run_case(client, keys, case)
        assert record["provider"] == "fixture-v1" and record["synthetic"]
        if case["id"] == "grammar-multi":
            assert [i["start"] for i in record["result"]["issues"]] == [4, 8]
        if case["input"]["task"] == "content":
            def check(data):
                return subprocess.run(["node", "scripts/content/check-ai-draft.mjs"], cwd=ROOT,
                                      input=json.dumps(data).encode(), capture_output=True, timeout=15)
            draft = record["result"]
            valid = check(draft)
            assert valid.returncode == 0
            assert json.loads(valid.stdout)["status"] == "VALID_DRAFT"
            assert json.loads(valid.stdout)["allowsLearning"] is False
            assert check({**draft, "status": "published"}).returncode != 0
            draft["questions"][0]["answerIndex"] = 12
            assert check(draft).returncode != 0


async def test_auth_loopback_ownership_consent_and_non_disclosure():
    async with lab() as (client, keys):
        alpha, beta = keys["alpha"], keys["beta"]
        assert (await client.post(POST, json=PAST)).status_code == 401
        assert (await client.post(POST, json=PAST, headers={"X-Local-Session": alpha})).status_code == 422
        assert (await client.post(POST, json=PAST, headers={**headers(alpha), "Origin": "https://example.invalid"})).status_code == 403
        assert (await client.post(POST, json=PAST, headers={**headers(alpha), "Host": "example.invalid"})).status_code == 403
        await submit(client, alpha, dict(task="content", text="A day at the station"), 403)
        await submit(client, keys["editor"], dict(task="tutor", text="Start."), 403)
        await submit(client, keys["editor"], dict(task="roleplay", scene="travel", text="Hello."), 403)
        assert (await client.get(BASE + "/audit", headers=headers(keys["editor"]))).json() == []
        path = await submit(client, alpha, dict(task="tutor", text="Start."))
        await read(client, alpha, path)
        for url in (path, path + "/events"):
            assert (await client.get(url, headers=headers(beta))).status_code == 404
        assert (await client.delete(path, headers=headers(beta))).status_code == 404
        await submit(client, beta, dict(task="tutor", text="Start.", previous_id=path.split("/")[-1]), 404)
        assert (await client.get(BASE + "/audit", headers=headers(beta))).json() == []
        for _ in range(2):
            assert (await client.delete(BASE + "/consent", headers=headers(alpha))).status_code == 204
        for url in (path, BASE + "/audit"):
            assert (await client.get(url, headers=headers(alpha))).status_code == 403
        await submit(client, alpha, PAST, 403)


async def test_remote_client_never_accepted():
    keys = access()
    app = create_app(enabled=True, access=keys)
    transport = httpx.ASGITransport(app=app, client=("192.0.2.1", PORT))
    async with httpx.AsyncClient(transport=transport, base_url=URL) as client:
        await submit(client, keys["alpha"], PAST, 403)


@pytest.mark.parametrize("invalid", [
    {**PAST, "text": "  "}, {**PAST, "text": "x" * 321}, {**PAST, "owner": "other"},
    {**PAST, "level": "invalid"}, {**PAST, "scene": "travel"}, {"task": "roleplay", "text": "Hi"},
    {"task": "review", "text": "Review my practice."}, {**PAST, "snapshot": []},
    {**PAST, "model": "live"}, {**PAST, "text": None}, {**PAST, "previous_id": "invalid"},
])
async def test_strict_input(invalid):
    async with lab() as (client, keys):
        await submit(client, keys["alpha"], invalid, 422)


async def test_replay_idempotency_audit_and_bounded_cost():
    budget = 20 + len(PAST["text"])
    async with lab(budget=budget) as (client, keys):
        key, nonce = keys["alpha"], str(uuid4())
        path = await submit(client, key, PAST, nonce=nonce)
        assert await submit(client, key, PAST, nonce=nonce) == path
        await submit(client, key, {**PAST, "text": "Another."}, 409, nonce)
        first = await read(client, key, path)
        assert first == await read(client, key, path)
        assert first["prompt_version"] == PROMPTS["prompt_version"]
        exhausted = await read(client, key, await submit(client, key, PAST))
        assert exhausted["reason"] == "budget"
        audit = await client.get(BASE + "/audit", headers=headers(key))
        assert PAST["text"] not in audit.text and key not in audit.text
        assert SCHEMAS["Audit"].is_valid(audit.json())
        assert len(audit.json()) == 2
        assert audit.json()[0]["history"] == ["CREATED", "PRECHECKED", "RUNNING", "POSTCHECK", "PERSISTED", "DELIVERED"]
        assert sum(r["units"] for r in audit.json()) == budget


@pytest.mark.parametrize("task", ["tutor", "roleplay"])
async def test_multiturn_interruption_resumes_only_in_same_context(task):
    async with lab() as (client, keys):
        key = keys["alpha"]
        body = dict(task=task, goal="past-events")
        body.update(dict(text="Hello.", scene="shopping") if task == "roleplay" else dict(text="Start."))
        first = await read(client, key, await submit(client, key, body))
        followup = dict(**body, previous_id=first["request_id"])
        followup["text"] = "Let's continue." if task == "roleplay" else "I went to the park yesterday."
        await submit(client, key, {**followup, "goal": "everyday"}, 409)
        invalid = await read(client, key, await submit(client, key, {**followup, "text": "outside the lesson"}))
        assert invalid["state"] == "DEGRADED"
        resumed = await read(client, key, await submit(client, key, followup))
        assert resumed["result"]["turn"] == 2


async def test_suggestion_withdrawal_and_owner_check():
    async with lab() as (client, keys):
        key = keys["alpha"]
        payload = next(c["input"] for c in DATASET if c["id"] == "review")
        path = await submit(client, key, payload)
        assert (await read(client, key, path))["result"]["can_withdraw"]
        assert (await client.delete(path + "/suggestion", headers=headers(keys["beta"]))).status_code == 404
        auth = headers(key)
        for _ in range(2):
            response = await client.delete(path + "/suggestion", headers=auth)
            assert response.json()["state"] == "WITHDRAWN" and response.json()["result"] is None
        assert (await read(client, key, path))["result"] is None


class Fault:
    def __init__(self, mode):
        self.mode = mode
        self.calls = 0

    async def respond(self, turn, number, instruction):
        self.calls += 1
        if self.mode == "timeout":
            await asyncio.sleep(2)
        if self.mode == "retry" and self.calls == 1:
            raise ConnectionError("unavailable")
        if self.mode == "invalid_output":
            return {"action": "change_plan"}
        data = await FixtureProvider().respond(turn, number, instruction)
        if self.mode == "output_blocked":
            data["retry"] = "secret@example.invalid"
        return data


@pytest.mark.parametrize("mode", ["timeout", "retry", "invalid_output", "output_blocked"])
async def test_provider_failures(mode):
    fake = Fault(mode)
    async with lab(provider=fake, timeout=0.25) as (client, keys):
        key = keys["alpha"]
        path = await submit(client, key, PAST)
        events = await client.get(path + "/events", headers=headers(key))
        final = await read(client, key, path)
        assert "secret@example.invalid" not in events.text
        assert fake.calls == (2 if mode in ("retry", "timeout", "invalid_output") else 1)
        if mode == "retry":
            assert final["state"] == "DELIVERED" and "event: delta" in events.text
        else:
            assert final["reason"] == mode and "event: delta" not in events.text
            assert final["result"] is None


async def test_cancellation_and_inflight_consent_revocation():
    async with lab(provider=Fault("timeout")) as (client, keys):
        key = keys["beta"]
        path = await submit(client, key, PAST)
        auth = headers(key)
        for _ in range(2):
            assert (await client.delete(path, headers=auth)).json()["state"] == "CANCELLED"
        assert (await read(client, key, path))["result"] is None
        active = await submit(client, key, PAST)
        assert (await client.delete(BASE + "/consent", headers=headers(key))).status_code == 204
        assert (await client.get(active, headers=headers(key))).status_code == 403


@pytest.mark.parametrize("case_id", ["grammar-past", "essay-score", "sentence-time", "review", "draft-A2"])
async def test_invalid_evidence_never_released(case_id):
    payload = next(c["input"] for c in DATASET if c["id"] == case_id)
    turn = Turn(**payload)
    result = await FixtureProvider().respond(turn, 1, "Fixture")
    if case_id == "grammar-past":
        result["issues"][0]["start"] = 0
    elif case_id == "essay-score":
        assert check_result(turn, {**result, "scores": {"language": 110, "structure": 30}}, 1) == "invalid_output"
        result["evidence"] = []
    elif case_id == "sentence-time":
        result["parts"][0]["parent"] = 0
    elif case_id == "review":
        result["candidates"][0]["point"] = "subject-agreement"
        assert check_result(turn, {**result, "set_level": "B1"}, 1) == "invalid_output"
    else:
        result["questions"][0]["evidenceBlockId"] = "block-3"
    assert check_result(turn, result, 1) == "invalid_output"
