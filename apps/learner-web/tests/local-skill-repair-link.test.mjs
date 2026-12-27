import test from 'node:test'
import assert from 'node:assert/strict'
import '../../../scripts/dev/register-typescript.mjs'
const {parseSkillRepairLink,skillRepairPath}=await import('../../../packages/domain/src/local-practice/repair-link.ts')

test('L29-02 links carry only the public position on an existing opt-in practice route',()=>{
  for (const paper of ['CET4','CET6','checkpoint']) for (let i=0;i<4;i++) {
    const target=paper+'-'+i
    assert.equal(parseSkillRepairLink(target),target)
    assert.equal(skillRepairPath('web',target),'/listening?localPractice=1&repair='+target)
    assert.equal(skillRepairPath('h5',target),'/pages/not-open/not-open?feature=listening&localPractice=1&repair='+target)
  }
})
test('L29-02 invalid, repeated or externally supplied paths never become a navigation',()=>{
  for (const value of [null,undefined,'','CET4-4','CET4-01','cet4-1','CET4-0\n','CET4-0#','CET4-0&owner=x',
    ['CET4-0'],'/listening','//localhost','https://test.invalid',3,{paper:'CET4',question:0}]) {
    assert.equal(parseSkillRepairLink(value),undefined)
    assert.equal(skillRepairPath('web',value),undefined)
    assert.equal(skillRepairPath('h5',value),undefined)
  }
})
