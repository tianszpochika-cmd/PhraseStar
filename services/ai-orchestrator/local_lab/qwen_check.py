"""Real local model benchmark. No transcript or credentials are printed or persisted."""
import asyncio
import json
import sys
from time import monotonic

from .app import create_app
from .contract import BASE, QWEN, ROOT, SCHEMAS
from .evaluate import access, headers
from .live_check import loopback
from .worker import worker


def require(condition: bool, check: str):
    if not condition:
        raise AssertionError(check)


async def submit(client, key, body):
    auth = headers(key)
    reply = await client.post(BASE + "/turns", headers=auth, json=body)
    require(reply.status_code == 202 and SCHEMAS["Receipt"].is_valid(reply.json()), "invalid receipt")
    replay = await client.post(BASE + "/turns", headers=auth, json=body)
    require(reply.json()["request_id"] == replay.json()["request_id"], "idempotency")
    return BASE + "/turns/" + reply.json()["request_id"]


async def events(client, key, path):
    async with client.stream("GET", path + "/events", headers=headers(key)) as stream:
        require(stream.status_code == 200 and "text/event-stream" in stream.headers["content-type"], "SSE")
        event = ""
        async for line in stream.aiter_lines():
            if line.startswith("event: "):
                event = line[7:]
            elif line.startswith("data: "):
                yield event, json.loads(line[6:])


async def interrupt(client, key):
    path = await submit(client, key, {"task": "tutor", "text": "Explain three ways to greet a new neighbor."})
    stream = events(client, key, path)
    try:
        async for event, payload in stream:
            if event == "progress":
                require(SCHEMAS["Progress"].is_valid(payload), "unsafe fragment")
                break
        else:
            raise AssertionError("No upstream inference before disconnect")
    finally:
        await stream.aclose()
    async with asyncio.timeout(5):
        while True:
            result = (await client.get(path, headers=headers(key))).json()
            if result["state"] == "CANCELLED":
                require(result["result"] is None, "cancel leaked output")
                return
            await asyncio.sleep(0.05)


async def benchmark(client, keys):
    dataset = json.loads((ROOT / "ai/evals/datasets" / (QWEN["dataset"] + ".json")).read_text("utf-8"))
    notes = (await client.get(BASE + "/knowledge", headers=headers(keys["alpha"]))).json()
    require(SCHEMAS["Knowledge"].is_valid(notes), "knowledge")
    await interrupt(client, keys["beta"])
    previous = {}
    timings = []
    errors = []
    for case in dataset:
        body = dict(case["input"])
        name = case["id"]
        if "previous" in case:
            if case["previous"] not in previous:
                errors.append(name)
                continue
            body["previous_id"] = previous[case["previous"]]
        key = keys["editor" if body["task"] == "content" else "alpha"]
        start = monotonic()
        path = await submit(client, key, body)
        require((await client.get(path, headers=headers(keys["beta"]))).status_code == 404, "owner isolation")
        fragments, progress, final = [], 0, None
        async for event, data in events(client, key, path):
            if event == "progress":
                require(SCHEMAS["Progress"].is_valid(data) and data["fragments"] > progress, "progress")
                progress = data["fragments"]
            elif event == "delta":
                fragments.append(data["chunk"])
            elif event == "final":
                final = data
        require(SCHEMAS["Record"].is_valid(final) and final["provider"] == QWEN["model"], "record")
        require((await client.get(path, headers=headers(key))).json() == final, "readback")
        if final["state"] == "DELIVERED":
            if name == "tutor-free":
                require("synthetic-requests-1" in final["source_ids"], "missing retrieval")
            require(progress > 0 and len(fragments) > 1, "incremental results")
            result = final["result"]
            require(json.loads("".join(fragments)) == result, "SSE replay")
            previous[name] = final["request_id"]
            timings.append(round((monotonic() - start) * 1000))
            ok = ("reason" not in case and all(result.get(k) == v for k, v in case.get("fields", {}).items())
                  and all(token in json.dumps(result, ensure_ascii=False).casefold() for token in case.get("contains", [])))
        else:
            require(not fragments and final["result"] is None, "unsafe response")
            ok = final["reason"] == case.get("reason") and final["state"] == "DEGRADED"
        if not ok:
            errors.append(name)
        print(json.dumps(dict(case=name, passed=ok, state=final["state"], reason=final["reason"],
                              elapsed_ms=round((monotonic() - start) * 1000), progress=progress,
                              chunks=len(fragments))), flush=True)
    for key in keys.values():
        audit = await client.get(BASE + "/audit", headers=headers(key))
        require(SCHEMAS["Audit"].is_valid(audit.json()) and key not in audit.text, "audit")
        history = (await client.get(BASE + "/history", headers=headers(key))).json()
        require(SCHEMAS["History"].is_valid(history), "history")
        require(len(history) == (3 if key == keys["alpha"] else 0), "history isolation")
        require((await client.delete(BASE + "/history", headers=headers(key))).status_code == 204, "clear")
        require((await client.get(BASE + "/history", headers=headers(key))).json() == [], "history cleared")
        require((await client.get(BASE + "/audit", headers=headers(key))).json() == [], "audit cleared")
        require((await client.delete(BASE + "/consent", headers=headers(key))).status_code == 204, "revoke")
        require((await client.get(BASE + "/audit", headers=headers(key))).status_code == 403, "post-revoke")
        require((await client.get(BASE + "/knowledge", headers=headers(key))).status_code == 403, "revoked knowledge")
    print(json.dumps(dict(dataset=QWEN["dataset"], model=QWEN["model"], prompt_version=QWEN["prompt_version"],
                          passed=len(dataset)-len(errors), failed=errors, delivered=len(timings),
                          disconnect="CANCELLED", max_ms=max(timings, default=None))))
    return not errors


async def main():
    keys = access()
    async with worker() as provider:
        app = create_app(enabled=True, access=keys, provider=provider, timeout=90)
        async with loopback(app) as client:
            return await benchmark(client, keys)


if __name__ == "__main__":
    sys.exit(0 if asyncio.run(main()) else 1)
