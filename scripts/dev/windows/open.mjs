// Open one explicitly chosen local surface. No changes to the user's existing
// browser profiles, Windows trust store, shared shortcuts, or running browsers.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createHash,X509Certificate} from 'node:crypto'
import {once} from 'node:events'
import {existsSync,lstatSync,mkdirSync,realpathSync} from 'node:fs'
import {join} from 'node:path'
import {checkCertificateDates,infra,local,preparePrivateDirectory,readJson,root,safeDirectory} from './local.mjs'
import {iamOrigin,localCertificate} from '../local-iam.mjs'

const surfaces={
  learner:['learner-web-dev','/login'],
  admin:['admin-web-dev','/login'],
  h5:['mobile-h5-dev','/#/pages/login/login'],
  site:['official-site-dev','/'],
}
export function browserSettings(role) {
  assert(Object.hasOwn(surfaces,role),'Choose learner, admin, h5 or site')
  const registry=readJson(join(root,infra.portSource))
  const [key,path]=surfaces[role]
  const {host}=registry
  const {protocol,port}=registry.services[key]
  assert.equal(host,'127.0.0.1')
  assert.equal(protocol,'http')
  assert(Number.isInteger(port)&&port>1024&&port<=65535)
  const cert=new X509Certificate(localCertificate())
  checkCertificateDates(cert)
  const pin=createHash('sha256').update(cert.publicKey.export({type:'spki',format:'der'})).digest('base64')
  const url=protocol+'://'+host+':'+port+path
  const args=['--no-first-run','--no-default-browser-check','--disable-sync','--disable-extensions',
    '--disable-background-networking','--disable-component-update','--disable-features=msEdgeSignin',
    '--ignore-certificate-errors-spki-list='+pin]
  return {url,args,profile:join(local,'browser-'+role)}
}
export async function openBrowser(role,session) {
  assert(process.platform==='win32')
  assert(session && existsSync(join(session,'ready.json')) && !existsSync(join(session,'done')),
    'Start local:windows before opening the local site')
  const config=browserSettings(role)
  preparePrivateDirectory()
  const edge=[process.env['ProgramFiles(x86)'],process.env.ProgramFiles].filter(Boolean)
    .map(base=>join(base,'Microsoft','Edge','Application','msedge.exe')).find(file=>existsSync(file)&&lstatSync(file).isFile())
  assert(edge,'Microsoft Edge installation not found')
  if (!existsSync(config.profile)) mkdirSync(config.profile,{mode:0o700})
  safeDirectory(config.profile)
  assert.equal(realpathSync.native(config.profile).toLowerCase(),config.profile.toLowerCase())
  const entry=await fetch(config.url,{redirect:'error',signal:AbortSignal.timeout(10000)})
  assert(entry.ok,'Local page is unavailable')
  await entry.body?.cancel()
  const child=spawn(edge,['--user-data-dir='+config.profile,'--inprivate','--new-window',...config.args,config.url],
    {detached:true,stdio:'ignore',windowsHide:true})
  await once(child,'spawn')
  child.unref()
  console.log(JSON.stringify({role,url:config.url,profile:'dedicated-local',opened:true}))
}

export async function verifyBrowser() {
  const {chromium}=await import('playwright')
  const profiles=new Set()
  const urls=[]
  for(const role of Object.keys(surfaces)) {
    const {url,args,profile}=browserSettings(role)
    assert(!profiles.has(profile))
    profiles.add(profile)
    assert(!args.includes('--ignore-certificate-errors'))
    // A temporary context avoids modifying even the user's local test profile.
    const browser=await chromium.launch({channel:'msedge',headless:true,args})
    try {
      const context=await browser.newContext({serviceWorkers:'block'})
      await context.route('**/*',route=>{
        const parsed=new URL(route.request().url())
        return parsed.hostname==='127.0.0.1' ? route.continue() : route.abort()
      })
      const page=await context.newPage()
      const jwks=await page.goto(iamOrigin+'/api/v1/auth/jwks')
      assert(jwks?.status()===200)
      const envelope=await jwks.json()
      const keys=envelope.data?.keys??envelope.keys
      assert(Array.isArray(keys)&&keys.length>0&&keys.every(key=>key.kty==='RSA'&&key.alg==='RS256'&&key.use==='sig'))
      const home=await page.goto(url)
      assert(home?.ok()&&new URL(page.url()).origin===new URL(url).origin)
      if(role!=='site')await page.locator('input[name=identifier]:visible').first().waitFor()
      else await page.locator('body').waitFor()
      urls.push(url)
    } finally {await browser.close()}
  }
  console.log(JSON.stringify({result:'PASS',urls,profiles:profiles.size}))
}
