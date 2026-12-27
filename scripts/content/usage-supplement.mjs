// L13. Additional senses, collocations and example sentences for the 90-unit catalogue.
// Pure draft projection only. Never modifies lessons, posts commands or creates publication records.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync,readdirSync,readFileSync,writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildCurriculum,lexemeOf } from './local-curriculum.mjs';
import { buildAdvanced } from './advanced-curriculum.mjs';
import { compilePilot,pilotSource } from './lexical-pilot.mjs';

const parts={a1:['A1',0,30],'a2-part1':['A2',0,15],'a2-part2':['A2',15,30],b1:['B1',0,30]};
const lenses={A1:[3,12],A2:[4,16],B1:[5,20],B2:[8,22],C1:[10,26],C2:[12,30]};
// Independent reviewers identified these distractor pairs in otherwise solvable translated clozes.
const overlapping=[
  ['quickly','immediately'],['come','go'],['love','like'],['stay','live'],['nice','beautiful'],
  ['toy','ball','game'],['book','story'],['agreement','contract','arrangement'],
  ['behavior','confidence','presentation','attitude'],['drop','throw'],
  ['passenger','traveler'],['abroad','overseas'],['review','revise'],['contest','competition'],
  ['near','around'],['special','important'],
  ['finding','result','outcome','consequence','impact'],['assumption','theory'],
  ['assessment','analysis'],['assess','evaluate','examine','analyze'],
  ['indicate','reflect'],['contribute','propose'],['adequate','appropriate'],
  ['excited','pleased'],['true','correct'],
  ['disclose','reveal'],['dispute','contradict'],['reinforce','sustain'],['implication','interpretation'],
  ['verify','validate'],['concede','acknowledge'],['emphasize','exaggerate'],
  ['any','some'],['each','every'],['anyone','someone'],['anything','something'],
  ['who','what'],['all','both'],['if','when'],['toward','to'],['under','below'],
  ['everything','anything'],['beside','at','by'],['to','for'],['across','over'],
  ['past','by'],['thanks','please'],
  ['assert','contend','posit'],['assertion','contention'],['inference','corollary'],
  ['ambiguous','equivocal'],['caveat','misgiving'],['trivial','negligible'],
  ['protection','conservation'],['construction','development'],['environment','atmosphere'],
  ['remove','destroy'],['increase','rise'],['pollution','emission'],
  ['posit','presuppose','presume'],['refute','invalidate'],['rigorous','stringent'],
  ['fallacy','misconception'],['assert','reiterate'],['ambiguous','inconclusive','inconsistent'],['equivocal','inconsistent'],
  ['university','college'],['athlete','runner'],['journalist','reporter'],['barber','hairdresser'],
  ['portrait','painting'],['movie','cartoon','comic'],['trip','hike'],
  ['integration','coordination'],['authority','capacity'],['reform','amendment'],
  ['administrative','bureaucratic','operational'],['govern','regulate'],['enhance','complement'],
  ['delegation','decentralization'],
  ['depict','portray','render'],['conjure','evoke'],['illustrate','illuminate'],
  ['austere','sparse','understated'],['portrayal','rendition'],['parody','satire'],
  ['irony','satire'],['motif','imagery'],['wit','humour'],['amplify','accentuate'],
  ['render','evoke','encapsulate'],['conjure','depict'],['parody','caricature'],['encapsulate','condense'],
  ['virus','bug','mosquito','insect'],
  ['engage','attract'],['worldwide','international'],['venture','partnership'],
  ['arbitration','mediation'],['arbitrate','mediate','broker'],['deadlock','impasse'],
  ['discord','friction','dissent'],['adamant','unwavering','uncompromising','obstinate'],
  ['amicable','cordial','gracious'],['diplomatic','conciliatory','discreet'],
  ['candid','forthright','outspoken'],['belligerent','antagonistic','acrimonious'],
  ['compel','coerce'],['condemn','denounce','rebuke'],['adjourn','defer'],['endorse','champion'],
  ['optimization','enhancement'],['adjustment','modification'],['parameter','variable'],
  ['forthcoming','forthright','outspoken','candid'],['conciliatory','cordial'],
  ['belligerent','vehement'],['antagonistic','uncompromising'],
  ['oscillate','fluctuate'],['dwindle','diminish','taper'],['intensify','escalate','surge'],
  ['trigger','precipitate'],['curb','stem','constrain'],['subside','recede'],
  ['volatile','erratic'],['transient','intermittent','sporadic'],['persistent','sustained','enduring','prolonged'],
  ['momentum','impetus','catalyst'],['upturn','recovery','resurgence'],['downturn','contraction','slowdown'],
  ['celebration','ceremony','wedding'],['happiness','joy','pleasure','excitement'],
  ['especially','particularly'],['lately','recently'],['clearly','definitely','certainly'],
  ['express','communicate'],['praise','admire'],['convince','persuade'],['bother','disturb'],
];
// Later reviews can refine one queue without changing a frozen worksheet.
const localOverlap={
  'b2-07':[
    ['remarkable','extraordinary'],['greatly','truly'],['remarkably','extraordinarily'],['beam','ray'],
  ],
  'b1-07':[
    ['melody','tune'],['stepchild','stepdaughter','stepbrother'],['housemate','fellow'],
    ['sociable','thoughtful','romantic'],['legend','myth','tale'],['hero','superhero'],
    ['singing','lyrics'],['performer','guitarist','violinist','pianist','drummer'],
  ],
  'c1-06':[
    ['legislative','statutory','constitutional'],['equality','fairness'],['fairness','justice'],
    ['justice','attorney'],['formally','officially'],['freely','voluntarily'],
    ['heritage','ancestry'],['recognition','status'],['openly','publicly'],
  ],
  'b1-06':[['hiking','climbing'],['raw','ripe'],['sporting','sporty'],['championship','tournament']],
  'b2-06':[
    ['burglar','thief','criminal'],['obviously','apparently'],['deeply','strongly'],
    ['aid','assistance'],['jail','prison'],
  ],
  'c2-11':[
    ['prudent','astute','shrewd'],['resolute','stubborn'],['benevolent','considerate'],
    ['remorseful','contrite'],['dismay','disbelief'],['ordeal','plight','adversity'],
    ['disdain','contempt'],['animosity','hostility'],['astute','shrewd'],
    ['attentive','considerate','tactful'],['aloof','dismissive','condescending'],
    ['esteem','flatter'],['scorn','mock','disregard'],['strive','persevere'],
  ],
  'c1-05':[
    ['economically','efficiently','financially'],['fundamentally','primarily','essentially'],
    ['subsidize','fund'],['feasible','viable'],['substantially','significantly'],
    ['disadvantaged','deprived'],['sufficiently','adequately'],
  ],
  'a2-13':[
    ['upper','top'],['awesome','delightful','unbelievable','great'],
    ['wise','ideal'],['certain','sure'],['wide','broad'],['powerful','fierce'],
  ],
  'c2-10':[
    ['exaggeration','hyperbole'],['pretense','hearsay','speculation'],['understatement','euphemism'],
    ['credence','veracity','sincerity'],['deduce','ascertain'],['corroborate','attest'],
    ['debunk','discredit','rebut','falsify'],['mislead','deceive'],['allege','insinuate','suspect'],
    ['arguably','conceivably','ostensibly'],['markedly','decidedly'],['thereby','hence','accordingly'],
    ['defy','evade'],['ascertain','corroborate'],['deduction','presumption','speculation'],
    ['reportedly','ostensibly','merely'],
  ],
  'a2-12':[['packet','sack']],
  'b2-05':[['trainee','apprentice'],['approximately','roughly']],
  'c2-09':[
    ['pitch','inflection','intonation'],['terminology','jargon','lexicon'],['syntax','grammar'],
    ['semantics','pragmatics'],['clarity','coherence','cohesion'],['succinct','concise'],
    ['syntactic','grammatical'],['semantic','lexical'],['paraphrase','rephrase','recast','summarize'],
    ['denote','signify'],['recite','narrate','utter'],['quote','transcribe'],
    ['evasive','indirect','vague'],['idiomatic','colloquial'],
  ],
  'a2-11':[['dawn','sunrise'],['sunlight','sunshine'],['breeze','wind'],['ash','dirt','mud']],
  'b1-05':[
    ['untie','undo','unfasten'],['seatbelt','buckle'],['stiff','tight'],['roadside','seaside'],
  ],
  'c2-08':[
    ['adjacent','adjoining'],['unoccupied','deserted','vacant'],['spacious','expansive'],
    ['traverse','straddle'],['unearth','excavate'],['inhabit','occupy'],['divert','reroute'],
    ['encompass','enclose'],['intrude','encroach'],['coastline','shoreline'],
    ['isolated','scattered'],
  ],
  'c1-04':[
    ['apprehension','inhibition'],['awe','fascination'],['perceptive','observant'],
    ['disposition','temperament'],['stimulate','provoke','nurture'],['empathize','sympathize'],
    ['perception','cognition'],
  ],
  'a2-08':[['loudly','noisily'],['hopefully','perhaps'],['however','anyway'],['safely','carefully']],
  'a2-09':[['journal','log'],['typing','spelling'],['worksheet','workbook'],['drawing','diagram']],
  'b1-04':[
    ['although','though'],['quite','fairly','rather'],['beneath','below'],['mainly','partly'],
    ['generally','normally'],['completely','totally'],['forever','always'],
    ['anxious','frightened','shocked'],['guilty','ashamed'],['keen','grateful','satisfied'],
    ['delighted','satisfied'],['award','reward'],
  ],
  'b2-04':[['announce','post'],['contemporary','recent'],['podcast','program']],
  'c2-04':[['diminish','erode']],
  'c2-05':[
    ['glance','glimpse'],['twilight','dusk'],['mist','haze'],['silhouette','outline','contour'],
    ['grainy','coarse'],['luminous','radiant'],['tranquil','serene','secluded'],
    ['sparkle','shimmer','gleam','glisten','flicker'],['cloak','conceal'],['peer','squint'],
    ['derelict','dilapidated'],['immense','colossal','towering'],['bleak','desolate'],
    ['ornate','lavish'],['expanse','panorama'],['proximity','vicinity'],['glare','glow'],
    ['fade','vanish'],['glare','glance','gaze'],
  ],
  'c2-06':[
    ['interim','meantime'],['outset','onset'],['duration','span','interval'],
    ['imminent','impending'],['prior','preceding'],['perpetual','relentless','recurrent'],
    ['predate','precede'],['outlive','outlast','endure'],['herald','inaugurate'],
    ['resume','revive'],['perpetual','uninterrupted'],['interval','lapse'],
  ],
  'c2-07':[
    ['craftsmanship','workmanship'],['ability','proficiency','mastery','dexterity'],
    ['ingenuity','resourcefulness','finesse','flair','knack'],['fragile','delicate'],
    ['sturdy','durable'],['reproduce','replicate','imitate','simulate'],
    ['engrave','inscribe','carve'],['refine','polish'],['weld','join'],
    ['craftsmanship','finesse'],['craft','refine'],['weld','assemble'],
    ['mastery','finesse'],
  ],
};
const digest=value=>createHash('sha256').update(value).digest('hex');
const clean=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const path=part=>new URL('../../content/curriculum/tracks/usage-'+part+'.json',import.meta.url);
const book=buildCurriculum();
const catalogue=Object.fromEntries(Object.entries(parts).map(([part,[level,start,end]])=>[part,
  book.lessons.filter(l=>l.level===level).slice(start,end).flatMap(unit=>unit.words.map(word=>({unit,word}))),
]));

