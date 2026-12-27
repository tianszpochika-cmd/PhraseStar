// L27/L28: compare unpublished local content facts with the reviewed input, without exporting any facts.
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkDocker, containers, run } from '../dev/windows/local.mjs';
import { buildOwnerDrafts } from './local-curriculum.mjs';

function scan(sql) {
  checkDocker();
  const mysql = containers(['mysql']).mysql;
  if (!mysql?.healthy) throw new Error('本地 MySQL 尚未就绪');
  const rows = run('docker', ['exec', '-i', mysql.id, 'sh', '-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --database=content_service --default-character-set=utf8mb4 --batch --skip-column-names --raw'],
  { input: 'START TRANSACTION READ ONLY;\n' + sql + '\nCOMMIT;\n' });
  return rows ? rows.split(/\r?\n/).map(line => JSON.parse(line)) : [];
}

/** Keep the 450 usage supplements and the original lexemes in separate
 * categories. Only the bilingual examples in the dedicated packs count. */
export function editorialCounts() {
  const rows=scan(`
    SELECT JSON_ARRAY('words',source,availability,COUNT(*),COUNT(DISTINCT BINARY headword),SUM(examples))
      FROM (SELECT fields_json->>'$.sourceCode' AS source,availability,headword,
        JSON_LENGTH(fields_json,'$.senses[0].examples') AS examples
        FROM lexeme WHERE tenant_id='platform' AND pack_code LIKE 'VOCAB-EN-LAB-%') terms
      GROUP BY source,availability;
    SELECT JSON_ARRAY('deduplicated', COUNT(DISTINCT CAST(LOWER(TRIM(headword)) AS BINARY)),
      COUNT(*),COUNT(DISTINCT BINARY e.en),COUNT(DISTINCT BINARY e.cn))
      FROM lexeme l JOIN JSON_TABLE(l.fields_json, '$.senses[*].examples[*]'
        COLUMNS(en VARCHAR(2048) PATH '$.en',cn VARCHAR(2048) PATH '$.cn')) e ON TRUE
      WHERE l.tenant_id='platform' AND l.pack_code LIKE 'VOCAB-EN-LAB-%' AND l.availability='DRAFT';
    SELECT JSON_ARRAY('items',source_code,kind,availability,COUNT(*)) FROM content_item
      WHERE tenant_id='platform' AND license_code='PENDING-REVIEW'
      AND source_code IN ('LOCAL-EN-EDITORIAL-V1','LOCAL-EN-COURSE-V1','LOCAL-EN-WORKBOOK-V1')
      GROUP BY source_code,kind,availability;
    SELECT JSON_ARRAY('readings',v.rights_source_code,v.status,COUNT(*),
      SUM(JSON_LENGTH(v.payload_json,'$.gradableQuestions')),SUM(v.rights_allows_learning+0),
      SUM(d.current_published_version_id IS NOT NULL))
      FROM content_definition d JOIN content_version v ON v.content_id=d.content_id
      WHERE d.tenant_id='platform' AND v.rights_license_code='PENDING-REVIEW'
      AND v.rights_source_code IN ('LOCAL-EN-EDITORIAL-V1','LOCAL-EN-COURSE-V1','LOCAL-EN-WORKBOOK-V1')
      GROUP BY v.rights_source_code,v.status;`)
  return rows
}

/** Read exactly one new private collection. Never select another pack's rows. */
export function inspectEditorialPack(pack,drafts) {
  if (!/^VOCAB-EN-LAB-[A-Z0-9-]{2,40}$/.test(pack)) throw Error('Unknown candidate pack')
  const articles=drafts.readings.map(r=>r.contentCode)
  const course=/^VOCAB-EN-LAB-COURSE-(?:ADVANCED|PILOT|FREQUENT-02|UPPER-03)$/.test(pack)
  const source=course?'LOCAL-EN-COURSE-V1':'LOCAL-EN-WORKBOOK-V1'
  const allowed=course?/^local[.]en[.][a-z][a-z-]{1,40}$/:/^local[.]en[.]practice[.][abc][12][.][1-9][0-9]?$/
  if(!articles.every(code=>allowed.test(code))) throw Error('Invalid reading ID')
  const ids=[pack,...articles].map(key=>"'"+key+"'").join(',')
  const rows=scan(`
      SELECT JSON_ARRAY('word', headword, availability, fields_json)
        FROM lexeme WHERE tenant_id='platform' AND pack_code='${pack}';
      SELECT JSON_ARRAY('item',stem,availability,fields_json,kind)
        FROM content_item WHERE tenant_id='platform' AND pack_code='${pack}'
          AND source_code='${source}' AND license_code='PENDING-REVIEW';
      SELECT JSON_ARRAY('other',COUNT(*)) FROM content_item
        WHERE tenant_id='platform' AND pack_code='${pack}' AND
          (COALESCE(source_code,'')<>'${source}' OR COALESCE(license_code,'')<>'PENDING-REVIEW')
          HAVING COUNT(*)>0;
      SELECT JSON_ARRAY('article',d.content_code,v.status,JSON_EXTRACT(v.payload_json,'$.readingArticle'),
          JSON_EXTRACT(v.payload_json,'$.gradableQuestions'),v.copyright_status,v.rights_allows_learning+0)
        FROM content_definition d JOIN content_version v ON v.content_id=d.content_id
        WHERE d.tenant_id='platform' AND d.content_code IN (${ids})
          AND v.rights_source_code='${source}' AND v.rights_license_code='PENDING-REVIEW';
      SELECT JSON_ARRAY('other',COUNT(*)) FROM content_definition d JOIN content_version v ON v.content_id=d.content_id
        WHERE d.tenant_id='platform' AND d.content_code IN (${ids}) AND
          (COALESCE(v.rights_source_code,'')<>'${source}' OR COALESCE(v.rights_license_code,'')<>'PENDING-REVIEW')
          HAVING COUNT(*)>0;
      SELECT JSON_ARRAY('public',COUNT(*))
        FROM content_definition d JOIN content_public_projection p ON p.content_id=d.content_id
        WHERE d.tenant_id='platform' AND d.content_code IN (${ids}) HAVING COUNT(*)>0;
    `)
  if(rows.some(([kind])=>!['word','item','article'].includes(kind))) throw Error('Non-draft or other source in candidate pack')
  const result=compareDrafts(drafts,rows)
  if(result.disagreements)throw Error('Existing local material differs, no changes permitted')
  return {...result,existing:new Set(rows.map(([kind,key])=>kind+'|'+key))}
}

