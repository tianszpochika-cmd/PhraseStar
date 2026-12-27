// Compile learning-service first. Only reads the authorized local catalogue, no identities.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {checkDocker,containers,root} from './windows/local.mjs'
import {catalog,publishedRows} from './local-workbook-fixtures.mjs'
import {practiceUnits,workbookPracticeUnits} from '../content/local-practice-units.mjs'
import {workbooks} from '../content/practice-workbooks.mjs'

const pressure=process.argv[2]==='--pressure'
assert.equal(process.argv.length,pressure?3:2)
checkDocker()
const mysql=containers(['mysql']).mysql
assert(mysql?.healthy)
const rows=publishedRows(mysql.id)
const {seeds,summary}=catalog(rows,[...practiceUnits(),...workbookPracticeUnits(workbooks())])
assert.equal(summary.lessons,271)
assert.equal(seeds.size,1449)
const lines=[]
for(const [,version,,,,,level,keys,order,definitions] of rows){
  for(const [n,entry] of definitions.entries()){
    const id=String(entry.questionIds[0])
    const seed=seeds.get(id)
    const fields=[id,keys[n],seed.code,version,entry.skill,level,(entry.lessonOrder-1)*100+order[n]]
    assert(fields.every(field=>/^[a-zA-Z0-9_.-]+$/.test(String(field))))
    lines.push(fields.join('\t'))
  }
}
const cp=join(root,'services/learning-service/target/classes')
const run=spawnSync('java',['-Xmx384m','-XX:ActiveProcessorCount=2','--class-path',cp,
  join(root,'scripts/dev/LocalBudgetReplay.java'),...(pressure?['--pressure']:[])],{input:lines.join('\n'),encoding:'utf8',windowsHide:true,timeout:150000})
if(run.status!==0){console.error(run.stderr);process.exitCode=1}
else {
  assert.equal(run.stdout.trim().split(/\r?\n/).length,pressure?36:12)
  console.log(JSON.stringify({scope:'ALGORITHM_ONLY',...summary}))
  console.log(run.stdout.trim())
}
