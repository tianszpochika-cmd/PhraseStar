import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import ts from 'typescript'

const path='/pages/b10-report/b10-report'
const source=readFileSync(new URL('../src/pages/b10-report/b10-report.vue',import.meta.url),'utf8')
const script=parse(source).descriptor.scriptSetup.content
const functions=ts.createSourceFile('report.ts',script,ts.ScriptTarget.ESNext,true)
  .statements.filter(node=>ts.isFunctionDeclaration(node)
    && ['reportRoute','initialReportIdentity'].includes(node.name?.text))
  .map(node=>node.getText()).join('\n')
const {reportRoute,initialReportIdentity}=new Function('PATH',ts.transpileModule(functions,{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
}).outputText+';return {reportRoute,initialReportIdentity}')(path)

const owner={status:'authenticated',verifiedSubject:'A',learningConsentWithdrawn:false,deletionPending:false}
test('L29-02 clearing memory then restoring the original user preserves a single initial report tab',()=>{
  const keep=initialReportIdentity(false,null)
  assert.equal(keep({...owner,status:'restoring',verifiedSubject:null},false),true)
  assert.equal(keep(owner,false),true)
  assert.equal(keep({...owner,verifiedSubject:'B'},false),false)
  assert.equal(initialReportIdentity(true,'A')({...owner,verifiedSubject:'B'},false),false)
  assert.equal(initialReportIdentity(false,null)(owner,true),false)
  assert.equal(initialReportIdentity(false,null)(owner,false),true)
})
test('L29-02 a rejected, withdrawn or pending deletion identity cannot pass its report intent to another user',()=>{
  for (const rejected of [{status:'unauthenticated',verifiedSubject:null},{learningConsentWithdrawn:true},{deletionPending:true}]) {
    const keep=initialReportIdentity(false,null)
    assert.equal(keep({...owner,...rejected},false),false)
    assert.equal(keep({...owner,verifiedSubject:'B'},false),false)
  }
})

test('L29-02 H5 report hash reads only the current route and an unambiguous tab and local opt-in',()=>{
  for (const view of ['daily','weekly','mistakes']) {
    assert.deepEqual(reportRoute('#'+path+'?localPractice=1&view='+view),{requested:view,optIn:true})
  }
  for (const query of ['','?view=invalid','?localPractice=true','?view=weekly&view=daily&localPractice=1&localPractice=1',
    '?view=share&localPractice=0&owner=ignored']) {
    assert.deepEqual(reportRoute('#'+path+query),{requested:'mistakes',optIn:false})
  }
  assert.equal(reportRoute('#'+path+'/another?view=daily'),undefined)
  assert.equal(reportRoute('#/pages/today/today?localPractice=1'),undefined)
  assert.match(source,/window\.removeEventListener\('hashchange', onReportRouteChange\)/)
})
