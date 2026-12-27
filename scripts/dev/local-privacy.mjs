// Test only a dedicated local synthetic account. Never persist exported JSON, links or references.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { localClient } from './local-learner.mjs';

const actor = localClient();
const name = 'privacy-export';
let stage = 'authenticate';
const evidence = {};
try {
  await actor.start(name);
  await actor.qualify();
  const { call } = actor;
  stage='current';
  const current = async () => {
    const response=await call('GET','/privacy/exports/current',undefined,[200,404]);
    return actor.calls.at(-1).status===404 ? null : response;
  };
  let receipt=await current();
  if (!receipt || ['EXPIRED','FAILED'].includes(receipt.status)) {
    stage='confirm';
    const reauthenticationRef=await actor.reauthenticate(name,'DATA_EXPORT');
    stage='request';
    receipt=await call('POST','/privacy/exports',{reauthenticationRef,scope:'ACCOUNT_AND_LEARNER_DATA',
      purposeCode:'DATA_EXPORT'},[200,201,202]);
  }
  stage='collect';
  for (let i=0; i<20 && ['REQUESTED','COLLECTING','ASSEMBLING'].includes(receipt?.status); i++) {
    await wait(2500);
    receipt=await current();
  }
  evidence.status=receipt?.status;
  assert.ok(['READY','DOWNLOAD_ISSUED'].includes(receipt?.status));
  stage='grant';
  const root='/privacy/exports/'+encodeURIComponent(receipt.exportId);
  const grant=await call('POST',root+'/download',undefined,[200,201]);
  const prefix='/api/v1'+root+'/files/';
  assert.ok(grant.downloadUrl.startsWith(prefix)&&/^[A-Za-z0-9_-]+$/.test(grant.downloadUrl.slice(prefix.length)));
  const route=grant.downloadUrl.slice('/api/v1'.length);
  stage='download';
  const bundle=await call('GET',route);
  assert.ok(bundle && typeof bundle==='object');
  assert.ok(!/"(password|passwordHash|accessToken|refreshToken|rawToken|privateKey)"\s*:/.test(JSON.stringify(bundle)));
  stage='replay';
  await call('GET',route,undefined,[403,404,410]);
  evidence.linkReplay=actor.calls.at(-1).status;
  stage='logout';
  await actor.finish();
  console.log(JSON.stringify({result:'PASS',...evidence}));
} catch {
  console.error(JSON.stringify({result:'FAIL',stage,...evidence,http:actor.calls.at(-1)?.status,code:actor.calls.at(-1)?.code}));
  process.exitCode=1;
} finally {await actor.finish();}
