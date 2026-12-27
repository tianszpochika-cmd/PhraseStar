// ADR-0033 synthetic local test. Only a dedicated generated identity can be used.
// No time travel, deletion execution or access to another subject's data.
import assert from 'node:assert/strict';
import { localClient } from './local-learner.mjs';

const name='cooling-test';
const path='/iam/account-deletions';
const initial=localClient();
const recovery=localClient();
let stage='start';
let pending=false;
let cancelled=false;
try {
  await initial.start(name);
  const current=await initial.call('GET',path+'/current',undefined,[200,404]);
  if(current?.status !== 'PENDING_COOLING_OFF'){
    stage='eligibility';
    await initial.qualify();
    const me=await initial.call('GET','/iam/principal/me');
    assert.ok(me.status==='ACTIVE' && !me.permissions.some(p=>p.startsWith('admin.')));
    stage='request';
    const reauthenticationRef=await initial.reauthenticate(name,'ACCOUNT_DELETION');
    const receipt=await initial.call('POST',path,{reauthenticationRef,reasonCode:'USER_REQUEST',
      confirmation:'DELETE_ACCOUNT'},[200,201,202]);
    pending=true;
    assert.equal(receipt.status,'PENDING_COOLING_OFF');
    assert.equal(receipt.coolingOffHours,168);
    stage='old-session';
    await initial.call('POST','/auth/token/refresh',undefined,[401]);
  } else pending=true;
  stage='restricted-login';
  await recovery.start(name);
  await recovery.call('GET','/learning/today',undefined,[403]);
  stage='cancel';
  const receipt=await recovery.call('GET',path+'/current');
  assert.equal(receipt.status,'PENDING_COOLING_OFF');
  const reauthenticationRef=await recovery.reauthenticate(name,'ACCOUNT_DELETION_CANCEL');
  const result=await recovery.call('POST',path+'/'+encodeURIComponent(receipt.deletionRequestId)+'/cancel',{reauthenticationRef});
  assert.equal(result.status,'CANCELLED');
  cancelled=true;
  stage='resume';
  await recovery.call('POST','/auth/token/refresh');
  await recovery.call('GET','/learning/today');
  await recovery.finish();
  console.log(JSON.stringify({result:'PASS',oldSessionRevoked:true,restricted:true,cancelled:true}));
} catch {
  console.error(JSON.stringify({result:'FAIL',stage,pending:pending&&!cancelled,
    initial:initial.calls.at(-1)?.status,recovery:recovery.calls.at(-1)?.status}));
  process.exitCode=1;
} finally {
  if(!pending) await initial.finish();
  await recovery.finish();
}
