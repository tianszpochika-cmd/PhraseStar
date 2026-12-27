// L13 · R1-050/051. Real loopback owners and a named synthetic learner only.
// The two deliberate wrong answers exercise the pinned P1_PLACEMENT_V1 fixture (content V28).
import { randomUUID } from 'node:crypto';
import { localClient } from './local-learner.mjs';

const [name = 'learner45', ...flags] = process.argv.slice(2);
const complete = flags.includes('--complete');
const client = localClient();
const { call } = client;
const summary = { created: 0, checked: 0, completed: false };
let stage = 'login';

function check(ok, message) {
  if (!ok) throw new Error(message);
}

async function readBook(withAvailability = true) {
  const book = await call('GET', '/mastery/mistakes?contentLocale=en-US'
    + (withAvailability ? '&includeRepairAvailability=true' : ''));
  check(Array.isArray(book?.items), 'Expected a mistake list');
  return book.items;
}

async function submit(session, item, optionId, key) {
  check(session?.sessionId && item?.options?.some(option => option.optionId === optionId), 'Unexpected practice item');
  return call('POST', '/assessment/sessions/' + encodeURIComponent(session.sessionId) + '/attempts', {
    expectedStateVersion: session.stateVersion,
    submissionId: 'sub_' + key,
    items: [{ itemId: item.itemId, sequence: 0, response: { responseType: 'CHOICE', selectedOptionIds: [optionId] } }],
  }, [200, 201], key);
}

async function createMistake(itemId, optionId) {
  const key = randomUUID();
  const session = await call('POST', '/assessment/sessions', {
    contentCode: 'p1.placement.v1', contentVersionId: 266100, mode: 'PRACTICE',
    itemIds: [String(itemId)], clientSessionRef: key,
  }, [200, 201], key);
  check(session?.items?.length === 1 && Number(session.items[0].itemId) === itemId, 'Unrelated active practice, use a separate fixture');
  const result = await submit(session, session.items[0], optionId, randomUUID());
  check(result?.scoreBucket === 'ZERO', 'Expected one wrong answer');
  summary.created++;
}

try {
  check(flags.every(flag => flag === '--complete'), 'Unknown option');
  await client.start(name);
  await client.qualify();
  stage = 'prepare mistakes';
  const before = await readBook(false);
  for (const [id, choice] of [[266001, 'c'], [266004, 'a']]) {
    if (!before.some(item => Number(item.itemId) === id)) await createMistake(id, choice);
  }
  stage = 'read availability';
  const legacy = await readBook(false);
  const book = await readBook();
  const repeated = await readBook();
  for (const [itemId, expected] of [[266001, 'NO_VARIANT'], [266004, 'AVAILABLE']]) {
    const matches = book.filter(item => Number(item.itemId) === itemId);
    check(matches.length === 1, 'Missing or duplicated mistake');
    const row = matches[0];
    const original = legacy.find(item => item.mistakeId === row.mistakeId);
    check(repeated.find(item => item.mistakeId === row.mistakeId)?.variantStatus === row.variantStatus,
      'Repeated read changed availability');
    summary.checked++;
    if (expected === 'AVAILABLE' && row.variantStatus === 'PASSED') {
      check(original?.variantStatus === 'PASSED' && row.mistakeStatus === 'MASTERED', 'Repair was not reflected on both reads');
      summary.completed = true;
      continue;
    }
    check(original?.variantStatus === 'CHECK_PUBLISHED', 'Legacy response changed');
    check(row.variantStatus === expected, 'Unexpected availability for ' + itemId);
    const repair = '/learning/practice/repair/' + encodeURIComponent(row.mistakeId);
    if (expected === 'NO_VARIANT') {
      stage = 'deny missing variant';
      await call('POST', repair + '/open', {}, [404]);
    } else if (complete) {
      stage = 'open distinct variant';
      const assignment = await call('POST', repair + '/open', {});
      check(Number(assignment?.question?.itemId) === 266005, 'A distinct published question is required');
      if (!assignment.assessed) {
        const result = await submit(assignment, assignment.question, 'b', randomUUID());
        check(result?.scoreBucket === 'FULL', 'Expected a correct repair');
      }
      stage = 'complete repair';
      const key = randomUUID();
      for (let replay = 0; replay < 2; replay++) {
        const receipt = await call('POST', repair + '/complete', assignment.completion, [200], key);
        check(receipt?.status === 'PASSED', 'Missing or inconsistent repair receipt');
      }
      const saved = (await readBook()).find(item => item.mistakeId === row.mistakeId);
      check(saved?.mistakeStatus === 'MASTERED' && saved.variantStatus === 'PASSED', 'Repair not reflected in list');
      summary.completed = true;
    }
  }
  stage = 'logout';
  await client.finish();
  console.log(JSON.stringify({ result: 'PASS', ...summary }));
} catch (error) {
  console.error(JSON.stringify({ result: 'FAIL', stage, ...summary, status: client.calls.at(-1)?.status,
    reason: error.message.startsWith('GET ') || error.message.startsWith('POST ') ? 'Unexpected HTTP status' : error.message }));
  process.exitCode = 1;
} finally {
  await client.finish();
}
