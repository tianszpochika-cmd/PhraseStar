import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import '../../../scripts/dev/register-typescript.mjs'

const { initialStudio, bindStudio, countdown, parseRoom, staleTarget } =
  await import('../../../packages/domain/src/local-game/room.ts')
const { localRoomCopy } = await import('../../../packages/i18n/src/local-game.ts')
function view() {
  return {
    open:true,
    seats:Array.from({length:20},(_,i)=>({seatIndex:i+1,version:3,status:i===0?'SELF':i===1?'OCCUPIED':'FREE'})),
    signals:[],
    visit:{seatIndex:1,leaseId:'lease_'+randomUUID(),leaseVersion:3,remainingSeconds:90},
    focus:{focusId:'focus_'+randomUUID(),minutes:25,version:6,state:'RUNNING',elapsedSeconds:60,qualifiedSeconds:0},
  }
}

test('L15-04: reject identity leaks, free text, duplicate seats and visits without an owner', () => {
  assert.equal(parseRoom({data:view()}).visit.seatIndex,1)
  for (const patch of [
    row=>{row.seats[0].subjectId='personal'},
    row=>{row.seats[1].seatIndex=1},
    row=>{row.seats[1].status='SELF'},
    row=>{row.visit.leaseVersion++},
    row=>{row.visit=undefined},
    row=>{row.focus.qualifiedSeconds=61},
    row=>{row.focus.minutes=1},
    row=>{row.signals=[{presetCode:'CHEER_UP',self:false,directed:true,message:'free text'}]},
    row=>{row.signals=[{presetCode:'UNKNOWN',self:false,directed:false}]},
  ]) {
    const data=view()
    patch(data)
    assert.throws(()=>parseRoom({data}))
  }
  assert.equal(localRoomCopy('zh-CN').title,localRoomCopy('unsupported').title)
  assert.notEqual(localRoomCopy('zh-CN').title,localRoomCopy('en').title)
})

test('L15-04: changing occupants cannot downgrade a targeted preset to a broadcast', async () => {
  const source=view(), model=initialStudio(), commands=[]
  const room=bindStudio(model,async (_,body)=>{
    if (body) { commands.push(body);return {data:{accepted:true,replayed:false}} }
    return {data:structuredClone(source)}
  })
  await room.sync()
  room.seat(model.view.seats[1])
  source.seats[1].version++
  await room.sync()
  assert.equal(staleTarget(model),true)
  await room.send('PRESET','CHEER_UP')
  assert.deepEqual(commands,[])
  room.seat(model.view.seats[1])
  await room.send('PRESET','CHEER_UP')
  assert.deepEqual(commands[0],{action:'PRESET',leaseId:source.visit.leaseId,leaseVersion:3,
    presetCode:'CHEER_UP',targetSeatIndex:2,targetSeatVersion:4})
  assert.equal(model.target,undefined)
})

test('L15-04: timer reads server elapsed time, pauses, renews and never posts client duration', async () => {
  const source=view(), model=initialStudio(), sent=[]
  let now=0
  const studio=bindStudio(model,async (_,body)=>{
    if (body) { sent.push(body); return {data:{accepted:true,replayed:false}} }
    return {data:structuredClone(source)}
  },()=>now)
  await studio.sync()
  assert.equal(countdown(model.seconds),'24:00')
  now=2500
  await studio.tick()
  assert.equal(countdown(model.seconds),'23:58')
  source.focus.state='PAUSED'
  source.focus.elapsedSeconds=62
  await studio.send('PAUSE')
  assert.deepEqual(sent[0],{action:'PAUSE',focusId:source.focus.focusId,expectedFocusVersion:6,
    leaseId:source.visit.leaseId,leaseVersion:3})
  now+=30001
  await studio.tick()
  assert.equal(sent[1].action,'HEARTBEAT')
  assert.equal(countdown(model.seconds),'23:58')
  studio.dispose()
  await studio.tick()
  assert.equal(model.view,undefined)
})

test('L15-04: ambiguous delivery retries the same receipt and subsequent conflict re-reads before allowing another seat', async () => {
  const source=view(), model=initialStudio(), sent=[]
  source.seats[0].status='FREE'
  delete source.focus
  delete source.visit
  const studio=bindStudio(model,async (_,body,key)=>{
    if (!body) return {data:structuredClone(source)}
    sent.push([body,key])
    if (sent.length===1) throw new Error('offline')
    throw {status:409}
  })
  await studio.sync()
  await studio.seat(source.seats[0])
  assert.equal(model.error,'failure')
  await studio.sync()
  assert.equal(model.error,'stale')
  assert.deepEqual(sent[0],sent[1])
  assert.deepEqual(sent[0][0],{action:'JOIN',seatIndex:1,expectedSeatVersion:3})
  await studio.sync()
  assert.equal(sent.length,2)
  assert.equal(model.error,undefined)
})
