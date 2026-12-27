"""Offline guard tests. No process inventory, live service, real runner or weights required."""
import asyncio
import json
import os
from pathlib import Path
import subprocess
import sys
from unittest.mock import AsyncMock, Mock
from contextlib import nullcontext
from uuid import uuid4

import pytest

from local_lab import model_guard as guard
from local_lab import ui_sessions, worker

windows = pytest.mark.skipif(sys.platform != "win32", reason="Windows kernel and argv")


@pytest.fixture
def model(tmp_path, monkeypatch):
    path = tmp_path / "Qwen4-35B-A3B-Q4_K_M.gguf"
    path.write_bytes(b"x" * (1024 * 1024) + b"0")
    monkeypatch.setenv("LOCAL_REVIEW_GGUF", str(path))
    monkeypatch.setenv("LOCAL_QWEN_SERVER", str(tmp_path / "llama-server.exe"))
    (tmp_path / "llama-server.exe").touch()
    monkeypatch.delenv("PHRASESTAR_QWEN_KEY", raising=False)
    monkeypatch.setattr(guard, "_LOCK", "Local\\PhraseStar.Test." + uuid4().hex)
    monkeypatch.setattr(guard, "_QUERY", "@()")
    return path


def test_file_identity_including_links_and_renamed_copy(model):
    link = model.with_name("linked.gguf")
    link.hardlink_to(model)
    assert guard._same_weights(model, link)
    other = model.with_name("other.gguf")
    other.write_bytes(model.read_bytes())
    assert guard._same_weights(model, other)
    other.write_bytes(other.read_bytes()[:-1] + b"1")
    assert not guard._same_weights(model, other)
    other.write_bytes(b"small")
    assert not guard._same_weights(model, other)


@windows
def test_windows_argument_parser_only_yields_weight_paths(monkeypatch, model):
    # Replace the complete CIM source with invented records before starting the parser.
    assert guard._models() == []
    commands = [
        r'"C:\Other Folder\llama-server.exe" --port 12345 -m "C:\权重 目录\file.gguf" --api-key fake',
        r'llama-cli.exe --model="D:\Model Files\second.gguf" -f "other path"',
        r'llama-server.exe --model C:\path\third.gguf --alias other',
        r'llama-cli.exe -m=C:\path\fourth.gguf',
    ]
    monkeypatch.setenv("TEST_COMMANDS", json.dumps([{"CommandLine": c} for c in commands]))
    monkeypatch.setattr(guard, "_QUERY", "ConvertFrom-Json -InputObject $env:TEST_COMMANDS")
    assert guard._models() == [
        Path(r"C:\权重 目录\file.gguf"), Path(r"D:\Model Files\second.gguf"),
        Path(r"C:\path\third.gguf"), Path(r"C:\path\fourth.gguf"),
    ]
    for bad in ("llama-cli.exe --api-key fake", "llama-server.exe -m a --model=b", None):
        monkeypatch.setenv("TEST_COMMANDS", json.dumps([{"CommandLine": bad}]))
        with pytest.raises(RuntimeError, match="identity unavailable") as failure:
            guard.main(["--check"])
        assert str(failure.value) == guard.BLOCKED and failure.value.__context__ is None


@windows
def test_interlock_held_across_check_and_child_creation(model, monkeypatch):
    monkeypatch.setattr(guard, "_models", lambda: [])
    with guard.reserve(model):
        with pytest.raises(RuntimeError, match="identity unavailable"):
            guard.main(["--check"])
    assert guard.main(["--check"]) == 0


@windows
def test_preflight_fails_closed_and_unrelated_files_allowed(model, monkeypatch):
    other = model.with_name("other.gguf")
    other.write_bytes(b"z" * model.stat().st_size)
    monkeypatch.setattr(guard, "_models", lambda: [other])
    assert guard.main(["--check"]) == 0
    alias = model.with_name("renamed.gguf")
    alias.write_bytes(model.read_bytes())
    monkeypatch.setattr(guard, "_models", lambda: [other, alias])
    assert guard.in_use(model) is True
    for path in [model, Path(str(model).upper()), alias, Path("unknown.gguf"),
                 model.with_name("missing.gguf"), Path(r"\\test-invalid\share\other.gguf")]:
        monkeypatch.setattr(guard, "_models", lambda: [path])
        with pytest.raises(RuntimeError, match="identity unavailable"):
            guard.main(["--check"])
    monkeypatch.setattr(guard, "_models", Mock(side_effect=PermissionError("sensitive")))
    with pytest.raises(RuntimeError) as failure:
        guard.main(["--check"])
    assert str(failure.value) == guard.BLOCKED and failure.value.__context__ is None


async def use_worker():
    async with worker.worker():
        pass


@windows
def test_both_launchers_block_before_socket_or_spawn(model, monkeypatch):
    monkeypatch.setattr(guard, "_models", lambda: [model])
    create = Mock(side_effect=AssertionError("unexpected child"))
    monkeypatch.setattr(subprocess, "Popen", create)
    with pytest.raises(RuntimeError, match="identity unavailable"):
        asyncio.run(use_worker())
    with pytest.raises(RuntimeError, match="identity unavailable"):
        guard.main(["--grammar", "1", "items.txt"])
    create.assert_not_called()


