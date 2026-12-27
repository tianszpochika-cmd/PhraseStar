// L13. Preserve manually edited usage, original teaching examples and traceable choices.
// No publication, runtime activation, owner mutation or model contact.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildCurriculum,choice,exerciseOf,lesson,lexemeOf,paper,questionGroup,readingDraftOf } from './local-curriculum.mjs';
import { buildAdvanced } from './advanced-curriculum.mjs';

const read = file => JSON.parse(readFileSync(new URL('../../'+file,import.meta.url),'utf8'));
const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const original=buildCurriculum();
const advanced=buildAdvanced();
const levels=['A1','A2','B1','B2','C1','C2'];
const queues='ai/experiments/local-qwen-v1/queues/';
const queueNames=['pilot',...readdirSync(new URL('../../'+queues,import.meta.url),{withFileTypes:true})
  .filter(row=>row.isFile() && /^[a-z][a-z0-9-]{2,36}\.json$/.test(row.name))
  .map(row=>row.name.slice(0,-5)).sort()];

function sourcePaths(name) {
  assert(queueNames.includes(name),'Unknown local intake');
  return [name==='pilot'?'ai/experiments/local-qwen-v1/lexical.json':queues+name+'.json',
    'content/curriculum/tracks/lexical-'+name+'.json',
    'content/curriculum/tracks/lexical-'+(name==='pilot'?'':name+'-')+'lessons.json',
    'content/assessments/lexical-'+name+'-placement.json'];
}
export function pilotSource(name='pilot') {
  const [queue,words,lessons,placement]=sourcePaths(name);
  const registry=read(queue);
  if(name!=='pilot') {
    assert(registry.queue===name && registry.status==='DRAFT_ONLY' && registry.language==='en-US');
    assert(Number.isSafeInteger(registry.version) && registry.version>0);
  }
  return {
    name,words:read(words),lessons:read(lessons),placement:read(placement),
    groups:registry.batches,
  };
}

