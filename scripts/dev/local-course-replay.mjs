import { buildCurriculum } from '../content/local-curriculum.mjs';
import { previewCoverage } from '../content/local-curriculum-check.mjs';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';

const pack = buildCurriculum();
const lessons = new Map(pack.lessons.map(unit => [unit.id,unit]));
const rows = previewCoverage(pack,{days:90,minutes:45}).schedule.map(({lesson}) => {
  const unit=lessons.get(lesson);
  const fields=[unit.id,...unit.words.map(word=>word.id),unit.grammar.questions[0].id,unit.article.reading[0].id];
  if(fields.length!==8 || fields.some(id=>typeof id!=='string' || /[\t\r\n]/.test(id))) throw new Error('Bad course IDs');
  return fields.join('\t');
});
const dir=mkdtempSync(resolve(tmpdir(),'phrasestar-replay-'));
try {
  const file=resolve(dir,'sequence.tsv');
  writeFileSync(file, rows.join('\n'), {mode:0o600});
  const win=process.platform==='win32';
  const result=spawnSync(win?'mvn.cmd':'mvn',['-B','-ntp','-f','services/learning-service/pom.xml',
    '-Dtest=LocalCourseReplayTest,DailyAllocationTest,Sm2SchedulerTest',
    win?'"-Dlocal.course.preview='+file+'"':'-Dlocal.course.preview='+file,'test'],
    {shell:win,windowsHide:true,stdio:'inherit'});
  if(result.error)throw result.error;
  process.exitCode=result.status??1;
} finally { rmSync(dir,{recursive:true}); }
