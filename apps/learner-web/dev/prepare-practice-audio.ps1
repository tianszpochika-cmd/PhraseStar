# Windows PowerShell 5.1. The three original lines are rendered by an installed offline English voice.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
[string[]]$lines = Get-Content -LiteralPath "$root/packages/domain/src/local-practice/lines.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
    $voice = $synth.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'en' } | Select-Object -First 1
    if (!$voice) { throw 'An installed English speech voice is required.' }
    $synth.SelectVoice($voice.VoiceInfo.Name)
    $synth.Rate = -1
    $tracks = foreach ($line in $lines) {
        $stream = [IO.MemoryStream]::new()
        try {
            $synth.SetOutputToWaveStream($stream)
            $synth.Speak($line)
            $synth.SetOutputToNull()
            [Convert]::ToBase64String($stream.ToArray())
        } finally { $stream.Dispose() }
    }
    $dir = New-Item -Path "$root/.runtime/local-practice" -ItemType Directory -Force
    $file = Join-Path $dir.FullName 'local-listening.json'
    $pack = @{ version = 'local-listening-v1'; lines = $lines; tracks = $tracks }
    [IO.File]::WriteAllText($file, ($pack | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))
    Write-Output $file
} finally { $synth.Dispose() }
