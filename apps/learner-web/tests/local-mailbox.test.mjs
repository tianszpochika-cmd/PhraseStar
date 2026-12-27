import test from 'node:test'
import assert from 'node:assert/strict'
import '../../../scripts/dev/register-typescript.mjs'
const {mailbox,mailboxView}=await import('../../../packages/domain/src/local-practice/mailbox.ts')
const {mailboxText}=await import('../../../packages/i18n/src/local-mailbox.ts')

test('L17-06 send and confirm keep one command after an unknown outcome; no identifier in the body',async()=>{
  const view=mailboxView(),seen=[]
  let connected=false
  const panel=mailbox(view,async(body,key)=>{
    seen.push([body,key])
    if(!connected) throw Error('transport')
    return {data:{status:body?.action==='CONFIRM'?'VERIFIED':'SENT'}}
  },()=>true)
  await panel.send()
  assert.equal(view.retry,true)
  assert.equal(view.state,'OFFLINE')
  connected=true
  await panel.retry()
  assert.deepEqual(seen[0],seen[1])
  assert.deepEqual(seen[1][0],{action:'SEND'})
  await panel.verify('abc')
  assert.equal(view.state,'INVALID')
  assert.equal(seen.length,2)
  await panel.verify('12345678')
  assert.equal(view.state,'VERIFIED')
  assert.notEqual(seen[2][1],seen[0][1])
  assert.ok(!JSON.stringify(view).includes('12345678'))
})

test('L17-06 late response cannot update the replacement account',async()=>{
  let current=true,complete
  const state=mailboxView()
  const panel=mailbox(state,()=>new Promise(resolve=>{complete=resolve}),()=>current)
  const response=panel.send()
  panel.close()
  current=false
  complete({data:{status:'VERIFIED'}})
  await response
  assert.notEqual(state.state,'VERIFIED')
})
test('L17-06 denies silently reclassifying access errors as unverified status',async()=>{
  for(const [status,expected] of [[401,'SIGNED_OUT'],[403,'FORBIDDEN'],[409,'CONFLICT'],[429,'RATE_LIMITED'],[503,'OFFLINE']]){
    const view=mailboxView()
    const panel=mailbox(view,async()=>{throw {status}},()=>true)
    await panel.read()
    assert.equal(view.state,expected)
    assert.ok(mailboxText('en')[expected])
    assert.ok(mailboxText('zh-CN')[expected])
  }
})
