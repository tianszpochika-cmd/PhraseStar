// Flag closely related examples for manual review. Never alter or publish an entry.
import {pathToFileURL} from 'node:url';
import {usageSupplement} from './usage-supplement.mjs';
import {buildAdvanced} from './advanced-curriculum.mjs';
import {compilePilot,pilotSource} from './lexical-pilot.mjs';

const optional=new Set('a an the i my you your it its me is was he his her she we our him their this that these those have had to for us do does did can could would should please'.split(' '));
const lemma=w=>w.length>5?w.replace(/(?:ing|ed|s)$/u,''):w;
function shortlist(sentence) {
  return [...new Set(sentence.toLowerCase().replace(/’/g,"'").replace(/n't/g,' not')
    .match(/[a-z]+/g).filter(w=>!optional.has(w)).map(lemma))];
}
export function neighbors(rows) {
  // Only compare pairs with a shared content bigram. Single-word overlaps are common in beginner material.
  const index=new Map();
  const found=[];
  for(const {part,lexeme} of rows) for(const example of lexeme.senses[0].examples) {
    const tokens=shortlist(example.en);
    const current={text:example.en,part,term:lexeme.headword,tokens};
    const candidates=new Set();
    for(let i=1;i<tokens.length;i++){
      const key=tokens[i-1]+' '+tokens[i];
      if(!index.has(key)) index.set(key,[]);
      const list=index.get(key);
      for(const previous of list) candidates.add(previous);
      list.push(current);
    }
    for(const earlier of candidates) {
      const common=tokens.filter(w=>earlier.tokens.includes(w)).length;
      const length=Math.max(tokens.length,earlier.tokens.length);
      if(common>=3 && (common===length || common>=4&&common/length>=0.8)) {
        const info=entry=>[entry.part,entry.term,entry.text];
        found.push([info(earlier),info(current)]);
      }
    }
  }
  return found;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {rows}=usageSupplement(undefined,{dictionary:true});
  for(const part of ['advanced','pilot','frequent-02','upper-03']) {
    const book=part==='advanced'?buildAdvanced():compilePilot(pilotSource(part));
    for(const lesson of book.lessons) for(const word of lesson.words)
      rows.push({part,lexeme:{headword:word.headword,senses:[{examples:word.examples}]}});
  }
  const pairs=neighbors(rows);
  console.log(JSON.stringify({examples:rows.length*2,possibleOverlap:pairs.length,pairs}));
}
