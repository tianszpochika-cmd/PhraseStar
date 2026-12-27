// Only the locally held synthetic review revisions count. No credentials or model checkpoints are read.
import assert from 'node:assert/strict';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { reviewedSnapshot,supplementSnapshot,usageReviewCensus } from './usage-supplement.mjs';

function localReplies() {
  const dir=resolve(fileURLToPath(new URL('../../.runtime/phase2-lexicon/',import.meta.url)));
  assert(realpathSync(dir)===dir && !lstatSync(dir).isSymbolicLink());
  const replies=[];
  for(const entry of readdirSync(dir,{withFileTypes:true})) {
    if(!entry.isFile() || !/^(?:learning|placement|ai|root)-[a-z0-9-]+\.json$/.test(entry.name)) continue;
    const file=join(dir,entry.name);
    const stat=lstatSync(file);
    if(!stat.isFile() || stat.nlink!==1 || stat.size>16384) continue;
    const row=JSON.parse(readFileSync(file,'utf8'));
    if(typeof row.revision==='string' && typeof row.answers==='string')
      replies.push({...row,reviewer:entry.name.split('-')[0]});
  }
  return replies;
}

export function reviewedDictionary(queue) {
  assert(typeof queue==='string');
  const writer=queue.startsWith('a2-')?'learning':/^(b1|b2|c1)-/.test(queue)?'placement':'ai';
  return reviewedSnapshot(queue,localReplies().filter(reply=>reply.reviewer!==writer));
}

export function reviewedSupplement(queue) {
  assert(['a1','a2-part1','a2-part2','b1'].includes(queue),'Expected an original usage group');
  const writer=['a1','a2-part1'].includes(queue)?'ai':'placement';
  return supplementSnapshot(queue,localReplies().filter(reply=>reply.reviewer!==writer));
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const args=process.argv.slice(2);
  if(args.length===2 && ['--queue','--supplement'].includes(args[0])) {
    const {batches,...info}=args[0]==='--queue'?reviewedDictionary(args[1]):reviewedSupplement(args[1]);
    console.log(JSON.stringify({...info,batchCount:batches.length}));
  } else {
    const report=usageReviewCensus(localReplies());
    assert(args.length===0 || (args.length===1 && args[0]==='--strict'));
    const {sheets,...summary}=report;
    console.log(JSON.stringify({...summary,worksheets:sheets.length,
      pending:sheets.filter(sheet=>sheet.status!=='MATCHED').map(({part,start,total,status})=>({part,start,total,status}))}));
    if(sheets.some(sheet=>sheet.status==='REVIEW_REQUIRED' || (args.length && sheet.status==='PENDING'))) process.exitCode=1;
  }
}
