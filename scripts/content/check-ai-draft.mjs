// L39 fixture-only adapter. No provider, transcript, raw sample or owner action in the result.
import { validateFixtureDraft } from './local-curriculum-check.mjs';

try {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 512 * 1024) throw new Error('oversize');
    chunks.push(chunk);
  }
  const candidate = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/u, ''));
  console.log(JSON.stringify(validateFixtureDraft(candidate)));
} catch {
  console.log(JSON.stringify({ status: 'INVALID_DRAFT', allowsLearning: false }));
  process.exitCode = 1;
}