function text(value) {
  assert(typeof value==='string' && value.trim() && value.length<=1024 && !/[<>\u0000-\u001f@]|https?:\/\//iu.test(value));
  return value;
}
function distinct(set,value) {
  assert(!set.has(value),'Duplicate source: '+String(value).slice(0,60));
  set.add(value);
}
function definition(input) {
  const terms=new Map();
  for (const batch of input.groups) {
    assert.equal(batch.length,3);
    for (const [word,pos,meaning,level] of batch) {
      assert(!terms.has(word) && /^[a-z]{2,24}$/.test(word) && levels.includes(level));
      assert(['NOUN','VERB','ADJ','ADV','PREP'].includes(pos) && text(meaning));
      terms.set(word,{word,pos,meaning,level,group:batch.map(row=>row[0])});
    }
  }
  assert.deepEqual([...terms.keys()].sort(),Object.keys(input.words).sort());
  return terms;
}
function entry(row,term,block,wordSeen,sentenceSeen) {
  const [phrase,cn,examples,quiz]=row;
  const {word,pos,meaning}=term;
  distinct(wordSeen,word);
  assert(row.length===4 && normalize(text(phrase)).split(' ').includes(word) && /\p{Script=Han}/u.test(text(cn)));
  assert(examples.length===2 && quiz.length===5);
  for (const pair of examples) {
    assert.equal(pair.length,2);
    const [en,zh]=pair.map(text);
    assert(/[.!?]$/.test(en) && /[。？！]$/u.test(zh) && /\p{Script=Han}/u.test(zh) && !/[a-zA-Z]{2}/u.test(zh));
    assert.equal(normalize(en).split(' ').filter(w=>w===word).length,1,'Expected one exact word per cloze');
    distinct(sentenceSeen,normalize(en));
    distinct(sentenceSeen,normalize(zh));
  }
  quiz.forEach(text);
  return [word,pos,meaning,phrase,cn,block];
}

function compileOne(input,catalogue) {
  const terms=definition(input);
  const previous=catalogue.flatMap(pack=>pack.lessons);
  const expected=levels.filter(level=>[...terms.values()].some(term=>term.level===level));
  const wordSeen=new Set(previous.flatMap(u=>u.words.map(w=>w.headword)));
  const sentenceSeen=new Set(previous.flatMap(u=>u.article.blocks.flatMap(b=>[normalize(b.text),normalize(b.translation)])));
  for (const u of previous) for (const w of u.words) for (const ex of w.examples??[]) {
    sentenceSeen.add(normalize(ex.en));sentenceSeen.add(normalize(ex.cn));
  }
  const titles=new Set(previous.map(u=>normalize(u.title)));
  const articleIds=new Set(previous.map(u=>u.article.articleId));
  const codes=new Set(previous.map(u=>u.id));
  const topics=new Set(previous.map(u=>normalize(u.grammar.topic)));
  const seenStems=new Set(catalogue.flatMap(pack=>pack.placement.flatMap(p=>p.questions.map(q=>normalize(q.stem)))));
  for (const u of previous) for (const q of [...u.article.reading,...u.grammar.questions,...u.words.flatMap(w=>w.questions)])
    seenStems.add(normalize(q.stem));
  const last=new Map();
  const lessons=input.lessons.map((source,i)=>{
    const {terms:links,level,more,reference,...data}=source;
    assert(levels.includes(level) && /^[a-z][a-z-]{1,36}$/.test(data.id));
    assert(Number.isInteger(data.articleId) && data.articleId>=430101 && data.articleId<440000);
    distinct(codes,'local.en.'+data.id);
    distinct(articleIds,data.articleId);
    distinct(titles,normalize(data.title));
    distinct(topics,normalize(text(data.grammar.topic)));
    [data.title,data.goal,data.scene,data.production,reference,data.grammar.rule,data.grammar.error].forEach(text);
    for (const rows of [data.blocks,data.questions,more]) assert.equal(rows.length,3);
    assert([3,6].includes(data.grammar.examples.length));
    for (const row of data.grammar.examples) assert(row.length===4 && row[0].split('___').length===2);
    for (const row of [...data.questions,...more]) assert(row.length===5 && /\p{Script=Han}/u.test(text(row[4])));
    for (const [en,zh] of data.blocks) {
      assert(/\p{Script=Han}/u.test(text(zh)) && /[a-z]/i.test(text(en)));
      distinct(sentenceSeen,normalize(en)); distinct(sentenceSeen,normalize(zh));
    }
    const words=Object.entries(links).map(([word,block])=>{
      const def=terms.get(word);
      assert(def && def.level===level && [1,2,3].includes(block));
      assert(normalize(data.blocks[block-1][0]).split(' ').includes(word),'Missing reading evidence');
      return entry(input.words[word],def,block,wordSeen,sentenceSeen);
    });
    assert(words.length>=3);
    const unit=lesson({...data,words},level,i+1,last.has(level)?[last.get(level)]:[]);
    last.set(level,unit.id);
    unit.reference=reference;
    for (const word of unit.words) {
      const term=terms.get(word.headword);
      const [,,examples,quiz]=input.words[term.word];
      word.examples=examples.map(([en,cn],j)=>({en,cn,source:word.id+'.usage.'+(j+1)}));
      // Two intentionally different contexts. Keep the Chinese clue to constrain the intended sense.
      const contexts=word.examples.map(({en,cn},j)=> {
        const stem=en.replace(new RegExp('\\b'+term.word+'\\b','i'),'___')+'（'+cn+'）';
        const alternatives=[term.word,...term.group.filter(other=>other!==term.word)];
        return choice(word.id+'.context.'+(j+1),stem,alternatives,en+' '+cn);
      });
      word.questions=questionGroup(word.id,level,[choice(word.id+'.sense',quiz[0],quiz.slice(1,4),quiz[4]),...contexts]);
    }
    unit.article.reading.push(...questionGroup(unit.id+'.interpret',level,more.map(([stem,a,b,c,why],j)=>({
      ...choice(unit.id+'.interpret.'+(j+1),stem,[a,b,c],why),
      itemId:data.articleId*100+4+j,evidenceBlockId:'block-'+(j+1),
    }))));
    return unit;
  });
  assert.equal(lessons.flatMap(u=>u.words).length,terms.size);
  const placement=input.placement.map(row=>{
    const form=paper(row);
    const prefix='local.placement.'+input.name+'.';
    for (const q of form.questions) q.id=q.id.replace('local.placement.',prefix);
    form.code=form.code.replace('local.placement.',prefix);
    return form;
  });
  assert.deepEqual(placement.map(p=>p.level),expected);
  const questions=lessons.flatMap(u=>[...u.words.flatMap(w=>w.questions),...u.article.reading,...u.grammar.questions]);
  const index=new Map(questions.map(q=>[q.id,q]));
  for (const q of [...questions,...placement.flatMap(p=>p.questions)]) {
    distinct(codes,q.id);
    distinct(seenStems,normalize(text(q.stem)));
    assert.equal(new Set(q.options.map(o=>normalize(text(o.label)))).size,3);
    assert(q.options.some(o=>o.optionId===q.answerRule.correctOption));
    if (q.variantIds) {
      text(q.explanation);
      assert([2,5].includes(q.variantIds.length) && new Set([...q.variantIds,q.id]).size===q.variantIds.length+1);
      for (const alias of q.variantIds) assert(index.get(alias)?.skill===q.skill && index.get(alias).variantIds.includes(q.id));
    } else {
      text(q.explanation['zh-CN']); text(q.explanation['en-US']);
      if (q.dimension==='LISTENING') assert(text(q.transcript) && q.status==='UNMEASURED' && q.audioAssetId===null);
    }
  }
  const provenance={...structuredClone(original.provenance),input:sourcePaths(input.name)};
  if(input.name==='pilot') Object.assign(provenance,{
    model:'Qwen4-35B-A3B-Q4_K_M + GPT-6 (Codex)',prompt_version:'lexical-examples-en-zh-1.0.0'});
  return {version:1,provenance,lessons,placement};
}

export function compilePilot(input=pilotSource()) {
  const catalogue=[original,advanced];
  sourcePaths(input.name);
  for (const name of queueNames) {
    if (name===input.name) return compileOne(input,catalogue);
    catalogue.push(compileOne(pilotSource(name),catalogue));
  }
}

export function pilotDrafts(input=pilotSource(),{preview=false}={}) {
  const curriculum=compilePilot(input);
  const included=curriculum.placement.map(p=>p.level).filter(level=>!preview||levels.indexOf(level)<3);
  assert(included.length,'No levels supported for this editor');
  curriculum.lessons=curriculum.lessons.filter(u=>included.includes(u.level));
  curriculum.placement=curriculum.placement.filter(p=>included.includes(p.level));
  const chapters=included.map(level=>({id:'DAILY_ENGLISH.'+level,level,version:1,
    lessons:curriculum.lessons.filter(u=>u.level===level).map(u=>({id:u.id,version:1}))}));
  curriculum.tracks=[{goal:'DAILY_ENGLISH',levels:included,chapters,lessonIds:chapters.flatMap(ch=>ch.lessons.map(u=>u.id))}];
  const items=[];
  const {sourceCode,licenseCode}=curriculum.provenance;
  for (const unit of curriculum.lessons) {
    const contentCode='VOCAB-PHASE1';
    for (const word of unit.words) {
      const lexeme=lexemeOf(unit,word);
      lexeme.senses[0].examples=word.examples;
      items.push({contentCode,lexeme});
    }
    items.push({contentCode,item:{kind:'GRAMMAR_POINT',stem:unit.grammar.topic,sourceCode,licenseCode,
      fields:{rule:unit.grammar.rule,commonError:unit.grammar.error,cefr:unit.level,lesson:unit.id}}});
    for (const q of [...unit.words.flatMap(w=>w.questions),...unit.grammar.questions]) items.push({contentCode,item:exerciseOf(q)});
  }
  const batches=[];
  for (let i=0;i<items.length;i+=100) batches.push({dryRun:true,items:items.slice(i,i+100)});
  return {curriculum,drafts:{batches,readings:curriculum.lessons.map(u=>readingDraftOf(u,true))}};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const args=process.argv.slice(2);
  const name=args[0]==='--queue'?args.splice(0,2)[1]:'pilot';
  assert(name);
  const preview=args[0]==='--export-preview';
  const book=pilotDrafts(pilotSource(name),{preview});
  if (args.length) {
    assert(args.length===2 && (preview||args[0]==='--export-review') && args[1].endsWith('.json'));
    writeFileSync(args[1],JSON.stringify(book,null,2)+'\n',{flag:'wx',mode:0o600});
  }
  const {lessons,placement}=book.curriculum,words=lessons.flatMap(u=>u.words);
  console.log(JSON.stringify({queue:name,pending:true,preview,lessons:lessons.length,words:words.length,
    examples:words.flatMap(w=>w.examples).length,lexical:words.flatMap(w=>w.questions).length,
    grammar:lessons.flatMap(u=>u.grammar.questions).length,reading:lessons.flatMap(u=>u.article.reading).length,
    placement:placement.flatMap(p=>p.questions).length,unmeasured:placement.flatMap(p=>p.questions)
      .filter(q=>q.status==='UNMEASURED').length,allowsLearning:false}));
}
