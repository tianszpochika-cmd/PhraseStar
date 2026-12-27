// L36-02. Versioned, local-only metadata for the existing 30-item synthetic edition.
// No candidate pool writes, direct database changes or official publication.
import assert from 'node:assert/strict'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'
import {isDeepStrictEqual} from 'node:util'
import {syntheticEdition,targetedEdition} from './local-placement-editions.mjs'
import {placementOwnerState,placementHash} from './local-placement-pool-drafts.mjs'
import {localClient} from './local-learner.mjs'
import {gatewayOrigin,iamOrigin} from './local-iam.mjs'
import {checkDocker,containers,withLifecycleLock} from './windows/local.mjs'

const path='/admin/content-commands/placement/editions'
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const old=syntheticEdition(),next=targetedEdition()
const hash=placementHash({items:next.items})
const digest=placementHash({items:old.items})
const sequence={DRAFT:['SUBMIT','SUBMITTED'],SUBMITTED:['APPROVE','APPROVED'],APPROVED:['PUBLISH','PUBLISHED']}
const supported=['FOUNDATION','COLLEGE_CET','POSTGRADUATE_ENGLISH','WORKPLACE_DAILY']

export function inspectGoalSource(original,release) {
  assert.equal(release.source,'LOCAL_SYNTHETIC')
  assert.equal(original.items.length,30)
  assert.deepEqual(release.items.map(({goalCode,...item})=>item),original.items)
  const goals=release.items.map(item=>item.goalCode)
  assert(goals.every(goal=>supported.includes(goal)))
  assert.equal(new Set(release.items.map(row=>row.skill)).size,30)
  for(const level of ['A1','A2','B1']) for(const dimension of ['VOCABULARY','BASIC_GRAMMAR','READING','LISTENING']){
    const group=release.items.filter(item=>item.level===level&&item.dimension===dimension)
    assert.equal(group.length,['READING','LISTENING'].includes(dimension)?2:3)
    assert.equal(new Set(group.map(item=>item.goalCode)).size,group.length)
    if(dimension==='LISTENING')assert(group.every(item=>item.stem.startsWith('【文字脚本演练，不测听辨】')))
  }
  return Object.fromEntries(supported.map(goal=>[goal,goals.filter(v=>v===goal).length]))
}

function read(state){
  const active=state.editions.filter(e=>e.status==='PUBLISHED')
  assert.equal(active.length,1)
  const current=active[0]
  assert.equal(current.version,state.activeVersion)
  const tagged=state.editions.filter(e=>e.title===next.title)
  assert(tagged.length<=1,'Multiple independent tagged editions. Inspect the history before switching.')
  const target=tagged[0]
  if (target) assert(target.payloadHash===hash && target.itemCount===30)
  const live=current===target
  if(!live)assert(current.payloadHash===digest && current.title===old.title && current.itemCount===30)
  const source=live?state.editions.find(e=>e.version===target.parent):current
  assert(source?.payloadHash===digest&&source.title===old.title)
  if(live)assert.equal(source.status,'ARCHIVED')
  if(target)assert(target.parent===source.version && (live||target.version===state.latest))
  // All earlier payloads and the original bank are immutable. Include the status
  // of each unrelated draft, but allow the single active edition to be archived.
  const prior=sha([state.legacy,state.editions.filter(e=>e!==target).map(e=>e===source?{...e,status:'original'}:e)])
  return {live,source,target,prior,signature:sha([prior,hash,source.version])}
}

