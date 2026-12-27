// Explicit, offline test entry. Compiles the existing Java domain policies plus a test-only console.
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gameDeck } from './local-game-deck.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const service = path.join(root, 'services/gamification-service/src');
const sources = ['main', 'test'].map(set => path.join(service, set, 'java'));
const game = 'com.englishflow.gamification.local.LocalStudyGames';

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited ${result.status ?? result.signal}`);
}

const dir = mkdtempSync(path.join(tmpdir(), 'phrasestar-practice-'));
try {
  const runtime = path.join(root, '.runtime');
  const profiles = path.join(runtime, 'practice-games');
  for (const location of [runtime, profiles]) {
    mkdirSync(location, { recursive: true, mode: 0o700 });
    if (!lstatSync(location).isDirectory()) throw new Error('练习目录不能是链接');
  }
  const deck = path.join(dir, 'deck.tsv');
  writeFileSync(deck, gameDeck(), { flag: 'wx', mode: 0o600 });
  run('javac', ['--release', '25', '-encoding', 'UTF-8', '-sourcepath', sources.join(path.delimiter),
    '-d', dir, path.join(sources[1], game.replaceAll('.', '/') + '.java')]);
  run('java', ['-Dstdout.encoding=UTF-8', '-cp', dir, game, deck, profiles]);
} finally {
  // Isolated mkdtemp path owned by this process. Never walk the shared .runtime tree here.
  rmSync(dir, { recursive: true, force: true });
}
