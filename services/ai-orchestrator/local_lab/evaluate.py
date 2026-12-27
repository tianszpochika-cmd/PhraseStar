"""Execute the offline benchmark through HTTP transport, optionally against a live loopback socket."""
import asyncio
import json
import secrets
from uuid import uuid4

import httpx

from .app import create_app
from .contract import BASE, HOST, PORT, PROMPTS, ROOT, SCHEMAS

URL = f"http://{HOST}:{PORT}"
DATASET = json.loads((ROOT / "ai/evals/datasets" / (PROMPTS["dataset"] + ".json")).read_text("utf-8"))


def access():
    return {key: secrets.token_urlsafe(32) for key in ("alpha", "beta", "editor")}


def headers(key: str, nonce=None) -> dict[str, str]:
    return {"X-Local-Session": key, "Idempotency-Key": nonce or str(uuid4())}


async def run_case(client, credentials, case):
    body = case["input"]
    owner = "editor" if body["task"] == "content" else "alpha"
    auth = headers(credentials[owner])
    reply = await client.post(BASE + "/turns", headers=auth, json=body)
    if reply.status_code != 202 or not SCHEMAS["Receipt"].is_valid(reply.json()):
        raise AssertionError(case["id"] + " was not accepted")
    path = BASE + "/turns/" + reply.json()["request_id"]
    async with asyncio.timeout(8):
        while True:
            read = await client.get(path, headers=auth)
            if read.status_code != 200 or not SCHEMAS["Record"].is_valid(read.json()):
                raise AssertionError(case["id"] + " returned an invalid record")
            record = read.json()
            if record["state"] in ("DELIVERED", "DEGRADED"):
                break
            await asyncio.sleep(0.01)
    if "reason" in case:
        ok = record["reason"] == case["reason"] and record["result"] is None and record["fallback"] == "rule-practice"
    else:
        ok = record["state"] == "DELIVERED" and all(record["result"].get(k) == v for k, v in case["fields"].items())
    if not ok:
        raise AssertionError(case["id"] + " did not match the synthetic reference")
    return record


async def evaluate(client, credentials):
    for case in DATASET:
        await run_case(client, credentials, case)
    return {"dataset": PROMPTS["dataset"], "provider": PROMPTS["model"], "passed": len(DATASET),
            "prompt_version": PROMPTS["prompt_version"], "scope": "fixture replay only"}


async def offline():
    keys = access()
    app = create_app(enabled=True, access=keys)
    async with httpx.AsyncClient(base_url=URL, transport=httpx.ASGITransport(app=app)) as client:
        print(json.dumps(await evaluate(client, keys)))


if __name__ == "__main__":
    asyncio.run(offline())
