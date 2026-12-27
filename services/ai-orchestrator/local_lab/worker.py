"""Optional local llama.cpp child. Never attach to an unknown listener or terminate another process."""
import asyncio
import os
import secrets
import socket
import subprocess
from contextlib import asynccontextmanager
from pathlib import Path

import httpx

from .contract import HOST, QWEN
from .model_guard import reserve, runner_environment
from .qwen import WORKER, WORKER_PORT, QwenProvider


def local_file(name: str, expected: str) -> Path:
    path = Path(os.environ.get(name, ""))
    names = {expected.lower()}
    if expected == "llama-server":
        names.add("llama-server.exe")
    if (not path.is_absolute() or str(path).startswith(("//", "\\\\")) or
            path.name.lower() not in names or not path.is_file()):
        raise ValueError("Set " + name + " to the local " + expected + " path")
    return path


async def ready(secret: str, process: subprocess.Popen | None):
    async with httpx.AsyncClient(base_url=WORKER, trust_env=False, follow_redirects=False, timeout=3) as client:
        async with asyncio.timeout(180 if process else 5):
            while True:
                if process is not None and process.poll() is not None:
                    raise RuntimeError("Local model worker exited during startup")
                try:
                    public = await client.get("/v1/models")
                    if public.status_code == 401:
                        response = await client.get("/v1/models", headers={"Authorization": "Bearer " + secret})
                        if response.status_code == 200 and [m["id"] for m in response.json()["data"]] == [QWEN["model"]]:
                            return
                        if response.status_code != 503:
                            raise RuntimeError("Worker credential or model mismatch")
                    elif public.status_code != 503:
                        raise RuntimeError("Refusing unauthenticated or unknown worker")
                except httpx.TransportError:
                    if process is None:
                        raise RuntimeError("No registered Qwen worker") from None
                await asyncio.sleep(0.5)


@asynccontextmanager
async def worker(*, batch=False):
    """Use an authenticated existing worker, or own one child until the enclosing lab exits."""
    secret = os.environ.pop("PHRASESTAR_QWEN_KEY", "")
    process = None
    if not secret:
        executable = local_file("LOCAL_QWEN_SERVER", "llama-server")
        model = local_file("LOCAL_REVIEW_GGUF", "Qwen4-35B-A3B-Q4_K_M.gguf")
        secret = secrets.token_urlsafe(32)
        env = runner_environment()
        env["LLAMA_API_KEY"] = secret
        command = [
            str(executable), "--offline", "--model", str(model), "--alias", QWEN["model"],
            "--host", HOST, "--port", str(WORKER_PORT), "--no-webui", "--no-slots", "--no-mmproj",
            "--ctx-size", "4096", "--threads", "3" if batch else "5",
            "--threads-batch", "3" if batch else "6", "--parallel", "1",
            "--cache-ram", "0", "--fit", "off", "--n-gpu-layers", "all", "--cpu-moe",
            "--reasoning", "off", "--log-disable",
        ]
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        if batch:
            flags |= getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)
        with reserve(model):
            with socket.socket() as probe:
                probe.bind((HOST, WORKER_PORT))
            process = subprocess.Popen(command, env=env, creationflags=flags, stdin=subprocess.DEVNULL,
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        async def owned_health():
            # Never probe a borrowed or terminated worker during a supervisor reuse check.
            if process is None or process.poll() is not None:
                raise RuntimeError("No owned worker")
            await ready(secret, process)

        provider = QwenProvider(secret, health=owned_health)
        await ready(secret, process)
        yield provider
    finally:
        if process is not None and process.poll() is None:
            process.terminate()
            try:
                await asyncio.to_thread(process.wait, timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                await asyncio.to_thread(process.wait)
