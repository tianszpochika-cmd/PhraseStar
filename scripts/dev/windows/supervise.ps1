# Own a fresh, unnamed job. Never discover or terminate a process by port, PID file or image name.
# When the supervisor exits (including a crash), Windows closes its sole job handle and reaps
# exactly the node runner, Maven/Java, package manager and dev-server descendants of this launch.
param(
    [Parameter(Mandatory)][guid] $Session,
    [Parameter(Mandatory)][ValidateSet('start','bootstrap')][string] $Mode
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path
Set-Location -LiteralPath $root
$runtime = Join-Path $root '.runtime\windows-local'
$sessionDir = Join-Path $runtime $Session.ToString()
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class PhraseStarLocalJob {
    [StructLayout(LayoutKind.Sequential)]
    struct Limits {
        public long processTime, jobTime;
        public uint flags;
        public UIntPtr minMemory, maxMemory;
        public uint active;
        public UIntPtr affinity;
        public uint priority, scheduling;
        public ulong readOps, writeOps, otherOps, readBytes, writeBytes, otherBytes;
        public UIntPtr processLimit, jobLimit, processPeak, jobPeak;
    }
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits limits, int size);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")]
    static extern IntPtr GetCurrentProcess();
    public static void Attach() {
        const uint KILL_ON_JOB_CLOSE = 0x2000;
        const int EXTENDED_LIMIT_INFORMATION = 9;
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        var limits = new Limits { flags = KILL_ON_JOB_CLOSE };
        if (job == IntPtr.Zero ||
            !SetInformationJobObject(job, EXTENDED_LIMIT_INFORMATION, ref limits, Marshal.SizeOf(limits)) ||
            !AssignProcessToJobObject(job, GetCurrentProcess()))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        // This process intentionally owns the handle for its entire lifetime.
    }
}
'@
[PhraseStarLocalJob]::Attach()
# The open handle serializes supervisors and releases automatically on exit.
$owner = [IO.File]::Open((Join-Path $runtime 'active'), 'OpenOrCreate', 'Write', 'Read')
try {
    $bytes = [Text.Encoding]::ASCII.GetBytes($Session.ToString())
    $owner.SetLength(0)
    $owner.Write($bytes, 0, $bytes.Length)
    $owner.Flush()
    $env:PHRASESTAR_WINDOWS_JOB = $Session.ToString()
    & node.exe scripts/dev/windows/worker.mjs $Session.ToString() $Mode
    exit $LASTEXITCODE
} finally {
    $owner.Dispose()
    [IO.File]::WriteAllText((Join-Path $sessionDir 'done'), $Session.ToString())
}
