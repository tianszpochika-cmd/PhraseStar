import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {scopedRestore} from '../../scripts/dev/local-course-roles.mjs'
import {comparePublication} from '../../scripts/content/local-publication-audit.mjs'
import {workbookPracticeUnits} from '../../scripts/content/local-practice-units.mjs'
import {workbooks} from '../../scripts/content/practice-workbooks.mjs'

test('L33 exact actor, original grants and expected permission must agree before recovery',()=>{
  const name='lab-course-first'
  const permission='content:review:first'
  const marker='lab-'+name+'-0000000000@local.invalid'
  const note={alias:name,permission,version:1,marker:createHash('sha256').update(marker).digest('hex'),
    owner:'1'.repeat(64),original:'2'.repeat(64)}
  const sql=scopedRestore(name,permission,note,marker)
  for(const clause of ["roles='learner'",'SHA2(principal_id,256)','SHA2(SUBSTRING(permissions,',
    'BINARY LEFT(permissions,','SHA2(permissions,256)'])assert(sql.includes(clause))
  assert.throws(()=>scopedRestore(name,'content:publish',note,marker))
  assert.throws(()=>scopedRestore(name,permission,note,marker.replace('0','1')))
  assert.throws(()=>scopedRestore(name,permission,{...note,owner:'invalid'},marker))
  assert.throws(()=>scopedRestore('unrelated',permission,note,marker))
})
test('L33 readback rejects altered original text, translations, variant ordering and answers',()=>{
  const [draft]=workbookPracticeUnits(workbooks())
  const source=draft.content
  const copy=structuredClone(source)
  copy.readingRuleSeal='a'.repeat(64)
  copy.readingArticle.blocks.forEach((block,i)=>Object.assign(block,{blockIndex:i,blockId:'block-'+(i+1)}))
  comparePublication(draft,source.title,copy)
  for(const mutate of [
    value=>{value.gradableQuestions[0].stem='Other question'},
    value=>{value.gradableQuestions[0].answerRule.correctOption='other'},
    value=>value.items[0].definition.questionIds.reverse(),
    value=>{value.readingArticle.blocks[0].translation='新译文'},
    value=>{value.readingArticle.blocks[0].blockId='block-2'},
    value=>{value.readingRuleSeal=null},
  ]){
    const changed=structuredClone(copy)
    mutate(changed)
    assert.throws(()=>comparePublication(draft,source.title,changed))
  }
})
