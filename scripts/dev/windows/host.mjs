import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { local, root, safeDirectory } from './local.mjs';

const [session, mode] = process.argv.slice(2);
if (!/^[a-f0-9-]{36}$/.test(session) || !['bootstrap', 'start'].includes(mode)) process.exit(2);
const dir = path.join(local, session);
safeDirectory(dir);
const fd = fs.openSync(path.join(dir, 'supervisor.log'), 'wx', 0o600);
try {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
    path.join(root, 'scripts/dev/windows/supervise.ps1'), '-Session', session, '-Mode', mode],
    { cwd: root, stdio: ['ignore', fd, fd], windowsHide: true });
  process.exitCode = result.status ?? 1;
} finally {
  fs.closeSync(fd);
}
