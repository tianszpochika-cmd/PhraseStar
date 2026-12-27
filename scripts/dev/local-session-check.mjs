// T06/T21/T22/T23 checks use a dedicated local fixture and only the new devices we create.
import { localClient } from './local-learner.mjs';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

let owner = localClient();
const clients = [localClient(),localClient()];
const evidence = {};
const name = 'sessions-check';
let stage = 'registration';
try {
  await owner.start(name, {verifyRegistrationReplay:true});
  evidence.registrationReplay = owner.calls.filter(c=>c.route==='/auth/register' && c.status===201).length===2 ? 'PASS':'EXISTING';
  stage = 'consent';
  await owner.qualify();
  const me = await owner.call('GET','/iam/principal/me');
  const ids = [];
  for (const client of clients) {
    await client.start(name);
    const who = await client.call('GET','/iam/principal/me');
    assert.ok(who.principalId===me.principalId && who.deviceId && who.deviceId!==me.deviceId);
    ids.push(who.deviceId);
  }
  stage = 'devices';
  const before = await owner.call('GET','/iam/devices');
  assert.equal(new Set(ids).size,2);
  assert.ok(ids.every(id=>before.devices.some(d=>d.deviceId===id && d.status==='ACTIVE')));
  for (const [index,id] of ids.entries()) {
    const route='/iam/devices/'+encodeURIComponent(id)+'/kickout';
    const key=randomUUID();
    await owner.call('POST',route,{},[200,202,204],key);
    await owner.call('POST',route,{},[200,202,204],key);
    await clients[index].call('GET','/learning/today',undefined,[401,403]);
    await clients[index].call('POST','/auth/token/refresh',undefined,[401]);
  }
  const devices=(await owner.call('GET','/iam/devices')).devices;
  assert.ok(!devices.some(d=>ids.includes(d.deviceId)&&d.status==='ACTIVE'));
  assert.ok(devices.some(d=>d.deviceId===me.deviceId&&d.status==='ACTIVE'));
  evidence.revoked=2;
  await owner.call('GET','/learning/today');
  stage='withdraw';
  const signed=await owner.call('GET','/iam/consents');
  const doc = signed.items.find(row=>row.type==='ADULT_LEARNING')?.document;
  assert.ok(doc?.version==='local-acceptance-v1' && doc?.digest);
  await owner.call('PUT','/iam/consents',{type:'ADULT_LEARNING',decision:'WITHDRAWN',
    version:doc.version,expectedDocumentDigest:doc.digest});
  await owner.call('GET','/learning/today',undefined,[401,403]);
  evidence.afterWithdrawal = owner.calls.at(-1).status;
  if (evidence.afterWithdrawal === 401) {
    await owner.call('POST','/auth/token/refresh',undefined,[401]);
    owner = localClient();
    await owner.start(name);
    await owner.call('GET','/learning/today',undefined,[403]);
  }
  evidence.withdrawn=true;
  stage='reconfirm';
  await owner.qualify();
  await owner.call('GET','/learning/today');
  await owner.finish();
  console.log(JSON.stringify({result:'PASS',...evidence}));
} catch {
  console.error(JSON.stringify({result:'FAIL',stage,...evidence,
    status:[owner,...clients].map(c=>[c.calls.at(-1)?.status,c.calls.at(-1)?.code])}));
  process.exitCode=1;
} finally {
  if (owner.calls.at(-1)?.status !== 401) await owner.finish();
  for(const client of clients) if(client.calls.length && client.calls.at(-1).status!==401) await client.finish();
}
