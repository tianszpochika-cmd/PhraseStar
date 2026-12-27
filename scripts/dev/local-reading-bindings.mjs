// R1 / L12. Read-only by default. A binding uses the existing original synthetic publisher.
// Never publish or change courses, their content versions, source payloads or role assignments outside the scoped window.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { workbooks } from '../content/practice-workbooks.mjs'
import { workbookPracticeUnits } from '../content/local-practice-units.mjs'
import { gatewayOrigin } from './local-iam.mjs'
import { localClient } from './local-learner.mjs'
import { courseActors, grantCourseRole, verifyActors } from './local-course-roles.mjs'
import { checkDocker, containers, preparePrivateDirectory, run, withLifecycleLock } from './windows/local.mjs'

const mode = process.argv[2] ?? '--inspect'
assert(process.argv.length <= 3 && ['--inspect','--bind-first','--bind','--readback'].includes(mode))
assert.equal(gatewayOrigin, 'http://127.0.0.1:18070')
const copies = workbookPracticeUnits(workbooks())
assert(copies.length === 181 && copies.every(d => /^lab[.]practice[.]workbook[.][abc][12][.][1-9][0-9]?$/.test(d.contentCode)))
const codes = copies.map(d => "'" + d.contentCode + "'").join(',')
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
checkDocker()
const mysql = containers(['mysql']).mysql
assert(mysql?.healthy)
function sql(schema, input) {
  assert(['iam_service', 'content_service'].includes(schema))
  return run('docker',['exec','-i',mysql.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -NB --raw --default-character-set=utf8mb4 ' + schema], {input})
}
function read(query) {
  const raw = sql('content_service','START TRANSACTION READ ONLY; ' + query + '; COMMIT;')
  return raw ? raw.split(/\r?\n/).map(line => JSON.parse(line)) : []
}
function candidates() {
  const rows = read(`SELECT JSON_ARRAY(c.content_code,v.content_version_id,v.payload_hash,c.state_version,
          v.authorization_evidence_ref,SHA2(v.payload_json,256),v.payload_json->'$.readingArticle',
          v.payload_json->'$.items[*].definition')
      FROM content_definition c JOIN content_version v ON c.content_id=v.content_id
        AND c.current_published_version_id=v.content_version_id
      WHERE c.tenant_id='platform' AND c.content_code IN (${codes}) AND v.status='PUBLISHED'
        AND v.published_at IS NOT NULL AND v.archived_at IS NULL
        AND v.rights_source_code='LOCAL-SYNTHETIC-COURSE-V1' AND v.rights_license_code='LOCAL-TEST-ONLY'
        AND v.copyright_status='ACTIVE' AND v.rights_allows_learning=1
        AND (v.rights_starts_at IS NULL OR v.rights_starts_at<=UTC_TIMESTAMP(6))
        AND (v.rights_expires_at IS NULL OR v.rights_expires_at>UTC_TIMESTAMP(6))
        AND JSON_TYPE(v.rights_permitted_channels)='ARRAY'
        AND 'LEARNER' MEMBER OF(v.rights_permitted_channels) AND 'ASSESSMENT' MEMBER OF(v.rights_permitted_channels)
        AND LENGTH(TRIM(v.editor))>0 AND LENGTH(TRIM(v.first_reviewer))>0
        AND LENGTH(TRIM(v.final_reviewer))>0 AND LENGTH(TRIM(v.publisher))>0
        AND v.editor NOT IN(v.first_reviewer,v.final_reviewer,v.publisher)
        AND v.first_reviewer NOT IN(v.final_reviewer,v.publisher) AND v.final_reviewer<>v.publisher
        AND v.payload_json->>'$.readingRuleSeal' REGEXP '^[0-9a-fA-F]{64}$'`)
  assert.equal(rows.length, copies.length)
  return copies.map(({contentCode,content}) => {
    const [,contentVersionId,expectedHash,expectedStateVersion,evidence,payloadHash,article,groups] =
      rows.find(([code]) => code === contentCode)
    assert(Number.isSafeInteger(contentVersionId) && contentVersionId > 0 && /^[0-9a-f]{64}$/i.test(expectedHash))
    assert(Number.isSafeInteger(expectedStateVersion) && expectedStateVersion > 0 && evidence === content.authorizationEvidenceRef)
    assert(article.articleId === content.readingArticle.articleId && article.cefrLevel === content.targetLevel)
    assert.equal(article.blocks.length, content.readingArticle.blocks.length)
    for (const [i, b] of article.blocks.entries()) {
      const original = content.readingArticle.blocks[i]
      assert(b.blockId === 'block-' + (i+1) && b.blockIndex === i && b.text === original.text && b.translation === original.translation)
    }
    assert.deepEqual(groups, content.items.map(item => item.definition))
    const initial = groups.filter(g => g.skill === 'READING').map(g => String(g.questionIds[0]))
    assert([1,2].includes(initial.length))
    return {body:{contentCode,contentVersionId,expectedHash,expectedStateVersion}, payloadHash, articleId:article.articleId, initial}
  })
}
function readback(expected) {
  const rows = read(`SELECT JSON_ARRAY(g.content_code,g.content_version_id,b.resource_type,b.resource_key,g.question_item_id,
           b.payload_json->'$.articleId', b.payload_json->'$.questionId',b.payload_json->'$.evidenceBlockId',
           CAST(JSON_CONTAINS_PATH(b.payload_json,'one','$.answerRule','$.correctOption','$.explanation','$.gradableQuestions') AS UNSIGNED))
        FROM content_b3_item_binding g JOIN b3_content_experience b
          ON b.tenant_id=g.tenant_id AND b.experience_id=g.b3_experience_id AND b.resource_key=g.b3_resource_key
          AND b.resource_type=g.b3_resource_type AND b.domain_code=g.b3_domain AND b.content_version_id=g.content_version_id
        WHERE g.tenant_id='platform' AND g.b3_domain='READING' AND g.status='ACTIVE' AND b.availability='PUBLISHED'
          AND g.content_code IN (${codes})`)
  for (const {body,initial,articleId} of expected) {
    const found = rows.filter(([code]) => code === body.contentCode)
    assert.equal(found.length, 1 + initial.length)
    assert(found.every(([,v,,,,id,,,unsafe]) => v === body.contentVersionId && id === articleId && unsafe === 0))
    assert(found.some(([,,type,key,item]) => type === 'READING_ARTICLE' && key === String(articleId) && item === initial[0]))
    assert(initial.every(q => found.some(([,,type,key,item,,id,evidence]) => type === 'READING_QUESTION'
      && key === q && item === q && String(id) === q && /^block-[1-9][0-9]*$/.test(evidence))))
  }
  return {verified:expected.length, questions:expected.reduce((total,c) => total + c.initial.length, 0)}
}

const route = '/admin/content-commands/curriculum/bind-reading'
async function submit(client, unit) {
  const key = 'reading-' + digest(unit.body).slice(0,48)
  for (let attempt=0; ; attempt++) {
    try {
      const receipt = await client.call('POST',route,unit.body,[200],key)
      assert.equal(receipt.contentCode,unit.body.contentCode)
      assert.equal(receipt.contentVersionId,unit.body.contentVersionId)
      assert.equal(receipt.articleId,unit.articleId)
      assert.equal(receipt.bindingStatus,'ACTIVE')
      assert.deepEqual(receipt.questionItemIds,unit.initial)
      return receipt
    } catch (err) {
      const status = client.calls.at(-1)?.status
      if (attempt >= 3 || ![401,429].includes(status)) throw err
      if (status === 429) await wait(61000)
      else await client.call('POST','/auth/token/refresh')
    }
  }
}
async function accept() {
  const all = candidates()
  const pinned = digest(all)
  if (mode === '--inspect') return {verified:all.length,initial:all.reduce((n,c)=>n+c.initial.length,0),pinned}
  if (mode === '--readback') return {...readback(all),pinned}
  const selected = mode === '--bind-first' ? all.slice(0,1) : all
  preparePrivateDirectory()
  verifyActors(sql,{requireAll:true})
  const [alias, permission] = courseActors.find(([key]) => key === 'lab-course-publisher')
  assert.equal(permission, 'content:publish')
  const client = localClient({correlate:true})
  const cleanup = []
  let replayed = 0
  let processed = 0
  try {
    await client.start(alias)
    const {principalId} = await client.call('GET','/iam/principal/me')
    await client.call('POST',route,selected[0].body,[403],'reading-denied-' + pinned.slice(0,32))
    await client.finish()
    grantCourseRole(sql, cleanup, alias, permission, principalId)
    await client.start(alias)
    for (const unit of selected) {
      const receipt = await submit(client, unit)
      if (receipt.replayed) replayed++
      if (!processed) assert.equal((await submit(client, unit)).replayed, true)
      if (++processed % 20 === 0) console.log(JSON.stringify({processed,replayed}))
    }
    return {...readback(selected),pinned,replayed}
  } catch (err) {
    const latest = client.calls.at(-1)
    console.error(JSON.stringify({processed,kind:err.name,status:latest?.status,code:latest?.code,
      requestId:latest?.requestId,traceId:latest?.traceId,line:err.stack?.match(/local-reading-bindings\.mjs:(\d+)/)?.[1]}))
    throw new Error('Local reading binding stopped before completion')
  } finally {
    const results = await Promise.allSettled([...cleanup.map(async undo=>undo()),client.finish()])
    assert(results.every(r=>r.status==='fulfilled'))
    assert.equal(verifyActors(sql,{requireAll:true}).verified,4)
    assert.equal(digest(candidates()),pinned)
  }
}
try {
  const exec = async()=>console.log(JSON.stringify({result:'PASS',mode,...await accept()}))
  if (mode.startsWith('--bind')) await withLifecycleLock(exec)
  else await exec()
} catch(err) {
  console.error(JSON.stringify({result:'FAIL',mode,error:err.name,
    line:err.stack?.match(/local-reading-bindings\.mjs:(\d+)/)?.[1]}))
  process.exitCode=1
}
