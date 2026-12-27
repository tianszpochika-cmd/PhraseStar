// L25. Match synthetic local publications to their offline source. Never read
// live answers or copy question text into a run directory.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { docker } from './windows/local.mjs';
import { localLicense, localSource, practiceUnits, workbookPracticeUnits } from '../content/local-practice-units.mjs';

const prefix = 'lab.practice.workbook.';
const marker = 'workbooks-pin.json';
const levels = ['A1','A2','B1','B2','C1','C2'];
const check = (ok, message) => { if (!ok) throw new Error(message); };
const sha = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');

// Mirror PublishedCurriculum and requireGradable. Current pointers only, with
// four distinct actors, a live learning window, and an assessment grant.
// Return only IDs, hashes and the public seed structure, never answer rules.
export function publishedRows(container) {
  const sql = `SELECT JSON_ARRAY(c.content_code, CAST(v.content_version_id AS CHAR), v.version_no,
      c.content_epoch, v.authorization_evidence_ref, SHA2(v.payload_json,256),
      v.payload_json->>'$.targetLevel', v.payload_json->'$.items[*].itemCode',
      v.payload_json->'$.items[*].displayOrder', v.payload_json->'$.items[*].definition',
      v.payload_json->'$.gradableQuestions[*].itemId')
    FROM content_definition c JOIN content_version v ON c.content_id=v.content_id
      AND c.current_published_version_id=v.content_version_id
    WHERE c.tenant_id='platform' AND c.content_code LIKE 'lab.practice.%'
      AND v.status='PUBLISHED' AND v.published_at IS NOT NULL AND v.archived_at IS NULL
      AND v.rights_source_code='${localSource}' AND v.rights_license_code='${localLicense}'
      AND v.copyright_status='ACTIVE' AND v.rights_allows_learning=1
      AND (v.rights_starts_at IS NULL OR v.rights_starts_at<=UTC_TIMESTAMP(6))
      AND (v.rights_expires_at IS NULL OR v.rights_expires_at>UTC_TIMESTAMP(6))
      AND JSON_TYPE(v.rights_permitted_channels)='ARRAY'
      AND ('*' MEMBER OF(v.rights_permitted_channels) OR ('LEARNER' MEMBER OF(v.rights_permitted_channels)
        AND ('ASSESSMENT' MEMBER OF(v.rights_permitted_channels) OR 'SEALED' MEMBER OF(v.rights_permitted_channels))))
      AND LENGTH(TRIM(v.authorization_evidence_ref))>0
      AND LENGTH(TRIM(v.editor))>0 AND LENGTH(TRIM(v.first_reviewer))>0
      AND LENGTH(TRIM(v.final_reviewer))>0 AND LENGTH(TRIM(v.publisher))>0
      AND v.editor NOT IN (v.first_reviewer,v.final_reviewer,v.publisher)
      AND v.first_reviewer NOT IN (v.final_reviewer,v.publisher) AND v.final_reviewer<>v.publisher
      AND v.payload_json->>'$.readingRuleSeal' REGEXP '^[0-9a-fA-F]{64}$'`;
  const result = docker('exec',container,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --batch --raw --skip-column-names content_service -e "$1"', '--',sql);
  return result ? result.split('\n').map(line=>JSON.parse(line)) : [];
}

export function catalog(rows, drafts) {
  const local = new Map(drafts.map(unit=>[unit.contentCode, unit.content]));
  check(local.size===drafts.length,'duplicate local lesson');
  const seen = new Set(), versions = new Set(), ids = new Set(), seeds = new Map();
  const counts = {}, pins = [];
  let books = 0;
  for (const [code,version,revision,epoch,evidence,payload,level,keys,order,definitions,questions] of rows) {
    const unit = local.get(code);
    check(unit && !seen.has(code) && !versions.has(version),'unknown or repeated publication');
    check(/^[1-9]\d*$/.test(version) && Number.isSafeInteger(Number(version))
      && Number.isSafeInteger(revision) && revision>0 && Number.isSafeInteger(epoch) && epoch>=0
      && /^[0-9a-f]{64}$/.test(payload),'invalid publication metadata');
    check(evidence===unit.authorizationEvidenceRef && evidence==='local-test-only:synthetic:'+unit.contentHash,
      'published authorization mismatch');
    const {items,gradableQuestions} = unit;
    check(level===unit.targetLevel && levels.includes(level)
      && isDeepStrictEqual(keys,items.map(i=>i.itemCode)) && isDeepStrictEqual(order,items.map(i=>i.displayOrder))
      && isDeepStrictEqual(definitions,items.map(i=>i.definition))
      && isDeepStrictEqual(questions,gradableQuestions.map(q=>q.itemId))
      && isDeepStrictEqual(questions,definitions.flatMap(d=>d.questionIds)), 'published seed mismatch');
    seen.add(code);
    versions.add(version);
    for (const id of questions) {
      check(Number.isSafeInteger(id) && id>0 && !ids.has(id),'repeated question id');
      ids.add(id);
    }
    const workbook = code.startsWith(prefix);
    if (workbook) books++;
    for (const [i,definition] of definitions.entries()) {
      check(definition.questionIds.length===3 && keys[i]===code+'.skill.'+(i+1),
        'invalid primary and repair group');
      const id = String(definition.questionIds[0]);
      seeds.set(id,{code,version,level,logical:keys[i],skill:definition.skill,workbook,question:gradableQuestions[i*3]});
      counts[level] = (counts[level] ?? 0)+1;
    }
    // Bind the actual service payload as well as the complete generated local
    // lesson. Draft-only titles, versions and order of publication are ignored.
    pins.push([code,version,revision,epoch,evidence,payload,sha(unit)]);
  }
  check(books>0,'no published workbooks');
  pins.sort(([a],[b])=>a<b?-1:a>b?1:0);
  const summary = {digest:sha(pins),lessons:pins.length,workbooks:books,primaries:seeds.size,questions:ids.size,
    levels:Object.fromEntries(levels.filter(l=>counts[l]).map(l=>[l,counts[l]]))};
  function requireSeed(id, code, version) {
    const seed = seeds.get(id);
    check(seed && seed.code===code && seed.version===String(version),'unpublished or changed practice seed');
    return seed;
  }
  function requireStart(level, goal, first) {
    const start = levels.indexOf(level);
    const priority = [...levels.slice(start),...levels.slice(0,start).reverse()];
    const expected = priority.find(l=>counts[l]);
    const skill = goal==='foundation' ? 'VOCABULARY' : 'READING';
    const seed = seeds.get(first.question);
    check(start>=0 && seed?.level===expected && seed.skill===first.skill,'baseline mismatch');
    if ([...seeds.values()].some(s=>s.level===expected && s.skill===skill)) {
      check(first.skill===skill,'goal mismatch');
    }
    return expected;
  }
  return {summary,seeds,requireSeed,requireStart};
}

// One marker for the whole run. A resumed browser or a read-only audit must
// prove every earlier day used this exact catalog. Never retrofit an old run.
export function workbookMode(directory, enabled, progress, initial) {
  const path = join(directory,marker);
  if (!enabled) {
    check(!existsSync(path) && progress.every(d=>!Object.hasOwn(d,'workbookDigest')),'workbook flag required');
    return;
  }
  if (!existsSync(path)) {
    check(initial && progress.length===0,'workbook run must start before placement');
    return;
  }
  const info = lstatSync(path);
  check(info.isFile() && !info.isSymbolicLink() && info.nlink===1 && info.size<4096,'unsafe workbook marker');
  const pin = JSON.parse(readFileSync(path,'utf8'));
  check(/^[a-f0-9]{64}$/.test(pin.digest) && progress.every(d=>d.workbookDigest===pin.digest),
    'different workbook history');
  return pin;
}

export function pinCatalog(directory,progress,initial,current) {
  const pinned = workbookMode(directory,true,progress,initial);
  const bound = current();
  if (pinned) check(isDeepStrictEqual(pinned,bound.summary),'workbook publication changed');
  else writeFileSync(join(directory,marker),JSON.stringify(bound.summary)+'\n',{flag:'wx',mode:0o600});
  return {...bound,verify() {
    check(isDeepStrictEqual(current().summary,bound.summary)
      && isDeepStrictEqual(workbookMode(directory,true,progress,false),bound.summary),'workbook publication changed');
  }};
}

export async function bindWorkbooks(container,directory,progress,initial=false) {
  // Lazy loading keeps legacy cohorts independent of in-progress workbooks.
  const { sources, workbooks } = await import('../content/practice-workbooks.mjs');
  return pinCatalog(directory,progress,initial,()=>{
    const rows = publishedRows(container);
    const live = new Set(rows.map(([code])=>code));
    const selected = sources().filter(u=>live.has(prefix+u.level.toLowerCase()+'.'+u.number));
    return catalog(rows,[...practiceUnits(),...workbookPracticeUnits(workbooks(selected))]);
  });
}
