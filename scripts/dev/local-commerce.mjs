// L41-L43. Run the real commerce application layer with in-memory ports and its sandbox
// fixture. No shared service, build target, network listener or production payment config.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../../services/commerce-service/', import.meta.url));
const parent = fs.realpathSync(os.tmpdir());
const out = fs.mkdtempSync(path.join(parent, 'phrasestar-commerce-'));
function run(tool, args) {
  const result = spawnSync(tool, args, { cwd, stdio: 'inherit', windowsHide: true, timeout: 90_000 });
  if (result.error || result.status !== 0) throw new Error(tool + ' failed; use the registered JDK 25');
}

try {
  run('javac', ['--release', '25', '-encoding', 'UTF-8', '-proc:none', '-d', out,
    '--source-path', ['src/main/java', 'src/test/java'].join(path.delimiter),
    'src/test/java/com/englishflow/commerce/LocalCommerceLab.java']);
  run('java', ['-cp', out, 'com.englishflow.commerce.LocalCommerceLab']);
} finally {
  if (path.dirname(fs.realpathSync(out)) === parent && path.basename(out).startsWith('phrasestar-commerce-')) {
    fs.rmSync(out, { recursive: true, maxRetries: 3 });
  }
}
