import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../scripts/dev/register-typescript.mjs'
const {accountClock} = await import('../../../packages/domain/src/local-practice/account-clock.ts')
const signalRef = 'fact_' + 'd'.repeat(32)

function create() {
  let time = 0
  let eligible = true
  let failing = false
  const requests = []
  const view = {status:'idle',seconds:0}
  const post = async (signal,key) => {
    requests.push({signal,key})
    if (failing) throw new Error('test disconnect')
    return {policy:'P1_SESSION_V1',sequence:signal.sequence,creditedSeconds:signal.kind==='HEARTBEAT'?4:0}
  }
  const timer = accountClock(view,signalRef,'e'.repeat(32),post,()=>eligible,()=>time)
  return {timer,view,requests,advance(ms){time+=ms},fail(value){failing=value},logout(){eligible=false;timer.discard()}}
}

test('BC-065 page open alone is not an interaction; credited seconds come from receipts',async()=>{
  const f=create()
  await f.timer.tick(true)
  assert.equal(f.requests.length,0)
  await f.timer.resume()
  f.advance(10000)
  await f.timer.tick(true)
  assert.equal(f.view.seconds,4)
  await f.timer.tick(false)
  await f.timer.tick(true)
  assert.equal(f.view.status,'paused')
  assert.deepEqual(f.requests.map(r=>r.signal.kind),['INTERACTION','HEARTBEAT','BLUR'])
  assert.deepEqual(Object.keys(f.requests[0].signal).sort(),['kind','practiceRef','sequence','stream'])
})

test('BC-065 lost receipt retries same request and flushes offline boundary before resuming',async()=>{
  const f=create()
  await f.timer.resume()
  f.fail(true)
  await f.timer.tick(true)
  assert.equal(f.view.status,'unconfirmed')
  f.timer.offline()
  f.advance(500000)
  f.fail(false)
  await f.timer.resume()
  assert.deepEqual(f.requests[1],f.requests[2])
  assert.deepEqual(f.requests.map(r=>r.signal.sequence),[1,2,2,3,4])
  assert.deepEqual(f.requests.slice(3).map(r=>r.signal.kind),['OFFLINE','INTERACTION'])
  assert.equal(f.view.seconds,4)
  await f.timer.stop()
  await f.timer.tick(true)
  assert.equal(f.requests.at(-1).signal.kind,'STOP')
})

test('BC-065 inactivity closes the foreground gate and account change drops unsent data',async()=>{
  const f=create()
  await f.timer.resume()
  f.advance(61000)
  await f.timer.tick(true)
  assert.equal(f.view.status,'paused')
  await f.timer.resume()
  f.timer.offline()
  f.logout()
  await f.timer.resume()
  await f.timer.stop()
  assert.equal(f.requests.length,3)
  assert.equal(f.view.seconds,0)
})
