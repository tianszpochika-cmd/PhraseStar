// Deliberately refuse every mode except preflight. No CREATE_DRAFT or writes to live course versions.
import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import { mkdirSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { localClient } from '../dev/local-learner.mjs';
import { root,secureLocalDirectory } from '../dev/windows/local.mjs';
import { advancedDrafts } from './advanced-curriculum.mjs';
import { pilotDrafts,pilotSource } from './lexical-pilot.mjs';
import { usageDrafts } from './usage-supplement.mjs';
import { reviewedDictionary } from './check-usage-reviews.mjs';

const [mode,flag,name,...other] = process.argv.slice(2);
const selected=flag==='--reviewed'?(name??'').split(','):[];
assert(mode === '--dry-run' && !other.length && (
  flag === '--queue' && ['pilot','frequent-02','upper-03'].includes(name) ||
  flag==='--dictionary' && /^[a-z][a-z0-9-]{2,36}$/.test(name??'') ||
  flag==='--reviewed' && selected.length<=10 && new Set(selected).size===selected.length &&
    selected.every(key=>/^[a-z][a-z0-9-]{2,36}$/.test(key)) ||
  [undefined,'--lexical-pilot','--supplement','--catalogue'].includes(flag) && name===undefined
), 'Use --dry-run [--queue <name> | --supplement | --dictionary <name> | --catalogue | --reviewed <names>] with a synthetic local editor');
function plans() {
  if(flag==='--reviewed') return Object.fromEntries(selected.map(key=>[key,reviewedDictionary(key)]));
  if (flag==='--catalogue') return {
    advanced:advancedDrafts().drafts,
    ...Object.fromEntries(['pilot','frequent-02','upper-03'].map(key=>[key,pilotDrafts(pilotSource(key)).drafts])),
    supplement:usageDrafts(),dictionary:usageDrafts({dictionary:true}),
  };
  if (flag==='--dictionary'||flag==='--supplement')
    return {[name??'supplement']:usageDrafts({dictionary:flag==='--dictionary',queue:name})};
  return flag?{[name??'pilot']:pilotDrafts(pilotSource(name)).drafts}:{advanced:advancedDrafts().drafts};
}
const inputs=plans();
const client = localClient();
const report = { started:new Date().toISOString(),checked:0,invalid:0,accepted:0,batches:0,dryRun:true,sources:{} };
try {
  await client.start('editor');
  const me = await client.call('GET', '/iam/principal/me');
  assert(me.status === 'ACTIVE' && me.permissions.includes('admin.content.write'));
  for (const [key,{batches,reviewDigest,sourceDigest}] of Object.entries(inputs)) {
    const source={batches:batches.length,inputDigest:createHash('sha256').update(JSON.stringify(batches)).digest('hex'),checked:0};
    if(reviewDigest) Object.assign(source,{reviewDigest,sourceDigest});
    report.sources[key]=source;
    for (const { items, dryRun } of batches) {
      assert(dryRun && items.length>0 && items.length<=100 &&
        items.every(row => (row.lexeme ?? row.item).licenseCode === 'PENDING-REVIEW'));
      const check = await client.call('POST', '/admin/content-commands/import/batch', { items, dryRun: true }, [200,201,202]);
      assert(check.dryRun && check.total === items.length && check.accepted === 0 && Number.isInteger(check.invalid));
      report.batches++;
      source.checked+=check.total;
      report.checked += check.total;
      report.invalid += check.invalid;
      report.accepted += check.accepted;
      if (check.invalid) console.error(JSON.stringify(check.items.filter(x => x.status === 'INVALID').map(x => [x.index, x.errorCode])));
      assert.equal(check.invalid,0);
    }
  }
  if(flag==='--catalogue'||flag==='--reviewed') {
    const directory=join(root,'.runtime','phase2-lexicon');
    mkdirSync(directory,{recursive:true,mode:0o700});
    secureLocalDirectory(directory);
    report.completed=new Date().toISOString();
    report.evidence='preflight-'+randomUUID()+'.json';
    writeFileSync(join(directory,report.evidence),JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
  }
  console.log(JSON.stringify(report));
  assert.equal(report.invalid, 0);
} finally { await client.finish(); }
