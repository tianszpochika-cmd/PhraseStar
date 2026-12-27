// Independent cloze review, separated from the provider's prompt, order, checks and answers.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { compilePilot,pilotSource } from './lexical-pilot.mjs';
import { buildAdvanced } from './advanced-curriculum.mjs';

const digest=text=>createHash('sha256').update(text).digest('hex');
function worksheet(name,scope) {
  const order=q=>digest('blind-v1:'+q.id);
  const book=name==='advanced'?buildAdvanced():compilePilot(pilotSource(name));
  if(scope==='transcript') {
    const scripts=book.placement.flatMap(p=>p.questions.filter(q=>q.dimension==='LISTENING'));
    if(scripts.some(q=>q.status!=='UNMEASURED'||!q.transcript||q.audioAssetId!==null))
      throw new Error('Requires unmeasured listening scripts');
    return {items:scripts.map((q,i)=>({...q,passage:i+1})),passages:scripts.map(q=>[q.transcript])};
  }
  if(scope==='cloze') return {items:book.lessons.flatMap(u=>u.words.flatMap(word=>word.questions.slice(1)))
    .sort((a,b)=>order(a).localeCompare(order(b)))};
  if(scope!=='course') throw new Error('Unknown review scope');
  const passages=book.lessons.map(u=>u.article.blocks.map(block=>block.text));
  const items=book.lessons.flatMap((unit,index)=>[
    ...unit.words.map(word=>word.questions[0]),...unit.grammar.questions,
    ...unit.article.reading.map(q=>({...q,passage:index+1})),
  ]);
  items.push(...book.placement.flatMap(p=>p.questions.filter(q=>q.dimension!=='LISTENING')));
  return {items,passages};
}
function publicSheet({items,passages}) {
  const tasks=items.map((q,index)=>({
    index:index+1, stem:q.stem, options:q.options.map(o=>o.label),
    ...(q.passage?{passage:q.passage}:{}),
  }));
  if(passages) return { revision:digest(JSON.stringify({passages,tasks})), passages, tasks };
  return { revision:digest(JSON.stringify(tasks)), tasks };
}
export function blindFile(name='pilot',scope='cloze') {
  return publicSheet(worksheet(name,scope));
}
export function reviewAnswers(revision,answers,name='pilot',scope='cloze') {
  const sheet=worksheet(name,scope);
  const key=publicSheet(sheet);
  if (revision!==key.revision) throw new Error('Candidate material changed');
  const selections=answers.replace(/\s+/gu,'').toLowerCase();
  if (!/^[abc]+$/.test(selections) || selections.length!==key.tasks.length)
    throw new Error('Provide one letter per question, a/b/c in display order');
  const review=[];
  for (const [index,q] of sheet.items.entries()) if (q.answerRule.correctOption!==selections[index]) review.push(index+1);
  return {revision,total:selections.length,matched:selections.length-review.length,differences:review,
    status:'PENDING_EDITORIAL_REVIEW',allowsLearning:false};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2);
  const name=args[0]==='--queue'?args.splice(0,2)[1]:'pilot';
  const scope=['--course','--transcript'].includes(args[0])?args.shift().slice(2):'cloze';
  if(!name||args.length!==2) throw new Error('Expected [--queue <name>] [--course|--transcript] --export|--check <path.json>');
  const [mode,path]=args;
  if (mode==='--export' && path?.endsWith('.json')) {
    const raw=blindFile(name,scope);
    writeFileSync(path,JSON.stringify(raw,null,2)+'\n',{flag:'wx',mode:0o600});
    console.log(JSON.stringify({revision:raw.revision,questions:raw.tasks.length}));
  } else if(mode==='--check' && path?.endsWith('.json')){
    const {revision,answers}=JSON.parse(readFileSync(path,'utf8'));
    const result=reviewAnswers(revision,answers,name,scope);
    console.log(JSON.stringify(result));
    if(result.differences.length) process.exitCode=1;
  } else throw new Error('Expected --export <new-path.json> or --check <answers.json>');
}
