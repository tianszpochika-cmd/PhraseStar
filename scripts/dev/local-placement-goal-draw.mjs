// L36-02: controlled A2 comparison using server-read targets, not onboarding defaults.
import assert from 'node:assert/strict'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'
import {targetedEdition} from './local-placement-editions.mjs'
import {placementHash,placementOwnerState} from './local-placement-pool-drafts.mjs'
import {localClient} from './local-learner.mjs'
import {checkDocker,containers,root,run} from './windows/local.mjs'

const goals=['FOUNDATION','COLLEGE_CET','POSTGRADUATE_ENGLISH','WORKPLACE_DAILY']
const required=[[1,2,4,5,8,9,10],[2,3,4,5,6,7],[1,3,6,7],[1,2,3,4,5,6,8,9,10]]
const source=targetedEdition()
const sessions='/assessment/placement/sessions'
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function verifyDraw(items,goal) {
  assert(goals.includes(goal))
  assert.equal(items.length,10)
  assert.equal(new Set(items.map(item=>item.itemId)).size,10)
  assert.doesNotMatch(JSON.stringify(items),/"(answerRule|answerOptionId|correctOption|explanation|skill|goalCode)"/)
  const hits=[],codes=[]
  for(const [i,item] of items.entries()){
    const group=i<3?'VOCABULARY':i<6?'BASIC_GRAMMAR':i<8?'READING':'LISTENING'
    const level=['A2','A1','B1','A2','A1','B1','A2','A1','A2','A1'][i]
    const candidates=source.items.filter(q=>q.dimension===group&&q.level===level)
    const found=candidates.find(q=>q.stem===item.stem)
    assert(found,'Item not in expected dimension and level')
    assert.deepEqual(item.options,found.options)
    if (candidates.some(q=>q.goalCode===goal))assert.equal(found.goalCode,goal)
    if (found.goalCode===goal) hits.push(i+1)
    codes.push(found.code)
  }
  assert.deepEqual(hits,required[goals.indexOf(goal)])
  assert.equal(new Set(codes).size,10)
  return {hits,codes}
}

async function exercise(mode,id){
  const create=mode==='--create'
  assert(create||mode==='--read')
  assert.match(id,/^[a-f0-9]{12}$/)
  checkDocker()
  const mysql=containers(['mysql']).mysql
  assert(mysql?.healthy)
  const facts=()=>placementOwnerState(mysql.id)
  const before=facts()
  const edition=before.editions.find(r=>r.version===before.activeVersion)
  assert(edition?.status==='PUBLISHED'&&edition.title===source.title&&edition.payloadHash===placementHash({items:source.items}))
  const proofs=[],draws=[]
  for(const [n,goal] of goals.entries()){
    const alias='goal-'+id+'-'+n
    const exists=file=>existsSync(join(root,'.runtime','local-accounts',alias+'.'+file))
    assert.equal(exists('registered'),!create)
    assert.equal(exists('json'),!create)
    const client=localClient()
    const {call}=client
    let initial
    try{
      await client.start(alias)
      if(create){
        await client.qualify()
        await call('PUT','/learner/targets',{expectedStateVersion:0,goalCode:goal,targetLevel:'A2',dailyQuotaMinutes:15,status:'ACTIVE'},[200,201])
      }
      const target=await call('GET','/learner/targets')
      assert(target.status==='ACTIVE'&&target.goalCode===goal&&target.targetLevel==='A2'&&target.dailyQuotaMinutes===15)
      if(create){
        const key=randomUUID()
        initial=await call('POST',sessions,{},[201],key)
        const replay=await call('POST',sessions,{},[200,201],key)
        assert.equal(replay.sessionId,initial.sessionId)
        assert.deepEqual(replay.items,initial.items)
        assert.deepEqual(replay.contentPin,initial.contentPin)
      }
      const latest=await call('GET',sessions+'/latest')
      if(create)assert.equal(latest.sessionId,initial.sessionId)
      else assert.equal(latest.status,'COMPLETED')
      const detail=await call('GET',sessions+'/'+encodeURIComponent(latest.sessionId))
      assert.equal(detail.targetPin.targetVersion,target.stateVersion)
      assert.equal(detail.contentPin.contentVersionId,edition.contentId)
      assert.equal(detail.contentPin.contentEpoch,edition.version)
      assert.match(detail.contentPin.snapshotHash,/^[a-f0-9]{64}$/)
      assert(detail.contentPin.snapshotId.startsWith('snap_local.placement.'+edition.contentId+'-'))
      const {hits,codes}=verifyDraw(detail.items,goal)
      if(create)assert.deepEqual(initial.items,detail.items)
      if(!create){
        const report=await call('GET','/assessment/placement/reports/'+latest.completedResult.reportId+'?include=review')
        assert.deepEqual(report.review.items.map(item=>item.stem),detail.items.map(item=>item.stem))
      }
      proofs.push({goal,hits,draw:sha([codes,detail.contentPin])})
      draws.push(codes)
    } finally {await client.finish()}
    if(create){
      const result=JSON.parse(run(process.execPath,['scripts/dev/local-first-day.mjs',alias,'15'],{timeout:180000}))
      assert(result.result==='PASS'&&result.reviewed===10&&result.tasks>0)
    }
    await wait(1000)
  }
  assert.deepEqual(facts(),before)
  const differences=draws.flatMap((left,i)=>draws.slice(i+1).map(right=>left.filter((code,k)=>right[k]!==code).length))
  const minimum=[3,1,7,3,5,3]
  assert(differences.length===minimum.length&&differences.every((d,i)=>d>=minimum[i]))
  return {result:'PASS',id,mode,version:edition.version,target:'A2',proofs,differences,transcriptsOnly:true}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [mode,value,...rest]=process.argv.slice(2)
  assert(!rest.length&&(mode==='--create'&&!value||mode==='--read'&&value))
  const id=value??randomBytes(6).toString('hex')
  try{console.log(JSON.stringify(await exercise(mode,id)))}
  catch(error){
    console.error(JSON.stringify({result:'FAIL',id,name:error.name,line:error.stack?.split('\n').find(l=>l.includes('local-placement-goal-draw.mjs:'))}))
    process.exitCode=1
  }
}
