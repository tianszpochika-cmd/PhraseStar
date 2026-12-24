import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { consentCopy as copy, publishedConsentDocuments } from './support/onboarding-consent.mjs'

const appRoot = path.resolve(import.meta.dirname, '..')
const read = (relativePath) => fs.readFileSync(path.join(appRoot, relativePath), 'utf8')

const page = read('src/pages/OnboardingPage.vue')
const forbidden = read('src/pages/ForbiddenPage.vue')
const resume = read('src/domain/onboarding-resume.ts')

const SENTENCES = [
  '只收集出生年份，用来判断是否已满 18 岁。现有成人门不需要月和日，所以不收集完整生日。',
  '如果没有通过，仍可前往账号设置、帮助与反馈或退出登录。这里不提供再试一次，也不提供改年份。',
  '账号条款、隐私说明和成人学习资格要逐项看见。开始时不勾选，也不默认全选。',
  '未勾选时，受影响的是学习资格，不是把账号设置、帮助与反馈和退出登录一起禁掉。',
  '版本未读到。已发布版本暂时读不到，这一步先不提交同意。',
]

test('each version and digest are read by the exact IAM type and purpose', () => {
  const documents = publishedConsentDocuments()
  const shown = copy.readRequiredConsentPublication({
    data: { consentState: { version: 'summary-only' }, publishedConsentDocuments: [...documents].reverse() },
  })
  assert.deepEqual(Object.keys(shown), ['ACCOUNT_TERMS', 'PRIVACY_NOTICE', 'ADULT_LEARNING_ELIGIBILITY'])
  for (const { purpose, type, documentVersion, documentDigest } of documents) {
    assert.deepEqual(shown[purpose], { type, documentVersion, documentDigest })
  }
  assert.deepEqual(copy.readRequiredConsentPublication({ principal: { publishedConsentDocuments: documents } }), shown)
  assert.equal(copy.readRequiredConsentPublication({ consentState: { version: 'summary-only' } }), null)
  assert.equal(copy.readRequiredConsentPublication({ publishedConsentDocuments: documents.slice(1) }), null)
  assert.equal(copy.readRequiredConsentPublication({ publishedConsentDocuments: [documents[0], documents[0], documents[2]] }), null)
  for (const mutation of [{ purpose: 'ACCOUNT_TERMS' }, { documentVersion: ' ' }, { documentDigest: 'invalid' }]) {
    assert.equal(copy.readRequiredConsentPublication({
      publishedConsentDocuments: [documents[0], { ...documents[1], ...mutation }, documents[2]],
    }), null)
  }
})

test('wizard gate and consent copy names the three required items and does not invent a policy', () => {
  for (const sentence of SENTENCES) assert.match(page, new RegExp(sentence.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  // Purpose codes are internal: they stay on the element, and the learner can open the published text.
  assert.match(page, /:data-consent-purpose="item\.purpose"/)
  assert.doesNotMatch(page, /用途码/)
  assert.match(page, /practiceCopy\.required \}\} · \{\{ consentPublication\?\.\[item\.purpose\]\.documentVersion \|\| CONSENT_VERSION_UNREAD \}\}/)
  assert.match(page, /<details v-if="consentPublication\?\.\[item\.purpose\]\.bodyText"/)
  assert.match(page, /emptyConsentChoices\(\)/)
  assert.match(page, /requiredConsentsChecked\.value && Boolean\(consentPublication\.value\)/)
  assert.match(page, /recordRequiredConsents\(publication\)/)
  assert.match(page, /退出登录/)
  assert.match(page, /autocomplete="bday-year"/)
  assert.doesNotMatch(page, /出生月|出生日|type="date"|bday-day|bday-month/)
  assert.doesNotMatch(page, /PRODUCT_ANALYTICS|VOICE_RECORDING|产品分析|语音录音|本隐私政策|隐私政策正文/)
  assert.doesNotMatch(page, />\s*再试一次\s*<|>\s*改年份\s*<|>\s*全选\s*</)
  assert.doesNotMatch(page, /ACCOUNT_TERMS:\s*true|PRIVACY_NOTICE:\s*true|ADULT_LEARNING_ELIGIBILITY:\s*true/)
  assert.doesNotMatch(page, /WITHDRAWN|再签/)
  assert.match(forbidden, /前往账号设置/)
  assert.match(forbidden, /帮助与反馈/)
  assert.match(forbidden, /退出登录/)
  assert.doesNotMatch(forbidden, /再试一次|改年份/)
})

test('resume step order stays gate, consent, goal, then assessment', () => {
  const start = resume.indexOf('export function selectOnboardingResumeStep')
  const end = resume.indexOf('export function onboardingProgressLabel')
  const order = [...resume.slice(start, end).matchAll(/return '([^']+)'/g)].map((match) => match[1])
  assert.deepEqual(order, ['rejected', 'gate', 'consent', 'goal', 'assessment'])
})
