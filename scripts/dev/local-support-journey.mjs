// A dedicated synthetic learner, a different learner, and the local editor.
// No external delivery, no test data in output, no direct database writes.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { localClient } from './local-learner.mjs';

const learner=localClient(), other=localClient(), editor=localClient();
let stage='session';
try {
  await editor.start('editor');
  const me = await editor.call('GET','/iam/principal/me');
  assert.ok(me.permissions.includes('support.ticket.manage'), 'Requires the local editor');
  await learner.start('ticket-author');
  await learner.qualify();
  await other.start('ticket-observer');
  await other.qualify();
  stage='create';
  const key=randomUUID();
  const create=()=>learner.call('POST','/support/text-tickets',
    {categoryCode:'LEARNING_DATA',message:'本机演练。完成今日任务之后，能在哪里看到日报？'},[200,201,202],key);
  const ticket=await create();
  assert.ok(ticket.ticketId && ticket.messages.length===1);
  assert.ok(ticket.ticketId===(await create()).ticketId);
  const id=encodeURIComponent(ticket.ticketId);
  const memberPath='/support/tickets/'+id+'/conversation';
  const agentPath='/admin/ops/tickets/'+id;
  stage='isolation';
  await other.call('GET',memberPath,undefined,[404]);
  await other.call('GET',agentPath+'/conversation',undefined,[403]);
  const read=()=>editor.call('GET',agentPath+'/conversation');
  async function change(action) {
    stage=action;
    const path=agentPath+'/transitions';
    let confirmation;
    if(['RESOLVE','CLOSE'].includes(action)){
      const prepared=await editor.call('POST',path+'/prepare',action,[200,201,202]);
      assert.ok(prepared.token);
      confirmation=prepared.token;
    }
    await editor.call('POST',path,action,[200,201,202,204],randomUUID(),undefined,confirmation);
    return read();
  }
  let view=await read();
  if(view.state==='OPEN') view=await change('ACKNOWLEDGE');
  if(view.state==='ACKNOWLEDGED') view=await change('START');
  stage='reply';
  const replyKey=randomUUID();
  const reply=()=>editor.call('POST',agentPath+'/conversation',
    {message:'本机演练。请在学习报告里选择今天。'},[200,201,202],replyKey);
  await reply();
  assert.equal((await reply()).messages.length,2);
  const receipt=await learner.call('GET',memberPath);
  assert.equal(receipt.messages.at(-1).author,'SUPPORT_AGENT');
  stage='follow-up';
  await learner.call('POST',memberPath,{message:'本机演练。已找到当日记录。'},[200,201,202]);
  assert.equal((await read()).messages.length,3);
  assert.equal((await change('RESOLVE')).state,'RESOLVED');
  assert.equal((await change('CLOSE')).state,'CLOSED');
  stage='closed';
  const result=await learner.call('GET',memberPath);
  assert.ok(result.state==='CLOSED' && !result.canReply);
  console.log(JSON.stringify({result:'PASS',messages:result.messages.length,otherLearner:404,adminDenied:403,state:result.state}));
} catch {
  console.error(JSON.stringify({result:'FAIL',stage,learner:learner.calls.at(-1)?.status,
    observer:other.calls.at(-1)?.status,editor:editor.calls.at(-1)?.status,code:editor.calls.at(-1)?.code}));
  process.exitCode=1;
} finally {await Promise.all([learner.finish(),other.finish(),editor.finish()]);}
