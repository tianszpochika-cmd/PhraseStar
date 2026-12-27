import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../scripts/dev/register-typescript.mjs'
const form=await import('../src/domain/editorial-item.ts')
const reading=await import('../src/domain/editorial-reading.ts')
const base={itemId:'q-1',kind:'QUESTION',stem:'I ___ a book.',stateVersion:4,availability:'DRAFT',
  fields:{options:['read','reads'],answerIndex:0,explanation:'Use read.',cefr:'A2',skill:'agreement',
    extra:{retained:true},authoringId:'example.1',variantIds:['prior.group']}}
test('editing one field does not flatten unknown keys or create unrelated legacy defaults',()=>{
  const draft=form.draftFor(base)
  assert.equal(form.issue(draft,[],base),undefined)
  assert.deepEqual(form.editedFields(draft,base),base.fields)
  draft.options[1]='reading'
  assert.deepEqual(form.editedFields(draft,base),{...base.fields,options:['read','reading']})
  assert.equal(base.fields.options[1],'reads')
  assert.deepEqual(base.fields.extra,{retained:true})
  assert.equal(form.unsupportedFields({...base,fields:{options:[{label:'one'}]}}),true)
  assert.equal(form.unsupportedFields({...base,fields:{explanation:{en:'x'}}}),true)
})
test('choice bounds, unique options, removal and trial grading',()=>{
  const d=form.draftFor(base)
  d.variantIds=[]
  d.options=['A',' a ']
  assert.equal(form.issue(d),'badOptions')
  d.options=['A','B','C']
  d.answerIndex=2
  form.removeOption(d,0)
  assert.equal(d.answerIndex,1)
  assert.equal(form.trial(d,1),true)
  assert.equal(form.trial(d,0),false)
  d.options.push('D')
  form.removeOption(d,1)
  assert.equal(d.answerIndex,-1)
  assert.equal(form.issue(d),'needAnswer')
  d.options=Array.from({length:9},(_,index)=>String(index))
  assert.equal(form.issue(d),'badOptions')
})
test('typed answer formats preserve alternatives and answer order even with repeated tokens',()=>{
  for(const kind of ['FILL_BLANK','CORRECTION','TRANSFORM']){
    const d=form.draftFor(base)
    form.setFormat(d,kind)
    assert.equal(form.issue(d),'needAccepted')
    d.acceptedAnswers=['A book.','One book.']
    assert.equal(form.trial(d,'  ONE   BOOK. '),true)
    assert.equal(form.trial(d,'One.'),false)
    const payload=form.editedFields(d,base)
    assert(!('answerIndex' in payload)&&!('options' in payload))
    assert.deepEqual(payload.acceptedAnswers,d.acceptedAnswers)
    assert.deepEqual(payload.extra,{retained:true})
  }
  const order=form.draftFor()
  form.setFormat(order,'REORDER')
  order.wordBank=['The','bus','is','the','last']
  assert.equal(form.trial(order,[0,1,2,3,4]),true)
  assert.equal(form.trial(order,[0,1,2,0,4]),false)
})
test('only compatible variants and evidence are bound to a concrete owner version',()=>{
  const q=form.draftFor()
  Object.assign(q,{stem:'We ___ maps.',skill:'agreement',cefr:'A2',variantIds:['q-1'],answerIndex:0,options:['read','reads']})
  const p={itemId:'p-1',kind:'PASSAGE',stateVersion:7,availability:'DRAFT',fields:{paragraphs:['Reading one','Reading two']}}
  const rows=[base,p]
  form.selectPassage(q,p)
  assert.equal(form.issue(q,rows),'badEvidence')
  q.evidenceBlockId='block-2'
  assert.equal(form.issue(q,rows),undefined)
  const fields=form.editedFields(q,undefined,rows)
  assert.deepEqual(fields.variantVersions,[4])
  assert.equal(fields.passageVersion,7)
  for(const change of [{skill:'other'},{cefr:'B1'},{difficulty:2}]) {
    assert.equal(form.issue({...q,...change},rows),'badVariant')
  }
  assert.equal(form.issue({...q,variantIds:['invalid']},rows),'badVariant')
  assert.equal(form.issue({...q,variantIds:['q-1','q-1']},rows),'badVariant')
})
test('restore uses the open item revision and cannot transplant redacted or unavailable versions',()=>{
  const old={kind:'QUESTION',stem:'Older',stateVersion:1,fields:{options:['a','b'],answerIndex:1},withheld:false}
  const restored=form.restoreRevision(base,old)
  assert.equal(restored.stateVersion,4)
  assert.equal(restored.stem,'Older')
  assert.deepEqual(restored.fields.extra,base.fields.extra)
  assert.equal(base.stem,'I ___ a book.')
  for(const change of [{kind:'EXERCISE'},{withheld:true},{stateVersion:4}])assert.throws(()=>form.restoreRevision(base,{...old,...change}))
  for(const availability of ['ARCHIVED','IN_REVIEW'])assert.throws(()=>form.restoreRevision({...base,availability},old))
})
test('all non-quiz types have dedicated authoring and remain distinct records',()=>{
  for(const [kind,fields] of Object.entries({
    PASSAGE:{paragraphs:['She swims.'],translations:['她游泳。']},EXAMPLE:{translation:'她游泳。'},
    GRAMMAR_POINT:{rule:'Use a present-tense verb.'},DICTATION:{acceptedAnswers:['She swims.'],mediaAssetId:'local-demo'},
    SHADOWING:{promptText:'She swims.',mediaAssetId:'local-demo'},
  })){
    const d=form.draftFor(undefined,kind)
    d.stem='She swims.'
    assert(form.issue(d))
    Object.assign(d,fields)
    assert.equal(form.issue(d),undefined)
    assert.deepEqual(form.editedFields(d),fields)
  }
})
test('sealed reading compiles a closed B9 shape and never exports answers in public items',()=>{
  const set=reading.blankReading()
  set.summary='Find the place.'
  set.blocks=[{text:'It rains.',translation:'下雨了。'},{text:'She waits inside.',translation:'她在室内等候。'}]
  Object.assign(set.questions[0],{stem:'Where does she wait?',options:['Inside','Outside'],answerIndex:0,block:1})
  const code='lab.editorial.read'
  const payload=reading.compileReading(set,code)
  assert.equal(payload.gradableQuestions[0].answerRule.correctOption,'a')
  assert.equal(payload.gradableQuestions[0].evidenceBlockId,'block-2')
  assert.equal(payload.readingArticle.blocks.length,2)
  assert.doesNotMatch(JSON.stringify(payload.items),/Inside|Outside|answerRule|evidenceBlockId|translation|gradableQuestions|readingArticle/)
  reading.removeBlock(set,0)
  assert.equal(set.questions[0].block,0)
  set.blocks.push({text:'It is dry.',translation:'这里很干燥。'})
  reading.removeBlock(set,0)
  assert.equal(reading.readingIssue(set,code),'badEvidence')
  assert.throws(()=>reading.compileReading(set,code))
})
