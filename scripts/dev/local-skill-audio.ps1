# Single local, installed English voice. Only the companion script can prepare a validated row file.
param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[0-9a-f]{12}$')][string]$RunId,
  [Parameter(Mandatory=$true)][ValidatePattern('^(training|words)-[0-9a-f]{16}\.tsv$')][string]$InputName
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
[System.Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'BelowNormal'
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$out=Join-Path $root ('.runtime/local-skill-audio-'+$RunId)
$inputPath=Join-Path $out $InputName
foreach($item in @((Join-Path $root '.runtime'),$out,$inputPath)) {
    if ((Get-Item -LiteralPath $item -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link' }
}
$utf8=[Text.UTF8Encoding]::new($false)
$sha=[Security.Cryptography.SHA256]::Create()
function Get-SkillDigest([byte[]]$Bytes) {
    return ([BitConverter]::ToString($sha.ComputeHash($Bytes))).Replace('-','').ToLowerInvariant()
}
$voice=[System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
    $available=$voice.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'en-US' } | Select-Object -First 1
    if (!$available) { throw 'Local en-US speech synthesis is unavailable' }
    $voice.SelectVoice($available.VoiceInfo.Name)
    $voice.Rate=-1
    $format=[System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(22050,
        [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
        [System.Speech.AudioFormat.AudioChannel]::Mono)
    $count=0
    foreach ($line in [IO.File]::ReadLines($inputPath,$utf8)) {
        $fields=$line.Split([char]9)
        if ($fields.Length -ne 5) { throw 'Unexpected input shape' }
        $id,$kind,$ref,$hash,$english=$fields
        if ($id -cnotmatch '^[a-f0-9]{64}$' -or $kind -cnotmatch '^(WORD|REFERENCE|SOUND|PAIR|COURSE)$' -or
            $ref -cnotmatch '^[a-zA-Z0-9_.:-]{1,128}$' -or !$english.Trim() -or $english.Length -gt 1500 -or
            $hash -cne (Get-SkillDigest $utf8.GetBytes($english)) -or
            $id -cne (Get-SkillDigest $utf8.GetBytes("LOCAL_SKILL_AUDIO_V1|$kind|$ref|$hash"))) { throw 'Invalid source' }
        $target=Join-Path $out ($id+'.wav')
        if ([IO.File]::Exists($target)) { throw 'Existing WAV cannot be replaced' }
        $pcm=[IO.MemoryStream]::new()
        $wave=[IO.MemoryStream]::new()
        $writer=[IO.BinaryWriter]::new($wave)
        try {
            $voice.SetOutputToAudioStream($pcm,$format)
            $voice.Speak($english)
            $voice.SetOutputToNull()
            $bytes=$pcm.ToArray()
            if ($bytes.Length -lt 2206 -or $bytes.Length -gt 5292000 -or $bytes.Length%2 -ne 0) {throw 'Invalid PCM'}
            $writer.Write([Text.Encoding]::ASCII.GetBytes('RIFF'))
            $writer.Write([int](36+$bytes.Length))
            $writer.Write([Text.Encoding]::ASCII.GetBytes('WAVEfmt '))
            $writer.Write([int]16)
            $writer.Write([int16]1)
            $writer.Write([int16]1)
            $writer.Write([int]22050)
            $writer.Write([int]44100)
            $writer.Write([int16]2)
            $writer.Write([int16]16)
            $writer.Write([Text.Encoding]::ASCII.GetBytes('data'))
            $writer.Write([int]$bytes.Length)
            $writer.Write($bytes)
            $writer.Flush()
            $file=[IO.File]::Open($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
            try {
                $wave.Position=0
                $wave.CopyTo($file)
            } finally { $file.Dispose() }
            $count++
        } finally {
            $writer.Dispose()
            $pcm.Dispose()
            $wave.Dispose()
        }
    }
    Write-Output ("SAPI rendered "+$count)
} finally { $voice.Dispose(); $sha.Dispose() }