def test_authenticated_reuse_never_opens_a_second_model(monkeypatch):
    monkeypatch.setenv("PHRASESTAR_QWEN_KEY", "x" * 32)
    monkeypatch.setattr(worker, "reserve", Mock(side_effect=AssertionError("unexpected launch")))
    ready = AsyncMock()
    monkeypatch.setattr(worker, "ready", ready)
    asyncio.run(use_worker())
    ready.assert_awaited_once_with("x" * 32, None)
    assert "PHRASESTAR_QWEN_KEY" not in os.environ


def test_supervisor_rechecks_owner_before_reuse_without_restarting(tmp_path, monkeypatch):
    monkeypatch.setattr(ui_sessions, "DIRECTORY", tmp_path)
    monkeypatch.setattr(ui_sessions, "CONTROL", tmp_path / "control.json")

    async def check():
        health = AsyncMock()
        server = Mock(started=True, should_exit=False)
        task = asyncio.create_task(ui_sessions.monitor(server, True, health))
        try:
            await asyncio.sleep(0)
            initial = ui_sessions.state()
            assert initial["state"] == "running" and initial["persistent"]
            await asyncio.to_thread(ui_sessions.probe, initial["instance"])
            health.assert_awaited_once()
            assert not list(tmp_path.glob("probe-*"))
            health.side_effect = RuntimeError("private worker reason")
            with pytest.raises(RuntimeError, match="did not confirm readiness") as failure:
                await asyncio.to_thread(ui_sessions.probe, initial["instance"])
            assert "private" not in str(failure.value)
            assert not server.should_exit and ui_sessions.state() == initial
            assert not list(tmp_path.glob("probe-*"))
        finally:
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
        assert ui_sessions.state() == {"state": "stopped"}

    asyncio.run(check())


def test_probe_never_contacts_a_borrowed_model(monkeypatch):
    monkeypatch.setenv("PHRASESTAR_QWEN_KEY", "x" * 32)
    ready = AsyncMock()
    monkeypatch.setattr(worker, "ready", ready)

    async def check():
        async with worker.worker() as provider:
            with pytest.raises(RuntimeError, match="No owned worker"):
                await provider.health()

    asyncio.run(check())
    ready.assert_awaited_once_with("x" * 32, None)


def test_reuse_rejects_another_prompt_version_before_contact(monkeypatch):
    monkeypatch.setattr(ui_sessions, "state", lambda: {"state": "running", "prompt_version": "stale"})
    monkeypatch.setattr(ui_sessions, "probe", Mock(side_effect=AssertionError("unexpected health call")))
    with pytest.raises(RuntimeError, match="prompt version differs"):
        ui_sessions.control(verify=True)


@windows
def test_cold_start_guard_runs_before_child_and_cleanup_is_local(model, monkeypatch):
    monkeypatch.setattr(guard, "_models", lambda: [])
    monkeypatch.setenv("PHRASESTAR_FIXTURE_ALPHA", "not-in-child")
    socket = Mock()
    monkeypatch.setattr(worker, "socket", Mock(socket=lambda: nullcontext(socket)))
    proc = Mock()
    proc.poll.return_value = None

    def start(command, **kwargs):
        with pytest.raises(RuntimeError, match="identity unavailable"):
            guard.main(["--check"])
        socket.bind.assert_called_once_with((worker.HOST, worker.WORKER_PORT))
        assert command[1:4] == ["--offline", "--model", str(model)]
        assert "LLAMA_API_KEY" in kwargs["env"] and "PHRASESTAR_FIXTURE_ALPHA" not in kwargs["env"]
        return proc

    ready = AsyncMock(side_effect=RuntimeError("simulated startup failure"))
    monkeypatch.setattr(subprocess, "Popen", start)
    monkeypatch.setattr(worker, "ready", ready)
    with pytest.raises(RuntimeError, match="simulated startup failure"):
        asyncio.run(use_worker())
    proc.terminate.assert_called_once()
    proc.wait.assert_called_once_with(timeout=10)
    assert guard.main(["--check"]) == 0


@windows
def test_cli_timeout_cleans_up_its_own_child(model, monkeypatch):
    monkeypatch.setenv("LOCAL_REVIEW_CLI", str(model.with_name("llama-cli.exe")))
    monkeypatch.setattr(guard, "_models", lambda: [])
    process = Mock()
    process.wait.side_effect = [subprocess.TimeoutExpired("dummy", 150), 1]
    process.poll.return_value = None
    prompt = model.parent / "local-grammar-qa/items.txt"
    create = Mock(return_value=process)
    monkeypatch.setattr(subprocess, "Popen", create)
    with pytest.raises(subprocess.TimeoutExpired):
        guard.main(["--grammar", "30", str(prompt)])
    assert create.call_args.args[0][1:4] == ["--offline", "--model", str(model)]
    assert create.call_args.args[0][-4:] == ["-n", "230", "-f", str(prompt)]
    process.kill.assert_called_once()
