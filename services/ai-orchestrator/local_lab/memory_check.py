"""L16-04 real MySQL, synthetic provider transport. No existing sessions or active credentials used."""
import asyncio
import json
import secrets
from uuid import uuid4

import httpx
from fastapi import HTTPException

from .contract import Turn
from .memory import MysqlMemory
from .qwen import QwenProvider
from .session import Session


def restored(owner):
    memory = MysqlMemory(owner)
    session = Session(memory=memory)
    memory.restore(session)
    return session


def transport(request):
    answer = {"explanation": "Borrow 表示借入。", "example": "I often borrow a pen.", "retry": "What could you borrow?"}
    events = [{"delta": {"content": json.dumps(answer)}}, {"delta": {}, "finish_reason": "stop"}]
    data = "".join("data: " + json.dumps({"choices": [event]}) + "\n\n" for event in events)
    return httpx.Response(200, content=(data + "data: [DONE]\n\n").encode(),
                          headers={"content-type": "text/event-stream"})


async def check():
    provider = QwenProvider(secrets.token_urlsafe(32), transport=httpx.MockTransport(transport))
    owner = secrets.token_hex(32)
    session = restored(owner)
    stale = restored(owner)
    other = restored(secrets.token_hex(32))
    key = str(uuid4())
    turn = Turn(task="tutor", level="A2", text="What does borrow mean?")
    first = session.submit(turn, key, provider, 5)
    await first.ready.wait()
    assert first.state == "DELIVERED"
    try:
        other.get(first.request_id)
    except HTTPException as error:
        assert error.status_code == 404
    else:
        raise AssertionError("Cross-owner access")
    conflict = stale.submit(turn, str(uuid4()), provider, 5)
    await conflict.ready.wait()
    assert conflict.reason == "storage_error" and not conflict.result
    resumed = restored(owner)
    assert resumed.submit(turn, key, provider, 5).request_id == first.request_id
    follow = Turn(task="tutor", level="A2", text="Can I borrow a pen?", previous_id=first.request_id)
    second = resumed.submit(follow, str(uuid4()), provider, 5)
    await second.ready.wait()
    recovered = restored(owner)
    assert len(recovered.conversation_history()) == 2
    assert len(recovered.get(second.request_id).conversation) == 2
    branch = recovered.submit(follow, str(uuid4()), provider, 5)
    await branch.ready.wait()
    kept = recovered.submit(turn, str(uuid4()), provider, 5)
    await kept.ready.wait()
    assert len(restored(owner).conversation_history()) == 4
    remove_key = str(uuid4())
    recovered.remove_conversation(remove_key, first.request_id)
    recovered = restored(owner)
    recovered.remove_conversation(remove_key, first.request_id)
    assert list(recovered.records) == [kept.request_id]
    assert recovered.get(kept.request_id).response() == kept.response()
    assert recovered.get(kept.request_id).root == kept.request_id
    for old in (key, remove_key):
        try:
            recovered.submit(turn, old, provider, 5)
        except HTTPException as error:
            assert error.status_code == 409
        else:
            raise AssertionError("Deleted conversation resurrected")
    clear_key = str(uuid4())
    recovered.clear(clear_key)
    cleared = restored(owner)
    assert not cleared.records and cleared.consent
    try:
        cleared.submit(turn, key, provider, 5)
    except HTTPException as error:
        assert error.status_code == 409
    else:
        raise AssertionError("Deleted turn resurrected")
    third = cleared.submit(turn, str(uuid4()), provider, 5)
    await third.ready.wait()
    cleared.clear(clear_key)
    assert len(restored(owner).records) == 1
    cleared.revoke(str(uuid4()))
    denied = restored(owner)
    assert not denied.records and not denied.consent
    other.revoke(str(uuid4()))
    print(json.dumps({"db": "MySQL", "provider": "synthetic transport", "restored": 2,
                      "deletedWithBranches": 3, "retainedAfterRestart": 1, "replayedAfterRestart": True,
                      "ownerIsolation": True, "staleWriterDenied": True, "clear": True, "revoke": True}))


if __name__ == "__main__":
    asyncio.run(check())
