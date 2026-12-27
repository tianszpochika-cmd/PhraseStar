"""Own one fixed loopback socket throughout the evaluation. Stop the server even on failure."""
import asyncio
import json
import socket
from contextlib import asynccontextmanager

import httpx
import uvicorn

from .app import create_app
from .contract import BASE, HOST, PORT, SCHEMAS
from .evaluate import URL, access, evaluate, headers
from .provider import FixtureProvider


class CancellationCase(FixtureProvider):
    async def respond(self, turn, number, instruction):
        if turn.text == "Cancellation probe.":
            await asyncio.sleep(5)
        return await super().respond(turn, number, instruction)


@asynccontextmanager
async def loopback(app):
    server = uvicorn.Server(uvicorn.Config(app, host=HOST, port=PORT, access_log=False,
                                           proxy_headers=False, log_level="warning"))
    with socket.socket() as listener:
        # Neither auto-increment nor send credentials to an already running listener.
        listener.bind((HOST, PORT))
        service = asyncio.create_task(server.serve(sockets=[listener]))
        try:
            async with asyncio.timeout(10):
                while not server.started:
                    if service.done():
                        await service
                        raise RuntimeError("Loopback service did not start")
                    await asyncio.sleep(0.05)

            async with httpx.AsyncClient(base_url=URL, trust_env=False, timeout=190) as client:
                yield client
        finally:
            server.should_exit = True
            await service


async def live():
    keys = access()
    app = create_app(enabled=True, access=keys, provider=CancellationCase())
    async with loopback(app) as client:
        summary = await evaluate(client, keys)
        auth = headers(keys["alpha"])
        turn = await client.post(BASE + "/turns", headers=auth,
                                 json={"task": "grammar", "text": "He go to school yesterday."})
        path = BASE + "/turns/" + turn.json()["request_id"]
        fragments = []
        event, final = None, None
        async with client.stream("GET", path + "/events", headers=auth) as stream:
            if stream.status_code != 200 or "text/event-stream" not in stream.headers["content-type"]:
                raise AssertionError("Expected event stream")
            async for line in stream.aiter_lines():
                if line.startswith("event: "):
                    event = line[7:]
                if not line.startswith("data: "):
                    continue
                data = json.loads(line[6:])
                if event == "delta":
                    fragments.append(data["chunk"])
                elif event == "final":
                    final = data
        if len(fragments) < 2 or not final or json.loads("".join(fragments)) != final["result"]:
            raise AssertionError("Stream did not replay the validated result")

        slow = await client.post(BASE + "/turns", headers=headers(keys["beta"]),
                                 json={"task": "grammar", "text": "Cancellation probe."})
        target = BASE + "/turns/" + slow.json()["request_id"]
        async with client.stream("GET", target + "/events", headers=headers(keys["beta"])) as stream:
            if await anext(stream.aiter_lines()) != "event: state":
                raise AssertionError("Expected state before provider completed")
            # Deliberately close TCP stream mid-request.
        async with asyncio.timeout(2):
            while True:
                record = (await client.get(target, headers=headers(keys["beta"]))).json()
                if record["state"] == "CANCELLED":
                    break
                await asyncio.sleep(0.02)
        audit = await client.get(BASE + "/audit", headers=auth)
        if not SCHEMAS["Audit"].is_valid(audit.json()):
            raise AssertionError("Invalid redacted audit")
        print(json.dumps({**summary, "port": PORT, "stream_chunks": len(fragments), "disconnect": "CANCELLED"}))


if __name__ == "__main__":
    asyncio.run(live())
