// L15-04. Only the synthetic local room and its own three test actors. No user records or transcripts.
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { localClient } from '../../../scripts/dev/local-learner.mjs'
import '../../../scripts/dev/register-typescript.mjs'

const { roomRoute, parseRoom } = await import('../../../packages/domain/src/local-game/room.ts')
const clients = [localClient(),localClient(),localClient()]
const check = (value, message) => { if (!value) throw new Error(message) }
const get = async client => parseRoom({data:await client.call('GET',roomRoute)})
const post = (client,body,allowed=[200],key=randomUUID()) => client.call('POST',roomRoute,body,allowed,key)
const status = client => client.calls.at(-1).status
const lease = ({leaseId,leaseVersion}) => ({leaseId,leaseVersion})
const focus = ({focusId,version}) => ({focusId,expectedFocusVersion:version})
const join = ({seatIndex,version}) => ({action:'JOIN',seatIndex,expectedSeatVersion:version})
async function leave(client) {
  const prior=await get(client)
  if (prior.visit) await post(client,{action:'LEAVE',...lease(prior.visit)})
}
const evidence = {}
let stage = 'create'
try {
  for (const [i,client] of clients.entries()) {
    await client.start('room-qa-' + (i+1))
    await client.qualify()
  }
  const [a,b,c] = clients
  stage = 'room'
  if (!(await get(a)).open) await post(a,{action:'INIT'})
  for (const client of clients) await leave(client)
  const free = (await get(a)).seats.filter(seat=>seat.status==='FREE')
  check(free.length>=3,'insufficient available seats')
  const request = join(free[0])
  stage = 'race'
  await Promise.all([post(a,request,[200,409]),post(b,request,[200,409])])
  check([status(a),status(b)].sort().join(',')==='200,409','expected one winner')
  const [first,other] = status(a)===200 ? [a,b] : [b,a]
  const mine = (await get(first)).visit
  check(mine?.seatIndex===free[0].seatIndex && !(await get(other)).visit,'lost race switched seat')
  evidence.sameSeat='200/409'
  const nonce = randomUUID()
  await post(other,join(free[1]),[200],nonce)
  check((await post(other,join(free[1]),[200],nonce)).replayed,'missing replay')
  await post(other,join(free[2]),[409],nonce)
  await post(c,join(free[2]))
  stage = 'owner'
  const peer = (await get(other)).visit
  await post(other,{action:'LEAVE',...lease(mine)},[409])
  await post(other,{action:'PRESET',...lease(peer),presetCode:'CHEER_UP',text:'unapproved'},[400])
  await post(other,{action:'PRESET',...lease(peer),presetCode:'OPEN_CHAT'},[400])
  await post(other,{action:'HEARTBEAT',...lease(peer),subjectId:'owner'},[400,403])
  check((await get(first)).visit.leaseId===mine.leaseId,'foreign leave changed owner')
  evidence.leaseIsolation=true
  stage = 'signals'
  await post(first,{action:'PRESET',...lease(mine),presetCode:'CHEER_UP',
    targetSeatIndex:peer.seatIndex,targetSeatVersion:peer.leaseVersion})
  const target = (await get(other)).signals
  check(target.some(s=>s.presetCode==='CHEER_UP' && s.directed && !s.self),'missing targeted preset')
  check(!(await get(c)).signals.some(s=>s.directed),'targeted preset visible to bystander')
  await post(first,{action:'PRESET',...lease(mine),presetCode:'STUDY_TOGETHER'})
  check((await get(c)).signals.some(s=>s.presetCode==='STUDY_TOGETHER' && !s.directed),'broadcast missing')
  evidence.signals=true
  await leave(other)
  await post(other,join((await get(other)).seats[peer.seatIndex-1]))
  check(!(await get(other)).signals.some(s=>s.directed),'stale message survived a new visit')
  await post(first,{action:'PRESET',...lease(mine),presetCode:'CONGRATS',targetSeatIndex:peer.seatIndex,
    targetSeatVersion:peer.leaseVersion},[409])
  stage = 'focus'
  await post(first,{action:'START',...lease(mine),minutes:25})
  const running=(await get(first)).focus
  check(running?.state==='RUNNING','missing running timer')
  await wait(1300)
  const pause={action:'PAUSE',...lease(mine),...focus(running)}
  await post(first,pause)
  await post(first,pause,[409])
  const paused=(await get(first)).focus
  check(paused.state==='PAUSED' && paused.elapsedSeconds>=1,'pause time')
  await wait(1250)
  await post(first,{action:'HEARTBEAT',...lease(mine)})
  check((await get(first)).focus.elapsedSeconds===paused.elapsedSeconds,'pause kept counting')
  await post(first,{action:'RESUME',...lease(mine),...focus(paused)})
  await wait(1100)
  await post(first,{action:'FINISH',...lease(mine),...focus((await get(first)).focus)})
  const finished=(await get(first)).focus
  check(finished.state==='COMPLETED' && finished.qualifiedSeconds===finished.elapsedSeconds
    && finished.elapsedSeconds>paused.elapsedSeconds,'completion')
  evidence.qualifiedSeconds=finished.qualifiedSeconds
  stage = 'isolation'
  const rooms=await first.call('GET','/social/rooms?limit=50')
  check(!rooms.items.some(item=>item.roomId==='local-study-room-v1'),'private room in public list')
  await first.call('GET','/social/rooms/local-study-room-v1',undefined,[404])
  await first.call('POST','/social/rooms/LOCAL-STUDY-ROOM-V1/join',{},[404])
  evidence.generalRoutesDenied=true
  if (process.argv.includes('--lease')) {
    stage = 'disconnect'
    await leave(other)
    await leave(c)
    await post(first,{action:'START',...lease(mine),minutes:45})
    await wait(92000)
    const empty=await get(first)
    check(!empty.visit && !empty.focus && empty.seats[mine.seatIndex-1].status==='FREE','stale occupant')
    await post(other,join(empty.seats[mine.seatIndex-1]))
    await post(first,{action:'HEARTBEAT',...lease(mine)},[409])
    check((await get(other)).visit.seatIndex===mine.seatIndex,'reclaim')
    evidence.disconnected=true
  }
  stage='cleanup'
  for (const client of clients) await leave(client)
  console.log(JSON.stringify({ result:'PASS', ...evidence }))
} catch (error) {
  console.log(JSON.stringify({ result:'FAIL', stage, last:clients.map(c=>c.calls.at(-1)?.status), ...evidence }))
  process.exitCode=1
} finally {
  for (const client of clients) await client.finish().catch(()=>{process.exitCode=1})
}
