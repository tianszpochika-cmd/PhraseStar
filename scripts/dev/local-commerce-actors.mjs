// Provision only fixed, isolated local fixtures. No global administrative role, external provider or real funds.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localClient } from './local-learner.mjs';
import { checkDocker, containers, run } from './windows/local.mjs';
import { gatewayOrigin, iamOrigin } from './local-iam.mjs';

const action = process.argv[2];
assert.ok(process.argv.length===3 && /^(--prepare|--revoke)(-ops|-recovery|-outline|-learner)?$/.test(action));
assert.equal(gatewayOrigin,'http://127.0.0.1:18070');
assert.equal(iamOrigin,'https://127.0.0.1:18087');
const revoke=action.startsWith('--revoke');
checkDocker();
const db=containers(['mysql']).mysql;
assert.ok(db?.healthy);
const sql = input=>run('docker',['exec','-i',db.id,'sh','-ec',
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B iam_service'],{input});
const fixtures = action.endsWith('-ops') ? [['ops-lab',['admin.dashboard.read','analytics.read']]]
  : action.endsWith('-learner') ? [
    ['learner-desk-lab',['admin.dashboard.read','admin.learner.read','admin.learner.write',
      'admin.learning.read','admin.assessment.read']],
  ]
  : action.endsWith('-outline') ? [
    ['lab-course-author',['admin.dashboard.read','content:write']],
    ['lab-course-first',['admin.dashboard.read','content:review:first']],
    ['lab-course-final',['admin.dashboard.read','content:review:final']],
    ['lab-course-publisher',['admin.dashboard.read','content:publish']],
  ]
  : action.endsWith('-recovery') ? [
    ['ops-maker',['admin.dashboard.read','ops.local.read','ops.local.make']],
    ['ops-reviewer',['admin.dashboard.read','ops.local.read','ops.local.review']],
    ['ops-runner',['admin.dashboard.read','ops.local.read','ops.local.run']],
  ] : [
  ['shop-lab',['commerce:local:practice']],
  ['shop-lab-b',['commerce:local:practice']],
  ['shop-staff',['commerce:local:manage','admin.commerce.read','commerce:activation:write',
    'commerce:sku:write','commerce:reconciliation:read','admin.dashboard.read']],
];
let stage='prepare';
try {
  for (const [alias, grants] of fixtures) {
    stage=alias;
    const client=localClient();
    try {
      const marker=new URL('../../.runtime/local-accounts/'+alias+'.registered', import.meta.url);
      if(revoke)readFileSync(marker);
      await client.start(alias);
      await client.qualify();
      const me = await client.call('GET','/iam/principal/me');
      const identifier=readFileSync(marker,'utf8');
      assert.match(identifier,new RegExp('^lab-'+alias+'-[a-f0-9]{10}@local[.]invalid$'));
      assert.match(me.principalId,/^[a-f0-9-]{36}$/);
      const where="principal_id='"+me.principalId+"' AND identifier='"+identifier+"' AND roles='learner'";
      const prefix=grants.join(',')+',';
      const has = grants.filter(g=>me.permissions.includes(g)).length;
      assert.ok(!has || has===grants.length,'Unexpected existing permissions on local sandbox fixture');
      if (revoke && has) {
        assert.equal(sql("UPDATE iam_account SET permissions=SUBSTRING(permissions,"+(prefix.length+1)+") WHERE "+
          where+" AND BINARY LEFT(permissions,"+prefix.length+")='"+prefix+"'; SELECT ROW_COUNT();"),'1');
      } else if (!revoke && !has) {
        assert.equal(sql("UPDATE iam_account SET permissions=CONCAT('"+prefix+"',permissions) WHERE "+where+
          " AND permissions NOT LIKE '%admin.%' AND permissions NOT LIKE '%commerce:local:%'; SELECT ROW_COUNT();"),'1');
      }
      await client.finish();
      await client.start(alias);
      const view=await client.call('GET','/iam/principal/me');
      assert.equal(view.principalId,me.principalId);
      assert.ok(grants.every(grant=>view.permissions.includes(grant)===!revoke));
      assert.equal(view.permissions.includes('commerce:local:manage'),!revoke && alias==='shop-staff');
      assert.equal(view.permissions.includes('commerce:local:practice'),!revoke && alias.startsWith('shop-lab'));
      if (action.endsWith('-recovery')) {
        const scoped=view.permissions.filter(g=>g.startsWith('ops.local.') && g!=='ops.local.read');
        assert.equal(scoped.length,revoke?0:1);
      }
      if(action.endsWith('-outline')) {
        const privileged=view.permissions.filter(g=>g.startsWith('content:'));
        assert.deepEqual(privileged,revoke?[]:[grants[1]]);
      }
    } finally {await client.finish()}
  }
  console.log(JSON.stringify({result:'PASS',scope:'LOCAL_SANDBOX',action,actors:fixtures.length}));
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',stage,name:error.name,
    line:error.stack?.split('\n').find(l=>l.includes('local-commerce-actors.mjs:'))}));
  process.exitCode=1;
}
