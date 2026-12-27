// L33. Compare the payload and publication version with the preceding rights read.
// Queries never export raw payloads. A change in any member blocks success.
import assert from 'node:assert/strict'
import {isDeepStrictEqual} from 'node:util'
import {run} from '../dev/windows/local.mjs'
import {publishedRows} from '../dev/local-workbook-fixtures.mjs'

export function comparePublication(draft,title,payload) {
  const expected=draft.content
  assert(title===expected.title && /^[a-f0-9]{64}$/i.test(payload.readingRuleSeal))
  for (const key of ['items','summary','contentLocale','targetLevel','gradableQuestions'])
    assert(isDeepStrictEqual(expected[key],payload[key]),'Different published field: '+key)
  const blocks=payload.readingArticle?.blocks
  assert(Array.isArray(blocks)&&blocks.length===expected.readingArticle.blocks.length)
  assert.equal(payload.readingArticle.articleId,expected.readingArticle.articleId)
  for(const [index,block] of blocks.entries()){
    const original=expected.readingArticle.blocks[index]
    assert(block.blockIndex===index&&block.blockId==='block-'+(index+1)&&block.text===original.text&&
      block.translation===original.translation,'Reading block changed')
  }
}
export function verifyPublications(container,drafts) {
  assert(drafts.length>0 && drafts.every(d=>/^lab[.]practice[.][a-z0-9._-]{1,100}$/.test(d.contentCode)))
  const selected=new Map(drafts.map(d=>[d.contentCode,d]))
  assert.equal(selected.size,drafts.length)
  const rights=new Map(publishedRows(container).map(row=>[row[0],row]))
  const ids=drafts.map(d=>"'"+d.contentCode+"'").join(',')
  const query="SELECT JSON_ARRAY(d.content_code,d.title,CAST(v.content_version_id AS CHAR),v.payload_json,SHA2(v.payload_json,256)) "+
    "FROM content_definition d JOIN content_version v ON d.content_id=v.content_id "+
    "AND d.current_published_version_id=v.content_version_id WHERE d.tenant_id='platform' AND d.content_code IN ("+ids+");"
  const raw=run('docker',['exec','-i',container,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -NB --raw --default-character-set=utf8mb4 content_service'],
    {input:'START TRANSACTION READ ONLY; '+query+' COMMIT;'})
  let exercises=0
  for(const line of raw.split(/\r?\n/)) {
    const [code,title,id,payload,hash]=JSON.parse(line)
    const draft=selected.get(code)
    const right=rights.get(code)
    assert(draft&&right&&right[1]===id&&right[4]===draft.content.authorizationEvidenceRef&&hash===right[5],
      'Unpublished, stale, mismatched or missing grant')
    comparePublication(draft,title,payload)
    exercises+=payload.gradableQuestions.length
    selected.delete(code)
  }
  assert.equal(selected.size,0)
  return {lessons:drafts.length,exercises}
}
