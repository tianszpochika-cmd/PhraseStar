"""Optional dev-proxy handoff, private for this process and this checkout only."""
import json
import asyncio
import os
import re
import secrets
import subprocess
import time
from contextlib import contextmanager

from .contract import QWEN, ROOT

DIRECTORY = ROOT / ".runtime/phase2-ui"
CONTROL = DIRECTORY / "control.json"


def state():
    if not CONTROL.exists():
        return {"state": "stopped"}
    if CONTROL.resolve() != CONTROL.absolute() or CONTROL.stat().st_size > 512:
        raise RuntimeError("Invalid control path")
    info = json.loads(CONTROL.read_text("utf-8"))
    if (len(info["instance"]) != 32 or not info["instance"].isalnum()
            or time.time() - CONTROL.stat().st_mtime > 15):
        raise RuntimeError("Unconfirmed experiment ownership")
    return info


def probe(instance):
    """Ask the existing supervisor to check its own authenticated worker, without sharing its key."""
    path = DIRECTORY / ("probe-" + instance)
    nonce = secrets.token_hex(16).encode("ascii")
    with path.open("xb") as handle:
        handle.write(nonce)
        identity = os.fstat(handle.fileno())
    try:
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline and os.path.samestat(identity, path.lstat()):
            with path.open("rb") as response:
                reply = response.read(36)
            if reply == nonce + b"OK" and state().get("instance") == instance:
                return
            if reply != nonce:
                break
            time.sleep(0.1)
        raise RuntimeError("Managed model did not confirm readiness")
    finally:
        if path.exists() and os.path.samestat(identity, path.lstat()):
            path.unlink()


async def respond_to_probe(path, health):
    if not path.exists():
        return
    try:
        status = path.lstat()
        if path.is_symlink() or not path.is_file() or status.st_nlink != 1 or status.st_size != 32:
            return
        with path.open("r+b") as handle:
            if not os.path.samestat(status, os.fstat(handle.fileno())) or not re.fullmatch(b"[a-f0-9]{32}", handle.read(33)):
                return
            try:
                async with asyncio.timeout(4):
                    await health()
                answer = b"OK"
            except Exception:
                answer = b"NO"
            handle.write(answer)
    except OSError:
        # The caller can leave while a probe is pending. Do not kill the serving loop.
        return


def control(stop=False, *, verify=False):
    info = state()
    if verify and info["state"] == "running":
        if info.get("prompt_version") != QWEN["prompt_version"]:
            raise RuntimeError("Managed prompt version differs; request a controlled restart")
        if bool(info.get("benchmark")) != (os.environ.get("PHRASESTAR_LOCAL_AI_BENCHMARK") == "1"):
            raise RuntimeError("Managed review mode differs; request a controlled restart")
        probe(info["instance"])
    if stop and info["state"] == "running":
        marker = DIRECTORY / ("stop-" + info["instance"])
        if not marker.exists():
            with marker.open("x", encoding="ascii") as handle:
                handle.write(info["instance"])
        deadline = time.monotonic() + 75
        sessions = DIRECTORY / "sessions.json"
        while (CONTROL.exists() or sessions.exists()) and time.monotonic() < deadline:
            time.sleep(0.25)
        if CONTROL.exists() or sessions.exists():
            raise RuntimeError("Shutdown not confirmed")
        info = state()
    print(json.dumps({"state": info["state"], "persistent": info.get("persistent", False),
                      "benchmark": bool(info.get("benchmark"))}))


async def monitor(server, persistent, health):
    instance = secrets.token_hex(16)
    marker = DIRECTORY / ("stop-" + instance)
    check = DIRECTORY / ("probe-" + instance)
    while not server.started:
        await asyncio.sleep(0.1)
    data = json.dumps({"instance": instance, "state": "running", "persistent": persistent,
                       "benchmark": os.environ.get("PHRASESTAR_LOCAL_AI_BENCHMARK") == "1",
                       "prompt_version": QWEN["prompt_version"]})
    with CONTROL.open("x", encoding="utf-8") as handle:
        handle.write(data)
    try:
        while True:
            os.utime(CONTROL)
            if marker.is_file() and marker.read_text("ascii") == instance:
                server.should_exit = True
            elif not server.should_exit:
                await respond_to_probe(check, health)
            await asyncio.sleep(0.25)
    finally:
        if marker.is_file() and marker.read_text("ascii") == instance:
            marker.unlink()
        if CONTROL.is_file() and CONTROL.read_text("utf-8") == data:
            CONTROL.unlink()


@contextmanager
def ui_sessions():
    directory = DIRECTORY
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if directory.resolve() != directory.absolute():
        raise RuntimeError("Expected local private directory")
    # Reuse the checkout's Windows SID and POSIX permission implementation.
    subprocess.run(["node", "--input-type=module", "-e",
                    "import {secureLocalDirectory} from './scripts/dev/windows/local.mjs';"
                    "secureLocalDirectory(process.argv[1]);", str(directory)],
                   cwd=ROOT, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    credentials = {name: secrets.token_urlsafe(32) for name in ("alpha", "beta", "editor")}
    if CONTROL.exists():
        raise RuntimeError("Unexpected experiment owner")
    path = directory / "sessions.json"
    encoded = json.dumps(credentials)
    # No overwrite if another experiment owns the path.
    with path.open("x", encoding="utf-8") as target:
        target.write(encoded)
        identity = os.fstat(target.fileno())
    try:
        yield credentials
    finally:
        if path.exists() and os.path.samestat(identity, path.lstat()) and path.read_text("utf-8") == encoded:
            path.unlink()
