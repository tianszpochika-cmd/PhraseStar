import assert from 'node:assert/strict';
import test from 'node:test';
import { discoverGatedClasses } from '../runtime/run-gated-db-tests.mjs';
import { jdbcGroups, plan, resultsOf, suites } from './isolated-mysql-suites.mjs';

test('L18 discovery maps every gated JDBC class to loopback inside the isolated network', () => {
  const actual = [...suites().values()].flat().map(c=>c.name).sort();
  const expected = discoverGatedClasses()
    .filter(c=>!['LocalMailpitDeliveryTest','LocalCourseReplayTest'].includes(c.name)).map(c=>c.name).sort();
  assert.deepEqual(actual,expected);
  assert.ok(actual.includes('SocialLocalRealReportMySqlTest'));
  for (const [service,classes] of suites()) {
    const { env, schemas } = plan(classes,'synthetic');
    assert(Object.keys(env).length>0,service);
    for (const [key,value] of Object.entries(env)) {
      if (key.endsWith('_URL')) assert.match(value,/^jdbc:mysql:\/\/127\.0\.0\.1:13306\//);
      else if (key.endsWith('_SCHEMA')) assert(schemas.has(value));
      else if (key.endsWith('_PASSWORD')) assert.equal(value,'synthetic');
      else assert.equal(value,'root');
    }
  }
});

test('L18 incomplete, skipped, failed or non-zero Maven output cannot pass', () => {
  const classes=[{name:'FirstTest'},{name:'SecondTest'}];
  const one='[INFO] Tests run: 2, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 0.21 s -- in lab.FirstTest\n';
  const both=one+one.replace('FirstTest','SecondTest');
  const ok=resultsOf(both,classes,0);
  assert.equal(ok.passed,true);
  assert.equal(ok.tests,4);
  for (const log of [one,'',both.replace('Skipped: 0','Skipped: 1'),both.replace('Errors: 0','Errors: 1'),
    both.replace('Failures: 0','Failures: 1'),both.replace('run: 2','run: 0')]) {
    assert.equal(resultsOf(log,classes,0).passed,false);
  }
  assert.equal(resultsOf(both,classes,1).passed,false);
});

test('L18 IAM and archive gates have distinct fresh schemas, no real runtime inputs', () => {
  const first=plan(suites().get('learning'),'one').env;
  const second=plan(suites().get('learning'),'two').env;
  assert.match(first.LEARNING_ARCHIVE_TEST_SCHEMA,/^learning_archive_test_[a-f0-9]{16}$/);
  assert.notEqual(first.LEARNING_ARCHIVE_TEST_SCHEMA,second.LEARNING_ARCHIVE_TEST_SCHEMA);
  assert.match(first.LEARNING_CURRICULUM_TEST_SCHEMA,/^learning_curriculum_test_[a-f0-9]{16}$/);
  const iam=plan(suites().get('iam'),'test').env;
  assert.match(iam.IAM_V13_TEST_SCHEMA,/^iam_v13_test_[a-f0-9]{16}$/);
  assert.ok(iam.IAM_V13_TEST_JDBC_URL.includes('/'+iam.IAM_V13_TEST_SCHEMA+'?'));
  assert.notEqual(iam.IAM_V13_TEST_JDBC_URL,iam.IAM_JDBC_URL);
});

test('L18 both historical content URL conventions are exercised without altering the tests', () => {
  const all=suites().get('content');
  const split=jdbcGroups(all);
  assert.deepEqual(split.flatMap(group=>group.rows.map(row=>row.name)).sort(),all.map(row=>row.name).sort());
  assert.ok(split[0].rows.some(row=>row.name==='B9GradableDraftMySqlTest'));
  assert.equal(plan(split[0].rows,'demo').env.CONTENT_FLYWAY_TEST_ADMIN_URL,'jdbc:mysql://127.0.0.1:13306/');
  assert.match(split[1].values.CONTENT_FLYWAY_TEST_ADMIN_URL,/\/\?/);
});