async function apply(args) {
  const [mode,expect,...extra]=args
  assert(!extra.length && (['--preflight','--verify'].includes(mode)&&!expect ||
    mode==='--activate'&&/^[0-9a-f]{64}$/.test(expect??'')))
  assert.equal(gatewayOrigin,'http://127.0.0.1:18070')
  assert.equal(iamOrigin,'https://127.0.0.1:18087')
  checkDocker()
  const mysql=containers(['mysql']).mysql
  assert(mysql?.healthy)
  const coverage=inspectGoalSource(old,next)
  const state=()=>placementOwnerState(mysql.id)
  const before=state()
  const baseline=read(before)
  if(mode==='--activate')assert.equal(expect,baseline.signature)
  const editor=localClient(),student=localClient(),witness=localClient()
  let stage='authorization'
  try {
    await editor.start('editor')
    await student.start('placement-versions')
    await student.call('GET',path,undefined,[403])
    const inspect=async ()=>{
      const current=state()
      const info=read(current)
      assert.equal(info.signature,baseline.signature)
      assert.deepEqual(current.actions.slice(current.actions.length-before.actions.length),before.actions)
      for(const [entry,content] of [[info.source,old],[info.target,next]]){
        if(!entry)continue
        const view=await editor.call('GET',path+'?version='+entry.version)
        assert.equal(view.activeVersion,current.activeVersion)
        assert.equal(view.revision,current.revision)
        assert.equal(view.selected.source,content.source)
        assert.equal(view.selected.status,entry.status)
        assert.equal(view.selected.version,entry.version)
        assert(isDeepStrictEqual(view.selected.items,content.items),'Stored placement body differs')
      }
      return {...info,current}
    }
    let snapshot=await inspect()
    let transition
    if(mode==='--activate'){
      if(!snapshot.live) {
        stage='pin-original'
        await witness.start('goal-pre-'+randomBytes(5).toString('hex'))
        await witness.qualify()
        await witness.call('PUT','/learner/targets',{expectedStateVersion:0,goalCode:'FOUNDATION',
          targetLevel:'A2',dailyQuotaMinutes:15,status:'ACTIVE'},[200,201])
        const open='/assessment/placement/sessions',key=randomUUID()
        const initial=await witness.call('POST',open,{},[201],key)
        assert.equal(initial.contentPin.contentVersionId,snapshot.source.contentId)
        const again=await witness.call('POST',open,{},[200,201],key)
        assert.equal(again.sessionId,initial.sessionId)
        assert.deepEqual(again.items,initial.items)
        transition=async()=>{
          await witness.call('POST',open,{},[409],key)
          const latest=await witness.call('GET',open+'/latest')
          assert.equal(latest.sessionId,initial.sessionId)
          assert.deepEqual(latest.contentPin,initial.contentPin)
          assert.deepEqual(latest.items,initial.items)
          return {samePinReplay:true,changedPin:409,originalRecovered:true}
        }
      }
      for(let i=0;i<4&&!snapshot.live;i++){
        const {target,source,current}=snapshot
        const [action,status]=target?sequence[target.status]??[]:['SAVE','DRAFT']
        assert(action,'Refuse promotion from unexpected state')
        stage=action
        const body={action,version:target?.version??source.version,expectedRevision:current.revision,
          ...(action==='SAVE'?next:{})}
        const key=randomUUID()
        const send=()=>editor.call('POST',path,body,[200],key)
        const receipt=await send()
        assert.equal(receipt.status,status)
        assert.equal(receipt.revision,current.revision+1)
        assert.equal(receipt.version,target?.version??current.latest+1)
        assert.deepEqual(await send(),receipt)
        snapshot=await inspect()
        assert.equal(snapshot.current.revision,receipt.revision)
        assert.equal(snapshot.target.status,status)
        assert.equal(snapshot.current.activeVersion,status==='PUBLISHED'?receipt.version:source.version)
        if(!snapshot.live)await wait(600)
      }
    }
    if(mode!=='--preflight')assert(snapshot.live)
    stage='recover-original'
    const crossVersion=transition?await transition():undefined
    return {result:'PASS',mode,scope:'LOCAL_SYNTHETIC_ONLY',signature:baseline.signature,coverage,
      initialVersion:baseline.source.version,activeVersion:snapshot.current.activeVersion,live:snapshot.live,
      actions:snapshot.current.revision-before.revision,retained:snapshot.current.editions.length-(snapshot.target?1:0),
      retainedLegacy:before.legacy.length,transcriptOnly:6,crossVersion}
  } catch(error){
    console.error(JSON.stringify({result:'FAIL',stage,last:editor.calls.at(-1)?.status,name:error.name,
      line:error.stack?.split('\n').find(line=>line.includes('local-placement-goals.mjs:'))}))
    process.exitCode=1
  } finally { await Promise.all([editor.finish(),student.finish(),witness.finish()]) }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const report=await withLifecycleLock(()=>apply(process.argv.slice(2)))
  if(report)console.log(JSON.stringify(report))
}
