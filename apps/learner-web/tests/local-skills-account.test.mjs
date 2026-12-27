import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import '../../../scripts/dev/register-typescript.mjs'

const { accountState, bindSkillAccount, parseSkillState, skillsRoute } =
  await import('../../../packages/domain/src/local-practice/account.ts')
const { writing,papers } = await import('../../../packages/domain/src/local-practice/study.ts')
const { bindPronunciation,newDrill,pairQuestion } = await import('../../../packages/domain/src/local-practice/pronunciation.ts')
const { phoneticCatalog,syntheticPhonetics } = await import('../../../packages/domain/src/local-practice/phonetics.ts')
const read = relative => JSON.parse(readFileSync(new URL(relative,import.meta.url),'utf8'))
const material = read('../../../services/content-service/src/main/resources/local-skills/local-skills-v1.json')
const id = 'skill_' + 'a'.repeat(32)
const round = () => ({attemptId:id,paper:'CET4',status:'RUNNING',remainingMs:180000,selections:[-1,-1,-1,-1],
  questions:material.papers.CET4.map(({skill,stem,options}) => ({skill,stem,options}))})
const envelope = (active = undefined, revision = 0) => ({data:{revision,unlocked:false,history:[],...(active ? {active} : {})}})

test('synthetic sounds occupy their own marked set and cannot masquerade as the published catalog', () => {
  const phonetics = read('../../../services/content-service/src/main/resources/local-skills/phonetics-v1.json')
  const raw = {data:{phonetics}}
  const sample = syntheticPhonetics(raw)
  assert.equal(sample.items.length,48)
  assert.equal(sample.pairs.length,17)
  assert.equal(phoneticCatalog(phonetics,phonetics.pairs),null)
  assert.equal(syntheticPhonetics({data:{phonetics:{...phonetics,scope:'PUBLISHED'}}}),null)
  phonetics.pairs[1].pairId = phonetics.pairs[0].pairId
  assert.equal(syntheticPhonetics(raw),null)
})

test('original timed questions stay out of the client self-check bank while word references agree', () => {
  assert.equal(material.scope,'LOCAL_SYNTHETIC_ONLY')
  assert.deepEqual(material.writing,writing)
  assert.deepEqual(material.dictation,read('../../../packages/domain/src/local-practice/lines.json'))
  const offline = new Set(Object.values(papers).flat().map(item => item.stem))
  const questions = Object.values(material.papers).flat()
  assert.equal(new Set(questions.map(q => q.stem)).size,12)
  for (const q of questions) {
    assert.ok(!offline.has(q.stem))
    assert.equal(q.options.filter(o => o === q.reference).length,1)
  }
})

test('self-checks require a finished replay and keep the same write across uncertain responses',async()=>{
  const saved={activity:'SHADOW',exerciseIndex:1,reflection:'again',attemptId:id,completedAt:2000,materialVersion:'local-skills-v1'}
  const answer={data:{...envelope(undefined,1).data,speaking:[saved]}}
  const posts=[],model=accountState()
  const client=bindSkillAccount(model,async(_route,input,key)=>{
    if(!input)return posts.length?answer:envelope()
    posts.push({input,key})
    if(posts.length===1)throw {status:503}
    return {data:{attemptId:id,revision:1}}
  })
  const sound={recorded:true,heard:false,reflected:false,replaying:false,recordingId:3,index:1,shadow:true}
  await client.enter()
  await client.reflect(sound,'again')
  assert.equal(posts.length,0)
  sound.heard=true
  await client.reflect(sound,'again')
  assert.equal(model.error,'unavailable')
  assert.equal(sound.reflected,false)
  await client.refresh()
  assert.deepEqual(posts[0],posts[1])
  assert.deepEqual(posts[0].input,{action:'SHADOW',reflection:'again',exerciseIndex:1,expectedRevision:0})
  assert.equal(sound.reflected,true)
  await client.reflect(sound,'done')
  assert.equal(posts.length,2)
  assert.deepEqual(model.state.speaking,[saved])
  for(const tampered of [{audio:'unexpected'},{score:1},{activity:'DICTATION'},{exerciseIndex:3},{reflection:true}]){
    assert.throws(()=>parseSkillState({data:{...answer.data,speaking:[{...saved,...tampered}]}}))
  }
  assert.throws(()=>parseSkillState({data:{...answer.data,speaking:[saved,saved]}}))
})

