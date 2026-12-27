import { spawnSync } from 'node:child_process';

// Never interpolate the word into PowerShell. Probe mode synthesizes to a null sink.
const speech = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $voice = $speaker.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'en' } | Select-Object -First 1
  if (!$voice) { exit 2 }
  $speaker.SelectVoice($voice.VoiceInfo.Name)
  if ($env:COURSE_TRIAL_QUIET -eq 'yes') { $speaker.SetOutputToNull() }
  $speaker.Speak($env:COURSE_TRIAL_TERM)
  Write-Output 'SPOKEN'
} finally { $speaker.Dispose() }
`;

export function speak(term, { platform = process.platform, run = spawnSync, quiet = false } = {}) {
  if (!/^[a-z]{1,64}$/u.test(term)) return 'UNKNOWN';
  if (platform !== 'win32') return 'UNAVAILABLE';
  const processResult = run('powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', speech],
    {
      windowsHide: true, timeout: 12000, encoding: 'utf8',
      env: { ...process.env, COURSE_TRIAL_TERM: term, COURSE_TRIAL_QUIET: quiet ? 'yes' : 'no' },
    });
  return processResult.status === 0 && processResult.stdout?.trim() === 'SPOKEN' ? 'SPOKEN' : 'UNAVAILABLE';
}