export function compareDrafts(drafts, actual) {
  const rows = drafts.batches.flatMap(batch => batch.items);
  const words = new Map(rows.filter(row => row.lexeme).map(({ lexeme }) => [lexeme.headword, lexeme]));
  const items = new Map(rows.filter(row => row.item).map(({ item }) => [item.stem, item]));
  const readings = new Map(drafts.readings.map(d => [d.contentCode, d.content]));
  const expected = { lexemes: words.size, items: items.size, readings: readings.size };
  let disagreements = 0;
  for (const [kind, key, status, value, extra, rights, grant] of actual) {
    let matches = false;
    if (kind === 'word') {
      matches = isDeepStrictEqual(words.get(key), value) && words.delete(key);
    } else if (kind === 'item') {
      const item = items.get(key);
      matches = item && item.kind === extra && isDeepStrictEqual(item.fields, value) && items.delete(key);
    } else if (kind === 'article') {
      const expected = readings.get(key);
      matches = expected && rights === 'PENDING' && grant === 0 &&
        expected.readingArticle.articleId === value.articleId && expected.title === value.title &&
        expected.targetLevel === value.cefrLevel && isDeepStrictEqual(expected.gradableQuestions, extra) &&
        value.blocks.every((block, i) => block.blockId === 'block-' + (i + 1) && block.blockIndex === i) &&
        isDeepStrictEqual(expected.readingArticle.blocks, value.blocks.map(({ text, translation }) => ({ text, translation }))) &&
        readings.delete(key);
    }
    if (!matches || status !== 'DRAFT') disagreements++;
  }
  const missingOrDifferent = words.size + items.size + readings.size;
  return {
    result: disagreements === 0 && missingOrDifferent === 0 ? 'PASS' : 'FAIL',
    expected, checked: actual.length, missingOrDifferent, disagreements,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const rows = scan(`
      SELECT JSON_ARRAY('word', headword, availability, fields_json)
        FROM lexeme WHERE tenant_id = 'platform' AND pack_code = 'VOCAB-PHASE1'
          AND JSON_VALUE(fields_json, '$.sourceCode') = 'LOCAL-EN-EDITORIAL-V1';
      SELECT JSON_ARRAY('item', stem, availability, fields_json, kind)
        FROM content_item WHERE tenant_id = 'platform' AND pack_code = 'VOCAB-PHASE1'
          AND source_code = 'LOCAL-EN-EDITORIAL-V1' AND license_code = 'PENDING-REVIEW';
      SELECT JSON_ARRAY('article', d.content_code, v.status, JSON_EXTRACT(v.payload_json, '$.readingArticle'),
          JSON_EXTRACT(v.payload_json, '$.gradableQuestions'), v.copyright_status, v.rights_allows_learning + 0)
        FROM content_definition d JOIN content_version v ON v.content_id = d.content_id
        WHERE d.tenant_id = 'platform' AND v.rights_source_code = 'LOCAL-EN-EDITORIAL-V1'
          AND v.rights_license_code = 'PENDING-REVIEW';
      SELECT JSON_ARRAY('unexpected-public-projection', p.content_id)
        FROM content_public_projection p JOIN content_version v ON v.content_version_id = p.content_version_id
        WHERE v.rights_source_code = 'LOCAL-EN-EDITORIAL-V1';
    `);
    const report = compareDrafts(buildOwnerDrafts(), rows);
    console.log(JSON.stringify(report));
    if (report.result !== 'PASS') process.exitCode = 1;
  } catch {
    console.error('读取或核对本地内容草稿失败，请确认本机 MySQL、连接配置与课程结构。');
    process.exitCode = 1;
  }
}