test('request is opt-in, reads back server state and retries with the same key after an ambiguous write', async () => {
  const model = accountState()
  const sent = []
  let revision = 0
  const skills = bindSkillAccount(model,async (path,command,key) => {
    assert.equal(path,skillsRoute)
    if (command) {
      sent.push({command,key})
      if (sent.length === 1) throw new Error('interrupted')
      revision++
      return {data:{revision,attemptId:id}}
    }
    return envelope(revision ? round() : undefined,revision)
  })
  await skills.send({action:'START',paper:'CET4'})
  assert.equal(sent.length,0)
  await skills.enter()
  await skills.send({action:'START',paper:'CET4'})
  assert.equal(model.error,'failure')
  assert.equal(model.state.revision,0)
  await skills.refresh()
  assert.deepEqual(sent[0],sent[1])
  assert.deepEqual(sent[0].command,{action:'START',paper:'CET4',expectedRevision:0})
  assert.equal(model.state.active.attemptId,id)
  assert.equal(model.seconds,180)
})

test('countdown and stale state never submit a client score or advance the owner clock', async () => {
  let time = 1000
  const model = accountState(), actions = []
  const skills = bindSkillAccount(model,async (_,command) => {
    if (command) { actions.push(command); throw {status:409} }
    return envelope({...round(),remainingMs:3000},4)
  },() => time)
  await skills.enter()
  time += 1200
  await skills.tick()
  assert.equal(model.seconds,2)
  await skills.forRound('CHOOSE',1,2)
  assert.equal(model.error,'stale')
  assert.deepEqual(actions,[{action:'CHOOSE',question:1,option:2,attemptId:id,expectedRevision:4}])
  await skills.refresh()
  time += 3200
  await skills.tick()
  assert.equal(actions.length,1)
  assert.equal(model.state.history.length,0)
})

test('denials clear visible state, late callbacks after unmount cannot restore another user', async () => {
  const model = accountState()
  let resolve
  const skills = bindSkillAccount(model,() => new Promise(done => {resolve = done}))
  const pending = skills.enter()
  skills.leave()
  resolve(envelope(round(),3))
  await pending
  assert.equal(model.state,undefined)
  assert.equal(model.enabled,false)
  let allowed = true
  const later = bindSkillAccount(model,async () => {
    if (!allowed) throw {status:403}
    return envelope(round())
  })
  await later.enter()
  allowed = false
  await later.refresh()
  assert.equal(model.error,'denied')
  assert.equal(model.state,undefined)
})

test('verify sealed view and persisted history before displaying either', () => {
  for (const change of [
    r => {r.questions[0].reference='secret'},
    r => {r.questions[0].options=[]},
    r => {r.attemptId='invalid'},
    r => {r.remainingMs=-1},
    r => {r.selections[2]=3},
  ]) {
    const invalid = structuredClone(round())
    change(invalid)
    assert.throws(() => parseSkillState(envelope(invalid)))
  }
  const result = {attemptId:id,activity:'WRITING',completedAt:9999,materialVersion:'local-skills-v1',
    exerciseIndex:1,matched:false,reflection:'again'}
  assert.equal(parseSkillState({data:{...envelope().data,history:[result]}}).history[0].matched,false)
  assert.throws(() => parseSkillState({data:{...envelope().data,history:[{...result,reflection:'score'}]}}))
})

test('pair practice uses only local English synthesis, ignores stale callbacks and never speaks free text', () => {
  const voices = [{lang:'en-US',localService:false},{lang:'zh-CN',localService:true}]
  const played = []
  const source = {
    items:[{phonemeId:1,symbol:'p',exampleWord:'pen'},{phonemeId:2,symbol:'b',exampleWord:'bad'}],
    pairs:[{pairId:1,leftPhonemeId:1,rightPhonemeId:2,leftWord:'pin',rightWord:'bin'}],
  }
  globalThis.window = {speechSynthesis:{getVoices:() => voices,speak:utterance => played.push(utterance),cancel:() => {}}}
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
  try {
    const state = newDrill(), controls = bindPronunciation(state,() => source)
    controls.speak('pin')
    assert.equal(state.voice,'voiceUnavailable')
    assert.equal(played.length,0)
    voices.push({lang:'en-GB',localService:true})
    controls.speak('private free text')
    assert.equal(played.length,0)
    controls.speak('pen')
    assert.equal(played[0].voice,voices[2])
    controls.stop()
    played[0].onend()
    assert.equal(state.voice,'silent')
    controls.answer(100)
    assert.equal(state.choice,null)
    controls.answer(2)
    assert.equal(pairQuestion(source,state).matched,false)
    controls.answer(1)
    assert.equal(pairQuestion(source,state).matched,false)
    controls.next()
    assert.equal(pairQuestion(source,state).word,'bin')
    controls.answer(2)
    assert.equal(pairQuestion(source,state).matched,true)
  } finally {
    delete globalThis.window
    delete globalThis.SpeechSynthesisUtterance
  }
})
