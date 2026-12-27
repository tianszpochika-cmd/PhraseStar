import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import '../../../scripts/dev/register-typescript.mjs'
const { readSample,ticketSnapshot,localFiles,filesPanel } = await import('../../../packages/domain/src/local-ticket.ts')

const ticket = randomUUID()
const attachmentId = randomUUID()
const ready = {attachmentId,status:'READY',mime:'text/plain',sizeBytes:3,text:'文'}
const snapshot = (fields = {}) => ({data:{files:[ready],canAttach:true,unreadReplies:0,...fields}})
const sample = (text,overrides = {}) => {
  const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : new Uint8Array(text)
  return {name:'synthetic.txt',type:'text/plain',size:bytes.byteLength,arrayBuffer:async () => bytes.buffer,...overrides}
}
const add = {action:'ADD',synthetic:true,mime:'text/plain',text:'文'}

test('L17-03 file selection is byte-limited UTF-8, preserving line breaks and supplementary characters', async () => {
  const exact = '😀'.repeat(256)
  assert.equal(await readSample(sample(exact)),exact)
  assert.equal(await readSample(sample('a\r\n文\tb',{type:''})),'a\r\n文\tb')
  for (const value of [sample([0xf0,0x9f]),sample(exact+'x'),sample('文',{size:1}),sample('plain',{name:'bad.html'}),
    sample('ok',{type:'image/png'}),sample(' \t'),sample('x\u0001y'),sample('x\u202ey'),sample('<b>'),
    sample('abc@local.invalid'),sample('https://example.invalid'),sample('Bearer test')]) {
    await assert.rejects(readSample(value))
  }
})

test('L17-03 private previews require a valid envelope, UTF-8 count and actionable reply references', () => {
  assert.deepEqual(ticketSnapshot(snapshot()),snapshot().data)
  for (const change of [{status:'REVOKING'},{status:'UNAVAILABLE'},{status:'PENDING'},{status:'OTHER'},
    {sizeBytes:1},{mime:'text/html'},{text:'<b>'},{attachmentId:'bad'}]) {
    assert.throws(() => ticketSnapshot(snapshot({files:[{...ready,...change}]})))
  }
  for (const fields of [{unreadReplies:1},{unreadReplies:-1},{latestReplyId:randomUUID()},
    {unreadReplies:2,latestReplyId:'bad'},{files:[ready,ready,ready]}]) assert.throws(() => ticketSnapshot(snapshot(fields)))
  assert.throws(() => localFiles(filesPanel(),'../outside',false,async () => {}))
})

test('L17-03 a transient write error retries the same key and then reloads authenticated state', async () => {
  const panel = filesPanel()
  const writes = []
  const session = localFiles(panel,ticket,false,async (path,body,key) => {
    assert.equal(path,'/support/tickets/'+ticket+'/local-files')
    if (!body) return snapshot()
    writes.push({body,key})
    if (writes.length === 1) throw {status:503}
    return {data:{action:'ADD',ref:attachmentId,status:'READY'}}
  })
  await session.load()
  panel.preview = add.text
  await session.send(add)
  assert.equal(panel.pending,true)
  assert.equal(panel.data,undefined)
  assert.equal(panel.error,'unavailable')
  await session.send(add)
  assert.equal(writes.length,1)
  await session.load()
  assert.equal(writes.length,2)
  assert.equal(writes[0].key.length,36)
  assert.deepEqual(writes[1],writes[0])
  assert.deepEqual(panel.data,snapshot().data)
  assert.equal(panel.preview,'')
  assert.equal(panel.pending,false)
})

test('L17-03 denied reads and revokes clear private state immediately', async () => {
  for (const [status,expected] of [[401,'denied'],[403,'denied'],[404,'missing'],[410,'missing']]) {
    const panel = filesPanel()
    const session = localFiles(panel,ticket,false,async (_path,body) => {
      if (!body) return snapshot()
      assert.equal(panel.data,undefined)
      throw {status}
    })
    await session.load()
    panel.preview = 'test'
    await session.send({action:'REVOKE',attachmentId})
    assert.equal(panel.preview,'')
    assert.equal(panel.data,undefined)
    assert.equal(panel.error,expected)
    assert.equal(panel.pending,false)
  }
})

test('L17-03 staff is read-only and a closed ticket view ignores a late preview', async () => {
  const panel = filesPanel()
  let calls = 0
  let complete
  const session = localFiles(panel,ticket,true,async (path,body) => {
    assert.equal(path,'/admin/ops/tickets/'+ticket+'/local-files')
    assert.equal(body,undefined)
    if (++calls === 1) return snapshot()
    return new Promise(resolve => {complete = resolve})
  })
  await session.load()
  await session.send(add)
  await session.send({action:'ACK',replyId:randomUUID()})
  await session.send({action:'REVOKE',attachmentId})
  assert.equal(calls,1)
  const late = session.load()
  session.dispose()
  complete(snapshot())
  await late
  await session.load()
  assert.equal(calls,2)
  assert.equal(panel.data,undefined)
  assert.equal(panel.visible,false)
  assert.equal(panel.busy,false)
})
