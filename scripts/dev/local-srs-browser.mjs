import assert from 'node:assert/strict'
import {join} from 'node:path'
import {credentials} from './local-curriculum-fixtures.mjs'
import {gatewayOrigin,learnerOrigin} from './local-iam.mjs'
import {localBrowserContext,loginUrl} from './local-browser-policy.mjs'
import {launch} from './local-skill-repair-browser.mjs'
import {readJson,root} from './windows/local.mjs'

// Observe only a provisioned synthetic account. No browser-injected responses.
export async function observeSrs(account,{app,action,version,messageId,visible,read,folder,advance}) {
  const mobile=app==='h5'
  const origin=mobile?'http://127.0.0.1:'+readJson(join(root,'config/local-ports.json')).services['mobile-h5-dev'].port:learnerOrigin
  const api=gatewayOrigin+'/api/v1'
  const consent=api+'/notifications/local-review/consent'
  const refresh=api+'/notifications/local-review/refresh'
  const receipt=api+'/notifications/messages/'+messageId+'/read'
  const optional=mobile?[api+'/iam/account-deletions/current',api+'/privacy/exports/current']:[]
  const calls={app,action,visible,read,blocked:0,errors:0,warnings:0,refresh:0,choice:0,receipt:0,failures:[]}
  const browser=await launch()
  try {
    const context=await localBrowserContext(browser,origin,{viewport:{width:mobile?390:1280,height:866},
      hasTouch:mobile,reducedMotion:'reduce'},()=>calls.blocked++)
    const initialChoice=['base','both'].includes(action)
    const toggle=initialChoice || ['grant','revoke'].includes(action)
    await context.route(refresh,route=>{
      const r=route.request()
      if(r.method()==='POST' && r.headers()['idempotency-key']) {
        const data=r.postDataJSON()
        const limit=1+Number(toggle)+Number(action==='navigate')
        if(Object.keys(data).length===1 && data.expectedConsentVersion===version+calls.choice && calls.refresh<limit) {
          calls.refresh++
          return route.continue()
        }
      }
      return route.fallback()
    })
    if(toggle) await context.route(consent,route=>{
      const r=route.request()
      if(!calls.choice && r.method()==='PUT' && r.headers()['idempotency-key'] && r.headers()['if-match']===String(version)) {
        const b=r.postDataJSON()
        const scope=action==='base'?undefined:action!=='revoke'
        if(Object.keys(b).length===(scope===undefined?2:3) && b.granted===true && b.expectedVersion===version && b.includeSrs===scope) {
          calls.choice++
          return route.continue()
        }
      }
      return route.fallback()
    })
    if(action==='read') {
      assert.match(messageId,/^lr-srs-[a-f0-9-]{36}$/)
      await context.route(receipt,route=>{
        const r=route.request()
        if(!calls.receipt && r.method()==='PUT' && r.headers()['idempotency-key'] && r.postData()==='{}') {
          calls.receipt++
          return route.continue()
        }
        return route.fallback()
      })
    }
    const page=await context.newPage()
    page.setDefaultTimeout(40000)
    page.on('console',m=>{
      if(m.type()==='error' && !(optional.includes(m.location().url) && /404/.test(m.text()))) calls.errors++
      if(m.type()==='warning') calls.warnings++
    })
    page.on('pageerror',()=>calls.errors++)
    page.on('response',r=>{
      if(r.status()>=400 && !(optional.includes(r.url()) && r.status()===404)) {
        const trace=r.headers()['x-trace-id'],request=r.headers()['x-request-id']
        calls.failures.push({code:r.status(),path:new URL(r.url()).pathname.replace(/[a-zA-Z0-9_.:-]{18,}/g,':id'),
          trace:/^[a-f0-9]{32}$/.test(trace)?trace:undefined,request:/^[a-zA-Z0-9_.-]{8,80}$/.test(request)?request:undefined})
      }
    })
    const expect=(url,method)=>page.waitForResponse(r=>r.url()===url && r.request().method()===method)
    await page.goto(origin+(mobile?'/#/pages/login/login':'/login'))
    const input=page.locator('input[name=identifier]:visible').first()
    await input.waitFor()
    assert.equal(new URL(page.url()).origin,origin)
    const auth=credentials(account.name)
    await input.fill(auth.identifier)
    await page.locator('input[name=password]:visible').first().fill(auth.password)
    const [login]=await Promise.all([expect(loginUrl,'POST'),page.locator(mobile?'.login-submit':'button[type=submit]').first().click()])
    assert(login.ok())
    await page.waitForFunction(()=>!location.href.includes('/login'))
    await page.waitForLoadState('networkidle')
    if(action==='timer') {
      // Leave the already authorized Today page open across the controlled
      // learning-day boundary. No inbox navigation or clicks after this point.
      const today=origin+(mobile?'/#/pages/today/today':'/today')
      const [permission]=await Promise.all([expect(consent,'GET'),page.goto(today)])
      assert(permission.ok() && (await permission.json()).data.includeSrs)
      await page.waitForLoadState('networkidle')
      const signal=page.locator('[data-srs-signal]:visible').first()
      assert.equal(await signal.count(),0)
      assert.equal(calls.refresh,0)
      const start=Date.now()
      const due=page.waitForResponse(r=>r.url()===refresh && r.request().method()==='POST',{timeout:105000})
      advance()
      const result=await due
      assert(result.ok() && (await result.json()).data.status==='READY')
      await signal.waitFor()
      calls.elapsedMs=Date.now()-start
      assert(calls.elapsedMs>20000 && calls.refresh===1 && page.url()===today)
      assert((await signal.innerText()).includes('词汇需要复习'))
      assert((await signal.innerText()).includes('查看站内提醒'))
      assert(await signal.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await signal.screenshot({path:join(folder,app+'-automatic.png'),animations:'disabled'})
      assert.equal(calls.errors+calls.warnings+calls.blocked+calls.failures.length,0)
      return calls
    }
    const [initial]=await Promise.all([initialChoice?expect(consent,'GET'):expect(refresh,'POST'),page.goto(origin+(mobile?'/#/pages/settings/settings':'/messages'))])
    assert(initial.ok())
    await page.waitForLoadState('networkidle')
    const panel=page.locator('[data-local-review]:visible').first()
    const change=panel.locator('[data-srs-consent]')
    const label=page.locator('[data-local-review-type="SRS"]:visible').first()
    await change.waitFor()
    if(toggle) {
      const choose=action==='base'?panel.locator('[data-reminder-consent]'):change
      await choose.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      await page.waitForFunction(()=>!document.querySelector('[data-local-review] [data-srs-consent][disabled]'))
      await panel.screenshot({path:join(folder,app+'-before-'+action+'.png'),animations:'disabled'})
      await choose.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      calls.button=await choose.evaluate(el=>{
        const box=el.getBoundingClientRect()
        const hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)
        return {visible:hit===el||el.contains(hit),disabled:el.hasAttribute('disabled'),tag:el.tagName}
      })
      assert(calls.button.visible && !calls.button.disabled)
      const [response,post]=await Promise.all([expect(consent,'PUT'),expect(refresh,'POST'),choose.click()])
      assert(response.ok() && post.ok())
      const value=(await response.json()).data
      assert(value.srsAvailable && value.granted && value.version===version+1 && value.includeSrs===!['base','revoke'].includes(action))
    }
    if(action==='read') {
      const row=page.locator('[data-review-message="false"]:visible').filter({has:page.locator('[data-local-review-type="SRS"]')})
      await row.screenshot({path:join(folder,app+'-unread.png'),animations:'disabled'})
      const [ack]=await Promise.all([expect(receipt,'PUT'),row.locator('button:visible,uni-button:visible').first().click()])
      assert(ack.ok())
      await page.locator('[data-review-message="true"]:visible').first().waitFor()
    }
    await page.waitForLoadState('networkidle')
    if(!visible) {
      const settled=['base','revoke','revoked'].includes(action)?'当前没有到期复测。':'暂无到期复习。'
      await panel.getByText(settled,{exact:true}).waitFor()
    }
    await label.waitFor({state:visible?'visible':'detached'})
    assert.equal(await label.count(),+visible)
    assert.equal(await change.getAttribute('aria-pressed'),String(!['base','revoke','revoked'].includes(action)))
    if(visible) {
      assert((await label.innerText()).includes('复习'))
      if(!mobile && read) assert((await label.locator('..').innerText()).includes('已读'))
    }
    const capture=visible ? label.locator('..') : panel
    await capture.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
    await capture.screenshot({path:join(folder,app+'-'+action+'.png'),animations:'disabled'})
    if(action==='navigate') {
      await Promise.all([page.waitForURL('**/today'),label.locator('a').click()])
      await page.locator('[data-start-verified-today]:visible').first().waitFor()
      await page.waitForLoadState('networkidle')
    }
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    assert.equal(calls.refresh,1+Number(toggle&&!initialChoice)+Number(action==='navigate'))
    assert.equal(calls.choice,Number(toggle))
    assert.equal(calls.receipt,Number(action==='read'))
    assert.equal(calls.errors+calls.warnings+calls.blocked+calls.failures.length,0)
    return calls
  } catch(error) {
    error.ui={...calls,line:error.stack?.match(/local-srs-browser[.]mjs:(\d+)/)?.[1]}
    throw error
  } finally {await browser.close()}
}
