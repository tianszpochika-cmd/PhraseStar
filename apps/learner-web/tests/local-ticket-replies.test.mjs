import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../scripts/dev/register-typescript.mjs'
const { initialReplies,bindReplies,ticketReplyCount,replyTicket,visibleReply }=await import('../../../packages/domain/src/local-ticket-replies.ts')
const id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const other='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeef'
const row={ticketId:id,workflowVersion:'TEXT_V1',unreadReplies:2,latestReplyId:other}
const page=(items,hasMore=false)=>({data:{items},meta:{hasMore,nextCursor:hasMore?'opaque-cursor':null}})

test('L46 an independently refreshed count cannot acknowledge unseen or mismatched conversation text',()=>{
  const old={author:'SUPPORT_AGENT',messageId:id,body:'first'}
  const next={author:'SUPPORT_AGENT',messageId:other,body:'latest'}
  const chat={ticketId:id,messages:[old,next]}
  assert.equal(visibleReply(id,chat,row),other)
  assert.equal(visibleReply(id,{...chat,messages:[old]},row),undefined)
  assert.equal(visibleReply(id,{...chat,messages:[next]},row),undefined)
  assert.equal(visibleReply(other,chat,row),undefined)
  assert.equal(visibleReply(id,chat),undefined)
  assert.equal(visibleReply(id,chat,{...row,latestReplyId:id}),undefined)
  for(const changed of [{body:''},{author:'LEARNER'},{messageId:null}]) {
    assert.equal(visibleReply(id,{...chat,messages:[old,{...next,...changed}]},row),undefined)
  }
})

test('L46 only controlled text tickets expose a verified unread count',()=>{
  assert.deepEqual(ticketReplyCount({}),{})
  assert.deepEqual(ticketReplyCount(row),{unreadReplies:2})
  assert.deepEqual(ticketReplyCount({ticketId:id,workflowVersion:'TEXT_V1',unreadReplies:0}),{unreadReplies:0})
  for(const changed of [{unreadReplies:201},{unreadReplies:-1},{unreadReplies:1.5},{latestReplyId:undefined},
    {unreadReplies:0},{latestReplyId:'invalid'},{workflowVersion:'LEGACY_HASH_ONLY'}])
    assert.throws(()=>ticketReplyCount({...row,...changed}))
  assert.equal(replyTicket(id),id)
  for(const value of [id+'?unsafe',null,[id],undefined,1,'https://local.invalid']) assert.equal(replyTicket(value),undefined)
})
test('L46 inbox checks another page without loading conversations or retaining reply IDs',async()=>{
  const state=initialReplies(),hits=[]
  const panel=bindReplies(state,async url=>{
    hits.push(url)
    return hits.length===1?page([{ticketId:other}],true):page([{...row,description:'not for preview'}])
  })
  await panel.read()
  assert.equal(state.rows.length,0)
  assert.equal(state.cursor,'opaque-cursor')
  await panel.read(true)
  assert.deepEqual(hits,['/support/tickets?pageSize=20','/support/tickets?pageSize=20&cursor=opaque-cursor'])
  assert.deepEqual(state.rows,[{ticketId:id,unreadReplies:2}])
  assert.equal(state.cursor,null)
  assert(!JSON.stringify(state).includes(other))
})
test('L46 reset discards an in-flight response and errors do not become no unread replies',async()=>{
  let release
  const state=initialReplies()
  const panel=bindReplies(state,()=>new Promise(resolve=>{release=resolve}))
  const pending=panel.read()
  panel.reset()
  release(page([row]))
  await pending
  assert.equal(state.rows.length,0)
  for(const [status,expected] of [[401,'login'],[403,'denied'],[500,'unavailable']]) {
    const current=initialReplies()
    const flow=bindReplies(current,async()=>{throw {status}})
    await flow.read()
    assert.equal(current.error,expected)
    assert.deepEqual(current.rows,[])
  }
})
test('L46 pagination refuses a repeated cursor or malformed envelope',async()=>{
  const state=initialReplies()
  const flow=bindReplies(state,async()=>page([row],true))
  await flow.read()
  await flow.read(true)
  assert.equal(state.error,'unavailable')
  assert.equal(state.rows.length,0)
  await bindReplies(state,async()=>({data:{items:[]}})).read()
  assert.equal(state.error,'unavailable')
})

test('L46 a text ticket with no summary is unavailable, a later confirmation clears its old count',async()=>{
  const state=initialReplies()
  const text={ticketId:id,workflowVersion:'TEXT_V1'}
  const pages=[page([text]),page([row],true),page([{...text,unreadReplies:0}])]
  const flow=bindReplies(state,async()=>pages.shift())
  await flow.read()
  assert.equal(state.error,'unavailable')
  await flow.read()
  assert.equal(state.rows[0].unreadReplies,2)
  await flow.read(true)
  assert.equal(state.rows.length,0)
  assert.equal(state.error,undefined)
})
