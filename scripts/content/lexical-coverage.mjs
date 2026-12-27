// Report the active local *candidate* catalogues only. Ignore repeated blocks, model caches and audio claims.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { buildCurriculum } from './local-curriculum.mjs';
import { buildAdvanced } from './advanced-curriculum.mjs';
import { compilePilot,pilotSource } from './lexical-pilot.mjs';
import { usageSupplement } from './usage-supplement.mjs';

const normalize=value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const targets={headwords:5000,examples:10000,grammarTopics:200,grammarQuestions:2000,
  readings:300,readingQuestions:1200,placement:300};

function count(lessons,placements) {
  const words=lessons.flatMap(lesson=>lesson.words);
  const lexical=words.flatMap(word=>word.questions);
  const grammar=lessons.flatMap(lesson=>lesson.grammar.questions);
  const readings=lessons.flatMap(lesson=>lesson.article.reading);
  const placement=placements.flatMap(form=>form.questions);
  const pairs=words.flatMap(word=>word.examples??[]);
  const all=[...lexical,...grammar,...readings];
  const byId=new Map(all.map(q=>[q.id,q]));
  const unique=(label,rows)=>assert.equal(new Set(rows).size,rows.length,'Repeated '+label);
  unique('headword',words.map(word=>normalize(word.headword)));
  unique('topic',lessons.map(lesson=>normalize(lesson.grammar.topic)));
  unique('article',lessons.map(lesson=>lesson.article.articleId));
  unique('body',lessons.map(lesson=>normalize(lesson.article.blocks.map(b=>b.text).join(' '))));
  unique('example EN',pairs.map(ex=>normalize(ex.en)));
  unique('example ZH',pairs.map(ex=>normalize(ex.cn)));
  unique('question id',[...all,...placement].map(q=>q.id));
  const variants=all.filter(q=>new Set(q.variantIds).size>=2 && q.variantIds.every(id=>{
    const alt=byId.get(id);
    return alt && alt.skill===q.skill && alt.id!==q.id && normalize(alt.stem)!==normalize(q.stem)
      && alt.variantIds.includes(q.id);
  })).length;
  const noAudio=placement.filter(q=>q.dimension==='LISTENING');
  assert(noAudio.every(q=>q.status==='UNMEASURED' && q.audioAssetId===null));
  return {headwords:words.length,examples:pairs.length,grammarTopics:lessons.length,
    grammarQuestions:grammar.length,readings:lessons.length,readingQuestions:readings.length,
    placement:placement.length,unmeasuredAudio:noAudio.length,placementText:placement.length-noAudio.length,
    vocabularyQuestions:lexical.length,practice:all.length,withTwoLinkedVariants:variants};
}

export function coverage({supplement=false,dictionary=false}={}) {
  const catalogues={everyday:buildCurriculum(),advanced:buildAdvanced(),pilot:compilePilot(),
    'frequent-02':compilePilot(pilotSource('frequent-02')),
    'upper-03':compilePilot(pilotSource('upper-03'))};
  const books=Object.values(catalogues);
  assert(books.every(book=>book.provenance.allowsLearning===false));
  const extra=[];
  if(supplement || dictionary) {
    const {rows}=usageSupplement(undefined,{dictionary});
    const index=new Map(rows.map(({lexeme})=>[lexeme.headword,lexeme]));
    for(const unit of catalogues.everyday.lessons) for(const word of unit.words) {
      const row=index.get(word.headword);
      assert(row && row.cefr===unit.level && row.pos[0]===word.pos);
      word.examples=row.senses[0].examples;
      index.delete(word.headword);
    }
    extra.push(...index.values());
  }
  const units=books.flatMap(book=>book.lessons);
  const papers=books.flatMap(book=>book.placement);
  const includeWords=(stats,additions)=>{
    stats.headwords+=additions.length;
    stats.examples+=additions.reduce((n,word)=>n+word.senses[0].examples.length,0);
    return stats;
  };
  const total=includeWords(count(units,papers),extra);
  const bySource=Object.fromEntries(Object.entries(catalogues).map(([name,book])=>[name,count(book.lessons,book.placement)]));
  if(extra.length) bySource.dictionary=includeWords(count([],[]),extra);
  const byLevel=Object.fromEntries(['A1','A2','B1','B2','C1','C2'].map(level=>[level,
    includeWords(count(units.filter(u=>u.level===level),papers.filter(p=>p.level===level)),
      extra.filter(word=>word.cefr===level))]));
  const gap=Object.fromEntries(Object.entries(targets).map(([key,target])=>[key,Math.max(0,target-total[key])]));
  return {status:'CANDIDATE_ONLY',allowsLearning:false,supplement:supplement||dictionary,dictionary,
    targets,total,gap,bySource,byLevel};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length===2 || (process.argv.length===3 && ['--supplement','--dictionary'].includes(process.argv[2])));
  console.log(JSON.stringify(coverage({supplement:process.argv[2]==='--supplement',dictionary:process.argv[2]==='--dictionary'}),null,2));
}
