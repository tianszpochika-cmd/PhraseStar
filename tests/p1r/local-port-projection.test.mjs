import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {extendedPortsSha256,localPortInventory} from '../../scripts/dev/local-port-projection.mjs'
const registry=JSON.parse(readFileSync(new URL('../../config/local-ports.json',import.meta.url)))
const policy=JSON.parse(readFileSync(new URL('../../config/toolchain-baseline.json',import.meta.url))).policy
const original='7021074c9ab24113c91be87ec153fd91388b71004638d39023ca220d8459da8f'
test('the exact previous registry and the independent local Qwen extension are both mandatory',()=>{
  assert.equal(policy.portsCanonicalSha256,original)
  assert.deepEqual(localPortInventory(registry),{full:extendedPortsSha256,frozen:original,localOnly:true})
  for(const change of [
    value=>delete value.services['qwen-local'],
    value=>{value.services['qwen-local'].phase='phase-1'},
    value=>{value.services['qwen-local'].port++},
    value=>{value.services['qwen-local'].description='alias'},
    value=>{value.host='0.0.0.0'},
    value=>{value.services['api-gateway'].port++},
    value=>{value.services.extra=value.services['qwen-local']},
  ]) {
    const modified=structuredClone(registry)
    change(modified)
    assert.notEqual(localPortInventory(modified).full,extendedPortsSha256)
  }
  const drift=structuredClone(registry)
  drift.services['api-gateway'].port++
  assert.notEqual(localPortInventory(drift).frozen,original)
})
