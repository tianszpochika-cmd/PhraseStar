import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import '../../../scripts/dev/register-typescript.mjs'
const session=await import('../../../packages/domain/src/local-game/session.ts')
const source=readFileSync(new URL('../../../packages/domain/src/local-game/growth.ts',import.meta.url),'utf8')
const moduleExports={}
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
new Function('require','exports',outputText)(name=>{assert.equal(name,'./session');return session},moduleExports)
const { bindGrowth, initialGrowth, parseGrowth, missionReversed }=moduleExports

const baseDay='2026-12-27'
const codes=['SENTENCE_TRAIN','WORD_MATCH','WORD_DEFENSE','WORD_PUZZLE']
const choices=names=>names.map((item,index)=>({item,requiredXp:[0,30,90][index]}))
function snapshot(reversed=false) {
  const today=reversed?[]:['WORD_MATCH']
  return {data:{
    revision:0,xp:reversed?0:30,level:1,streak:today.length,best:today.length,thisWeek:reversed?0:30,
    weekStart:'2026-12-21',activeDays:today.length,today,badges:reversed?[]:['FIRST'],
    outfit:'STARTER',room:'DESK',outfits:choices(['STARTER','RANGER','PILOT']),rooms:choices(['DESK','GARDEN','ORBIT']),
    awards:[{day:baseDay,awardId:baseDay+':WORD_MATCH',gameCode:'WORD_MATCH',xp:30,revoked:reversed}],
    joined:false,ranking:[],
    missions:{studyDay:baseDay,policy:'LOCAL_GAME_TASKS_V1',weeklyTarget:3,
      daily:codes.slice(0,3).map(gameCode=>({gameCode,completed:today.includes(gameCode)})),
      achievements:[{code:'FIRST',progress:today.length,target:1,earned:!reversed},
        {code:'ALL_FOUR',progress:today.length,target:4,earned:false},
        {code:'THREE_DAYS',progress:today.length,target:3,earned:false}]},
  }}
}

test('L43 optional growth missions are validated and legacy responses remain readable',()=>{
  const prior=snapshot()
  delete prior.data.missions
  assert.equal(parseGrowth(prior).xp,30)
  const data=parseGrowth(snapshot())
  assert(data.missions.daily[1].completed)
  assert(!missionReversed(data,'WORD_MATCH'))
  const reversed=parseGrowth(snapshot(true))
  assert(missionReversed(reversed,'WORD_MATCH'))
  assert.equal(reversed.missions.achievements.filter(row=>row.earned).length,0)
})

test('L43 impossible dates, extraneous claims, stale windows and inconsistent achievements fail closed',()=>{
  for(const mutate of [
    m=>m.extraXp=30,m=>m.weeklyTarget=2,m=>m.policy='LOCAL',m=>m.studyDay='2026-02-31',
    m=>m.studyDay='2026-12-28',m=>m.daily.splice(0,1),m=>m.daily[0].completed=true,
    m=>m.daily[1].completed=false,m=>m.daily[1].bonus=200,m=>m.daily[2].gameCode=m.daily[0].gameCode,
    m=>m.achievements[1].progress=4,m=>m.achievements[1].progress=3,
    m=>m.achievements[1].target=1,m=>m.achievements[2].progress=2,
    m=>m.achievements[0].earned=false,m=>m.achievements[2]=m.achievements[1],
  ]) {
    const sample=snapshot()
    mutate(sample.data.missions)
    assert.throws(()=>parseGrowth(sample))
  }
  const bad=snapshot()
  bad.data.awards[0].revoked=true
  assert.throws(()=>parseGrowth(bad))
})

test('L43 a Beijing midnight triggers a bounded read, never a local reward or a retry of a pending write',async()=>{
  const model=initialGrowth(),commands=[]
  const binding=bindGrowth(model,async (_path,body)=>{
    commands.push(body?.action??'GET')
    if(body) throw {status:503}
    return snapshot()
  })
  const edge=Date.parse('2026-12-27T16:00:00Z')
  await binding.refresh()
  await binding.checkDay(edge-1)
  assert.deepEqual(commands,['GET'])
  await binding.checkDay(edge)
  await binding.checkDay(edge+1)
  assert.deepEqual(commands,['GET','GET'])
  assert.equal(model.current.missions.studyDay,baseDay)
  await binding.update({action:'JOIN'})
  assert.equal(model.error,'unavailable')
  await binding.checkDay(edge+86400000)
  assert.deepEqual(commands,['GET','GET','JOIN'])
  binding.dispose()
})

test('L43 unavailable and denied views clear progress without making a reward claim',async()=>{
  for(const [status,reason] of [[401,'session'],[403,'denied'],[503,'unavailable']]) {
    const model=initialGrowth()
    model.current=parseGrowth(snapshot())
    let calls=0
    const binding=bindGrowth(model,async()=>{calls++;throw {status}})
    await binding.refresh()
    assert.equal(model.error,reason)
    assert.equal(model.current,undefined)
    assert.equal(calls,1)
    binding.dispose()
  }
})
