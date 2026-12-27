"""Serialize Windows llama.cpp launches and refuse a second copy of an in-use GGUF."""
import ctypes
import json
import os
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path

BLOCKED = "Local model in use or identity unavailable. No model was started."
_LOCK = r"Global\PhraseStar.LocalGgufLaunch.v1"

# Parse only the two runners' arguments inside PowerShell. Never return raw command lines,
# credentials, process identifiers or other arguments, including on malformed input.
_QUERY = """Get-CimInstance -Query "SELECT CommandLine FROM Win32_Process WHERE Name='llama-server.exe' OR Name='llama-cli.exe'" """
_INSPECT = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class RunnerArguments {
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr CommandLineToArgvW(string line, out int count);
    [DllImport("kernel32.dll")]
    static extern IntPtr LocalFree(IntPtr p);
    public static string Model(string line) {
        if (String.IsNullOrWhiteSpace(line)) throw new ArgumentException();
        int count;
        IntPtr p = CommandLineToArgvW(line, out count);
        if (p == IntPtr.Zero) throw new ArgumentException();
        string model = null;
        try {
            for (int i = 1; i < count; i++) {
                string arg = Marshal.PtrToStringUni(Marshal.ReadIntPtr(p, i * IntPtr.Size));
                if (arg == "-m" || arg == "--model") {
                    if (model != null || ++i >= count) throw new ArgumentException();
                    model = Marshal.PtrToStringUni(Marshal.ReadIntPtr(p, i * IntPtr.Size));
                } else if (arg.StartsWith("--model=") || arg.StartsWith("-m=")) {
                    if (model != null) throw new ArgumentException();
                    model = arg.Substring(arg.IndexOf('=') + 1);
                }
            }
            if (String.IsNullOrWhiteSpace(model)) throw new ArgumentException();
            return model;
        } finally { LocalFree(p); }
    }
}
'@
$models = @(foreach ($runner in (__QUERY__)) { [RunnerArguments]::Model($runner.CommandLine) })
[Console]::Write((ConvertTo-Json -Compress -InputObject $models))
"""


def _models() -> list[Path]:
    shell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    result = subprocess.run(
        [str(shell), "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", _INSPECT.replace("__QUERY__", _QUERY)],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW, timeout=15, check=True,
    )
    paths = json.loads(result.stdout.decode("utf-8"))
    if not isinstance(paths, list) or not all(isinstance(item, str) for item in paths):
        raise ValueError
    return [Path(item) for item in paths]


def runner_environment() -> dict[str, str]:
    return {k: v for k, v in os.environ.items() if k.upper() in {
        "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "PATH", "CUDA_PATH", "HOME", "USERPROFILE",
        "APPDATA", "LOCALAPPDATA", "SYSTEMDRIVE",
    }}


def _local(path: Path) -> Path:
    if not path.is_absolute() or str(path).startswith(("//", "\\\\")):
        raise ValueError
    if sys.platform == "win32" and ctypes.windll.kernel32.GetDriveTypeW(path.anchor) not in (2, 3):
        raise ValueError
    return path


def _model(path: Path) -> Path:
    path = _local(_local(path).resolve(strict=True))
    if not path.is_file() or path.suffix.lower() != ".gguf":
        raise ValueError
    return path


def _same_weights(target: Path, active: Path) -> bool:
    if target.samefile(active):
        return True
    if target.stat().st_size != active.stat().st_size:
        return False
    # Exact comparison detects renamed copies. Equal length alone says nothing about the
    # weights. Most unrelated files differ within the first block.
    with target.open("rb") as left, active.open("rb") as right:
        while True:
            block = left.read(1024 * 1024)
            if block != right.read(1024 * 1024):
                return False
            if not block:
                return True


@contextmanager
def _launch_lock():
    # One atomic, non-inheritable kernel object covers all paths and aliases until Popen.
    # Windows releases it on the last handle close, including after an interrupted check.
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    create = kernel.CreateMutexW
    create.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_wchar_p]
    create.restype = ctypes.c_void_p
    kernel.CloseHandle.argtypes = [ctypes.c_void_p]
    handle = create(None, False, _LOCK)
    if not handle:
        raise RuntimeError(BLOCKED)
    try:
        if ctypes.get_last_error() == 183:  # ERROR_ALREADY_EXISTS
            raise RuntimeError(BLOCKED)
        yield
    finally:
        kernel.CloseHandle(handle)


@contextmanager
def reserve(model: Path):
    if sys.platform != "win32":
        yield
        return
    with _launch_lock():
        if in_use(model):
            raise RuntimeError(BLOCKED)
        yield


def in_use(model: Path) -> bool:
    """The same check powers cold start and the live, read-only duplicate-load assertion."""
    try:
        target = _model(model)
        return any(_same_weights(target, _model(path)) for path in _models())
    except (ValueError, OSError, KeyError, RuntimeError, subprocess.SubprocessError):
        pass
    # A failed query must prevent startup but cannot count as proof of a duplicate.
    raise RuntimeError(BLOCKED)


def main(args: list[str]) -> int:
    """Only allow a preflight or the fixed, single-turn offline grammar runner."""
    model = Path(os.environ["LOCAL_REVIEW_GGUF"])
    with reserve(model):
        if args == ["--check"]:
            return 0
        if len(args) != 3 or args[0] != "--grammar":
            raise ValueError
        cli = _local(Path(os.environ["LOCAL_REVIEW_CLI"]))
        prompt = _local(Path(args[2]))
        if (cli.name.lower() != "llama-cli.exe" or not 1 <= int(args[1]) <= 30
                or prompt.name != "items.txt" or not prompt.parent.name.startswith("local-grammar-")):
            raise ValueError
        process = subprocess.Popen([
            str(cli), "--offline", "--model", str(model), "--single-turn", "--no-mmproj", "--no-warmup",
            "--ctx-size", "4096", "--threads", "6", "--threads-batch", "8", "--fit", "off",
            "--n-gpu-layers", "all", "--cpu-moe", "--reasoning", "off", "--temp", "0", "--color", "off",
            "--no-display-prompt", "--simple-io", "-n", str(int(args[1]) * 6 + 50), "-f", str(prompt),
        ], stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW,
            env=runner_environment())
    try:
        return process.wait(timeout=150)
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Exception:
        sys.exit(2)