function readPack(file,extra=false) {
  const raw=readFileSync(file,'utf8');
  const data=JSON.parse(raw);
  const terms=Object.keys(extra?data.terms:data);
  const declared=[...raw.matchAll(/"([a-z]+)"\s*:\s*\[/gu)].map(match=>match[1]);
  assert.deepEqual(declared,terms,'Duplicate or malformed dictionary entry');
  return data;
}
export function usageSource() {
  return Object.fromEntries(Object.keys(parts).map(part=>[part,
    existsSync(path(part))?readPack(path(part)):{}]));
}
let previousText;
const previousWords=new Set();
function previous() {
  if(previousText) return new Set(previousText);
  const seen=new Set();
  for(const source of [book,buildAdvanced(),...['pilot','frequent-02','upper-03'].map(name=>compilePilot(pilotSource(name)))]) {
    for(const unit of source.lessons) {
      for(const block of unit.article.blocks) for(const text of [block.text,block.translation]) {
        seen.add(clean(text));
        for(const sentence of text.split(/(?<=[.!?。？！])\s*/u)) seen.add(clean(sentence));
      }
      for(const word of unit.words) {
        previousWords.add(word.headword);
        for(const example of word.examples??[]) for(const text of [example.en,example.cn]) seen.add(clean(text));
      }
    }
  }
  previousText=seen;
  return new Set(seen);
}

function words(text) { return text.match(/[a-z]+(?:['’-][a-z]+)*/gi)??[]; }
function plain(phrase,zh=false) {
  return typeof phrase==='string' && phrase.length>0 && phrase.trim()===phrase && phrase.length<=240
    && !/[<>\u0000-\u001f@]|https?:\/\//iu.test(phrase)
    && (zh? /\p{Script=Han}/u.test(phrase) && !/[a-z]{2}/i.test(phrase) : /[a-z]/i.test(phrase) && !/\p{Script=Han}/u.test(phrase));
}
function registerBundles(data,groups) {
  const root=new URL('../../content/curriculum/tracks/',import.meta.url);
  const used=new Set(previousWords);
  for(const file of readdirSync(root,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
    if(!file.name.startsWith('dictionary-') || !file.name.endsWith('.json')) continue;
    assert(file.isFile() && /^dictionary-[a-z][a-z0-9-]{2,36}\.json$/.test(file.name));
    const part=file.name.slice(11,-5);
    const bundle=readPack(new URL(file.name,root),true);
    assert.deepEqual(Object.keys(bundle).sort(),['level','queue','status','terms','version']);
    assert(bundle.queue===part && !part.startsWith('usage-') && !Object.hasOwn(groups,part) && Object.hasOwn(lenses,bundle.level)
      && bundle.version===1 && bundle.status==='DRAFT_ONLY');
    const terms=Object.entries(bundle.terms);
    assert(terms.length>0 && terms.length<=150);
    data[part]={};
    groups[part]=terms.map(([headword,[pos,...entry]])=>{
      assert(/^[a-z]{2,24}$/.test(headword) && !used.has(headword),'Duplicate or invalid new word '+headword);
      assert(['NOUN','ADJ','ADV','VERB','PREP','PRON','CONJ','DETERMINER','INTERJ'].includes(pos));
      used.add(headword);
      data[part][headword]=entry;
      const id='local.en.'+part+'.'+headword;
      return {unit:{level:bundle.level,id},word:{headword,pos,id,phrase:''}};
    });
  }
}
export function availableTargets(terms) {
  assert(terms.length && terms.every(word=>/^[a-z]{2,24}$/.test(word)),'Supply plain lower-case English headwords');
  previous();
  const groups={};
  registerBundles({},groups);
  const used=new Set([...previousWords,...Object.values(groups).flatMap(g=>g.map(({word})=>word.headword))]);
  return {alreadyPresent:used.size,available:[...new Set(terms)].filter(w=>!used.has(w)),
    occupied:[...new Set(terms)].filter(w=>used.has(w))};
}
export function usageSupplement(data=usageSource(),{partial=false,dictionary=false}={}) {
  const seen=previous(),masked=new Set(),rows=[],stats={};
  assert.deepEqual(Object.keys(data).sort(),Object.keys(parts).sort());
  const groups={...catalogue};
  data={...data};
  if(dictionary) registerBundles(data,groups);
  for(const [part,group] of Object.entries(groups)) {
    const raw=data[part],planned=new Set(group.map(({word})=>word.headword));
    for (const key of Object.keys(raw)) assert(planned.has(key),part+' unexpected word '+key);
    stats[part]={terms:Object.keys(raw).length,expected:planned.size};
    for (const {unit,word} of group) {
      const term=word.headword,level=unit.level;
      if(partial && !Object.hasOwn(raw,term)) continue;
      const row=raw[term];
      assert(Array.isArray(row) && row.length===5,'Missing or malformed word '+term);
      const [meaningEn,meaningCn,phrase,translation,examples]=row;
      const exact=text=>clean(text).split(' ').filter(s=>s===term).length===1;
      assert(plain(meaningEn) && plain(meaningCn,true) && words(meaningEn).length>=2,term+' definition');
      assert(plain(phrase) && plain(translation,true) && exact(phrase) && clean(phrase)!==clean(word.phrase)
        && words(phrase).length>=2,term+' collocation');
      assert(Array.isArray(examples) && examples.length===2,term+' example count');
      const lexeme=Object.hasOwn(parts,part)?lexemeOf(unit,word):{
        headword:term,pos:[word.pos],language:'en-US',cefr:level,collocations:[],tags:['local.en.'+part],
        sourceCode:'LOCAL-EN-DICTIONARY-V1',licenseCode:book.provenance.licenseCode,
      };
      const samples=examples.map((pair,index)=>{
        assert(Array.isArray(pair) && pair.length===2,term+' bilingual pair');
        const [en,cn]=pair;
        const context=term+' example '+(index+1);
        assert(plain(en) && plain(cn,true) && /^[A-Z].*[.!?]$/.test(en) && /[。？！]$/u.test(cn),context+' language');
        const [min,max]=lenses[level];
        assert(exact(en) && words(en).length>=min && words(en).length<=max,context+' headword or length');
        const stem=en.replace(new RegExp('\\b'+term+'\\b','i'),'___');
        assert(stem.split('___').length===2,context+' mask');
        for(const text of [en,cn]) {
          const key=clean(text);
          assert(!seen.has(key),context+' repeated sentence');
          seen.add(key);
        }
        const skeleton=clean(stem.replace('___','targetword'));
        assert(!masked.has(skeleton),context+' repeated template');
        masked.add(skeleton);
        return {en,cn,source:word.id+'.supplement.'+(index+1)};
      });
      const [a,b]=samples.map(({en})=>new Set(clean(en).split(' ').filter(s=>s!==term)));
      assert([...a].filter(s=>b.has(s)).length/Math.max(1,new Set([...a,...b]).size)<=0.6,term+' near duplicate');
      lexeme.senses=[{pos:word.pos,meaningEn,meaningCn,examples:samples}];
      lexeme.collocations.push({text:phrase,meaningCn:translation});
      rows.push({part,lexeme});
    }
  }
  return {stats,rows};
}
function ownerInputs(rows,dictionary) {
  const batches=[];
  for(let i=0;i<rows.length;i+=100) batches.push({dryRun:true,
    items:rows.slice(i,i+100).map(({part,lexeme})=>({
      contentCode:dictionary?'VOCAB-EN-LAB-'+part.toUpperCase():'VOCAB-PHASE1',lexeme,
    }))});
  return {batches,readings:[]};
}

export function usageDrafts({dictionary=false,queue}={}) {
  assert(!queue || dictionary);
  const rows=usageSupplement(undefined,{dictionary}).rows.filter(row=>Object.hasOwn(parts,row.part)!==dictionary
    && (queue===undefined || queue===row.part));
  assert(rows.length);
  return ownerInputs(rows,dictionary);
}

function sheet(part,start,length,current) {
  const dictionary=!Object.hasOwn(parts,part);
  assert(Number.isSafeInteger(start) && start>0 &&
    Number.isSafeInteger(length) && length>0 && length<=150,'Expected part, start and count');
  const {rows}=current??usageSupplement(undefined,{partial:true,dictionary});
  const byTerm=new Map(rows.filter(row=>row.part===part).map(row=>[row.lexeme.headword,row.lexeme]));
  const available=(dictionary?[...byTerm].map(([headword])=>({word:{headword}})):catalogue[part]).slice(start-1,start-1+length);
  assert.equal(available.length,length);
  const questions=available.flatMap(({word})=>{
    const lexeme=byTerm.get(word.headword);
    assert(lexeme,'Missing usage for '+word.headword);
    const candidates=dictionary?[...byTerm.values()].map(w=>({headword:w.headword,pos:w.pos[0]})):
      book.lessons.filter(unit=>unit.level===lexeme.cefr).flatMap(unit=>unit.words);
    return lexeme.senses[0].examples.map(({en,cn,source})=>{
      const ranks=new Map(candidates.map(w=>[w.headword,digest(source+':'+w.headword)]));
      const order=choice=>ranks.get(choice.headword);
      const overlap=Object.hasOwn(localOverlap,part)?overlapping.concat(localOverlap[part]):overlapping;
      const interchangeable=new Set(overlap.filter(pair=>pair.includes(word.headword)).flat());
      const others=candidates.filter(w=>!clean(en).split(' ').includes(w.headword)
        && !interchangeable.has(w.headword))
        .sort((a,b)=>Number(b.pos===lexeme.pos[0])-Number(a.pos===lexeme.pos[0])||order(a).localeCompare(order(b))).slice(0,2);
      if(dictionary && others.some(w=>w.pos!==lexeme.pos[0])) {
        // Small packs can have just one adverb of the required form. Prefer an existing
        // word of the same level and part of speech before mixing unrelated word classes.
        const reserve=book.lessons.filter(unit=>unit.level===lexeme.cefr).flatMap(unit=>unit.words)
          .filter(w=>w.pos===lexeme.pos[0] && !clean(en).split(' ').includes(w.headword)
            && !interchangeable.has(w.headword));
        for(const candidate of reserve) ranks.set(candidate.headword,digest(source+':'+candidate.headword));
        reserve.sort((a,b)=>order(a).localeCompare(order(b)));
        for(let i=0;i<others.length&&reserve.length;i++) if(others[i].pos!==lexeme.pos[0]) others[i]=reserve.shift();
      }
      assert.equal(others.length,2,'Need two independent distractors');
      const options=[word,...others].sort((a,b)=>digest('display'+order(a)).localeCompare(digest('display'+order(b))))
        .map(w=>w.headword);
      return {stem:en.replace(new RegExp('\\b'+word.headword+'\\b','i'),'___')+'（'+cn+'）',
        options,source,solution:'abc'[options.indexOf(word.headword)]};
    });
  }).sort((a,b)=>digest(a.source).localeCompare(digest(b.source)));
  const tasks=questions.map(({stem,options},i)=>({index:i+1,stem,options}));
  return {public:{revision:digest(JSON.stringify(tasks)),tasks},key:questions.map(q=>q.solution)};
}
export function usageBlind(part,start,length) {return sheet(part,start,length).public;}
export function checkUsage(part,start,length,revision,answers) {
  return checkSheet(sheet(part,start,length),revision,answers);
}
function checkSheet({public:output,key},revision,answers) {
  assert.equal(output.revision,revision,'Source changed');
  const picks=answers.toLowerCase().replace(/\s+/gu,'');
  assert(/^[abc]+$/.test(picks) && picks.length===key.length,'Expected one choice per task');
  const differences=key.flatMap((answer,i)=>picks[i]===answer?[]:[i+1]);
  return {revision,total:key.length,matched:key.length-differences.length,differences,allowsLearning:false};
}

function reviewSnapshot(current,replies,queue) {
  const sheets=[];
  for(const [part,{terms}] of Object.entries(current.stats)) {
    if(queue!==undefined && part!==queue) continue;
    const batchSize=terms<=75?terms:50;
    for(let start=1;start<=terms;start+=batchSize) {
      const size=Math.min(batchSize,terms-start+1);
      const work=sheet(part,start,size,current);
      const {revision}=work.public;
      const found=replies.filter(reply=>reply.revision===revision);
      const results=found.map(({answers})=>checkSheet(work,revision,answers));
      const matched=results.length?Math.min(...results.map(result=>result.matched)):0;
      sheets.push({part,start,terms:size,revision,total:size*2,matched,
        status:!found.length?'PENDING':matched===size*2?'MATCHED':'REVIEW_REQUIRED'});
    }
  }
  const count=sheets.reduce((n,s)=>n+s.terms,0);
  return {allowsLearning:false,terms:count,total:count*2,
    measured:sheets.reduce((n,s)=>n+(s.status==='PENDING'?0:s.total),0),
    matched:sheets.reduce((n,s)=>n+s.matched,0),sheets};
}

export function usageReviewCensus(replies) {
  return reviewSnapshot(usageSupplement(undefined,{dictionary:true}),replies);
}

export function supplementSnapshot(queue,replies) {
  assert(typeof queue==='string' && Object.hasOwn(parts,queue),'Only original usage groups may be selected');
  const current=usageSupplement();
  const rows=current.rows.filter(row=>row.part===queue);
  const planned=catalogue[queue];
  const review=reviewSnapshot(current,replies,queue);
  assert(rows.length===planned.length && review.terms===planned.length &&
    review.measured===review.total && review.matched===review.total && review.sheets.every(s=>s.status==='MATCHED'),
    'Current independent bilingual review required');
  const level=parts[queue][0],sourceCode='LOCAL-EN-USAGE-V1',licenseCode='PENDING-REVIEW';
  const contentCode='VOCAB-EN-LAB-USAGE-'+queue.toUpperCase();
  const terms={};
  const items=rows.map(({lexeme},index)=>{
    const {word}=planned[index];
    const {headword,pos,senses,collocations}=lexeme;
    assert(headword===word.headword && pos.length===1 && pos[0]===word.pos &&
      lexeme.cefr===level && lexeme.language==='en-US' && lexeme.licenseCode===licenseCode &&
      !Object.hasOwn(lexeme,'lexemeId') && !Object.hasOwn(lexeme,'expectedStateVersion'));
    assert(senses.length===1 && senses[0].pos===word.pos && senses[0].examples.length===2 &&
      collocations.length===2 && collocations[0].text===word.phrase);
    const [sense]=senses,added=collocations[1];
    terms[headword]=[sense.meaningEn,sense.meaningCn,added.text,added.meaningCn,
      sense.examples.map(({en,cn})=>[en,cn])];
    return {contentCode,lexeme:{...lexeme,sourceCode,tags:['local.en.usage.'+queue]}};
  });
  assert.deepEqual(terms,readPack(path(queue)),'Supplement source changed while loading');
  const source={level,queue,version:1,status:'DRAFT_ONLY',terms};
  const batches=[];
  for(let i=0;i<items.length;i+=100) batches.push({dryRun:true,items:items.slice(i,i+100)});
  const sourceDigest=digest(JSON.stringify(source));
  const inputDigest=digest(JSON.stringify(batches));
  const worksheets=review.sheets;
  const reviewDigest=digest(JSON.stringify({queue,sourceDigest,inputDigest,worksheets}));
  return {queue,contentCode,sourceCode,licenseCode,level,allowsLearning:false,status:'DRAFT_ONLY',
    termCount:rows.length,exampleCount:review.total,sourceDigest,inputDigest,reviewDigest,worksheets,batches};
}

// The caller supplies independent local evidence, never an editorial approval. The source digest
// binds all authored fields, including meanings and collocations which do not appear on blind sheets.
export function reviewedSnapshot(queue,replies) {
  assert(typeof queue==='string' && /^[a-z][a-z0-9-]{2,36}$/.test(queue) && !Object.hasOwn(parts,queue),
    'Only a new vocabulary pack can be selected');
  const current=usageSupplement(undefined,{dictionary:true});
  const rows=current.rows.filter(row=>row.part===queue);
  assert(rows.length>0 && rows.length===current.stats[queue].terms,'Unknown vocabulary pack');
  const review=reviewSnapshot(current,replies,queue);
  assert(review.terms===rows.length && review.measured===review.total && review.matched===review.total
    && review.sheets.every(s=>s.status==='MATCHED'),'Current independent bilingual review required');
  const {batches}=ownerInputs(rows,true);
  const contentCode='VOCAB-EN-LAB-'+queue.toUpperCase();
  const sourceCode='LOCAL-EN-DICTIONARY-V1',licenseCode='PENDING-REVIEW';
  const level=rows[0].lexeme.cefr;
  const terms={};
  for(const {lexeme} of rows) {
    const {headword,pos,senses,collocations,tags}=lexeme;
    assert(!previousWords.has(headword) && lexeme.cefr===level && lexeme.language==='en-US'
      && lexeme.sourceCode===sourceCode && lexeme.licenseCode===licenseCode
      && tags.length===1 && tags[0]==='local.en.'+queue && collocations.length===1 && senses.length===1);
    const sense=senses[0],pair=collocations[0];
    assert(pos.length===1 && pos[0]===sense.pos && sense.examples.length===2);
    terms[headword]=[sense.pos,sense.meaningEn,sense.meaningCn,pair.text,pair.meaningCn,
      sense.examples.map(({en,cn})=>[en,cn])];
  }
  const source={level,queue,version:1,status:'DRAFT_ONLY',terms};
  assert.deepEqual(readPack(new URL('../../content/curriculum/tracks/dictionary-'+queue+'.json',import.meta.url),true),
    source,'Source changed while loading');
  const sourceDigest=digest(JSON.stringify(source));
  const inputDigest=digest(JSON.stringify(batches));
  const worksheets=review.sheets;
  const reviewDigest=digest(JSON.stringify({queue,sourceDigest,inputDigest,worksheets}));
  return {queue,contentCode,sourceCode,licenseCode,level,allowsLearning:false,status:'DRAFT_ONLY',
    termCount:rows.length,exampleCount:review.total,sourceDigest,inputDigest,reviewDigest,worksheets,batches};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const args=process.argv.slice(2);
  if(args[0]==='--available') {
    console.log(JSON.stringify(availableTargets(args.slice(1).flatMap(t=>t.trim().split(/\s+/)))));
  } else if(!args.length || (args.length===1 && ['--progress','--dictionary'].includes(args[0]))) {
    const {stats,rows}=usageSupplement(undefined,{partial:args[0]==='--progress',dictionary:args[0]==='--dictionary'});
    console.log(JSON.stringify({stats,terms:rows.length,examples:rows.length*2,allowsLearning:false}));
  } else {
    const [mode,part,start,length,file]=args;
    assert(args.length===5 && file.endsWith('.json') && ['--export','--check'].includes(mode),
      'Expected --progress or --export|--check part start count file.json');
    if(mode==='--export') {
      const work=usageBlind(part,Number(start),Number(length));
      writeFileSync(file,JSON.stringify(work,null,2)+'\n',{flag:'wx',mode:0o600});
      console.log(JSON.stringify({revision:work.revision,total:work.tasks.length}));
    } else {
      const {revision,answers}=JSON.parse(readFileSync(file,'utf8'));
      const result=checkUsage(part,Number(start),Number(length),revision,answers);
      console.log(JSON.stringify(result));
      if(result.differences.length) process.exitCode=1;
    }
  }
}
