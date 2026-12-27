// L15-01…03. Run after local-game-browser.mjs --growth-only. Never spend the main demo player's XP.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { localClient } from '../../../scripts/dev/local-learner.mjs'

const growth='/games/local/growth', games='/games/local/rounds'
const client=localClient()
let stage='session'
const report={}
try {
  await client.start('game-reversal')
  const get=()=>client.call('GET',growth)
  const state=await get()
  assert.equal(state.xp,0)
  assert.ok(!state.joined && state.awards.length===1 && state.awards[0].revoked)
  const expectedRevision=state.revision
  stage='invalid requests'
  await client.call('POST',growth,{action:'EQUIP',item:'PILOT',expectedRevision},[403])
  await client.call('POST',growth,{action:'DECORATE',item:'ORBIT',expectedRevision},[403])
  await client.call('POST',growth,{action:'JOIN',alias:'chosen',expectedRevision},[400])
  await client.call('POST',growth,{action:'JOIN',xp:50,expectedRevision},[400])
  await client.call('POST',growth,{action:'REVOKE',awardId:state.awards[0].day+':WORD_PUZZLE',expectedRevision},[404])
  await client.call('POST',growth,{action:'REVOKE',awardId:state.awards[0].awardId,expectedRevision},[409])
  assert.equal((await get()).revision,expectedRevision)
  report.invalidRejected=6
  stage='weekly participation'
  const key=randomUUID()
  const participate=()=>client.call('POST',growth,{action:'JOIN',expectedRevision},[200],key)
  const receipt=await participate()
  assert.deepEqual(await participate(),receipt)
  assert.equal(receipt.revision,expectedRevision+1)
  await client.call('POST',growth,{action:'LEAVE',expectedRevision},[409],key)
  await client.call('POST',growth,{action:'LEAVE',expectedRevision},[409])
  assert((await get()).ranking.every(r=>/^P-[A-F0-9]{12}$/u.test(r.alias)))
  await client.call('POST',growth,{action:'LEAVE',expectedRevision:receipt.revision})
  assert.deepEqual((await get()).ranking,[])
  report.replay=true
  stage='server clock'
  const round=await client.call('POST',games,{action:'START',gameCode:'WORD_DEFENSE'})
  assert.equal(round.state,'RUNNING')
  assert.ok(round.challenge.remainingMs>0 && round.challenge.remainingMs<=20000)
  assert.deepEqual(Object.keys(round.challenge).sort(),['instruction','itemCode','labels','remainingMs'])
  await wait(21000)
  const nonce=randomUUID()
  const submit=()=>client.call('POST',games,{action:'ANSWER',sessionId:round.sessionId,expectedSeq:round.seq,
    responseToken:'1'},[200],nonce)
  const timed=await submit()
  assert(timed.feedback.late && !timed.feedback.correct && timed.correct===0)
  assert.deepEqual(await submit(),timed)
  await client.call('POST',games,{action:'ABANDON',sessionId:timed.sessionId,expectedSeq:timed.seq})
  assert.equal((await get()).xp,0)
  report.late=true
  console.log(JSON.stringify({result:'PASS',...report}))
} catch {
  console.log(JSON.stringify({result:'FAIL',stage,lastStatus:client.calls.at(-1)?.status,...report}))
  process.exitCode=1
} finally {
  await client.finish()
}
