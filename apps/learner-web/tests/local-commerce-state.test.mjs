import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import '../../../scripts/dev/register-typescript.mjs'
const {localShop,readTrial,validTrialCode} = await import('../../../packages/domain/src/local-commerce.ts')
const current = {data:{scope:'LOCAL_SANDBOX_ONLY',orders:[],vipActive:false,entitlements:[]}}
const admin = {data:{scope:'LOCAL_SANDBOX_ONLY',orders:[],codes:[]}}
const model = () => ({busy:false,pending:false})
const code = 'EF-' + 'A'.repeat(36)

test('only explicit local development routes admit the trial and the member view rejects inconsistent access', () => {
  for (const file of ['../src/pages/NotOpenPage.vue','../../mobile/src/pages/not-open/not-open.vue',
    '../../admin-web/src/views/AdminCommerceView.vue']) {
    const body = readFileSync(new URL(file,import.meta.url),'utf8')
    assert.match(body,/import\.meta\.env\.DEV && import\.meta\.env\.VITE_LOCAL_COMMERCE === ['"]1['"]/)
    assert.match(body,/window\.location\.hostname === ['"]127\.0\.0\.1['"]/)
    assert.match(body,/\.localCommerce === ['"]1['"]/)
  }
  assert.equal(validTrialCode(code),true)
  for (const v of ['a',code + '0',code.toLowerCase()]) assert.equal(validTrialCode(v),false)
  assert.equal(readTrial('member',current).vipActive,false)
  for (const v of [{scope:'PUBLIC'},{vipActive:true},{sampleLesson:'LOCAL_MEETING'},
    {sku:{skuId:'LAB-VIP-30D',amountMinor:1,currency:'CNY',days:30}}]) {
    assert.throws(() => readTrial('member',{data:{...current.data,...v}}))
  }
  assert.throws(() => readTrial('staff',{data:{...admin.data,codes:[{codeRef:'a'.repeat(12),
    expiresAt:'2026-12-01T01:02:03Z',status:'AVAILABLE',activationCode:code}]}}))
})

test('an ambiguous local operation keeps the original command key and never submits twice after a receipt', async () => {
  const state = model()
  const calls = []
  const trial = localShop('member',state,async (path,body,key) => {
    assert.equal(path,'/commerce/local-sandbox')
    if (!body) return current
    calls.push({body,key})
    if (calls.length === 1) throw {status:503}
    return {data:{action:'CREATE',ref:'ord_' + 'a'.repeat(36),status:'CREATED',replayed:true}}
  })
  await trial.refresh()
  await trial.submit({action:'CREATE'})
  assert.equal(state.pending,true)
  assert.equal(state.error,'unavailable')
  await trial.submit({action:'CREATE'})
  assert.equal(calls.length,1)
  await trial.refresh()
  assert.deepEqual(calls[0],calls[1])
  assert.equal(state.receipt.replayed,true)
  await trial.refresh()
  assert.equal(calls.length,2)
})

test('receipt must not return a replayed code and changing identity clears transient state', async () => {
  const state = model()
  let replayed = false
  const trial = localShop('staff',state,async (_,body) => body ?
    {data:{activationCode:code,action:'ISSUE',replayed,ref:'a'.repeat(12),status:'AVAILABLE'}} : admin)
  await trial.refresh()
  await trial.submit({action:'ISSUE'})
  assert.equal(state.receipt.activationCode,code)
  replayed = true
  await trial.submit({action:'ISSUE'})
  assert.equal(state.error,'failed')
  assert.equal(state.receipt,undefined)
  trial.clear()
  assert.equal(state.data,undefined)
  assert.equal(state.receipt,undefined)
})

test('a denied request clears access and a late response cannot restore the previous owner', async () => {
  const state = model()
  let allowed = true
  const trial = localShop('member',state,async () => {
    if (!allowed) throw {status:403}
    return current
  })
  await trial.refresh()
  allowed = false
  await trial.refresh()
  assert.equal(state.data,undefined)
  assert.equal(state.error,'denied')
  let resolve
  const late = localShop('member',state,() => new Promise(done=>{resolve=done}))
  const opening = late.refresh()
  late.clear()
  resolve(current)
  await opening
  assert.equal(state.data,undefined)
})
