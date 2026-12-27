// Component-browser proof only. No HTTP reaches IAM, the Gateway, or a running Vite server.
import assert from 'node:assert/strict'
import { readFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import vue from '@vitejs/plugin-vue'
import { build } from 'vite'
import { buildCurriculum } from '../../../scripts/content/local-curriculum.mjs'
import { validateCurriculum } from '../../../scripts/content/local-curriculum-check.mjs'

const root = fileURLToPath(new URL('../',import.meta.url))
const entry = join(root,'src','local-course-fixture.mjs').replaceAll('\\','/')
const fixture = [
  'import { createApp, h } from "vue"',
  'import { createMemoryHistory, createRouter, RouterView } from "vue-router"',
  'import ElementPlus from "element-plus"',
  'import "@englishflow/design-tokens/r5.css"',
  'import "element-plus/dist/index.css"',
  'import "./styles.css"',
  'import "./styles/v2-tokens.css"',
  'import "./styles/v2-console.css"',
  'import "./styles/r5.css"',
  'import { authLocale } from "./auth/i18n"',
  'import Preview from "./components/LocalCurriculumPreview.vue"',
  'import Export from "./components/LocalCourseItemExport.vue"',
  'const rows = [{kind:"QUESTION",stem:"Test & example",fields:{options:["red","green"],answerIndex:0},packCode:"VOCAB-PHASE1"}]',
  'authLocale.value = location.search.includes("en") ? "en-US" : "zh-CN"',
  'const Page = {render:() => h("main",{class:"admin-main"},[h(Preview),h(Export,{rows,pack:"VOCAB-PHASE1"})])}',
  'const router = createRouter({history:createMemoryHistory(),routes:[{path:"/",component:Page}]})',
  'createApp({render:() => h(RouterView)}).use(router).use(ElementPlus).mount("#app")',
].join('\n')
const bundle = await build({root,configFile:false,logLevel:'error',
  plugins:[vue(),{name:'course-fixture',resolveId:id => id === entry ? id : null,load:id => id === entry ? fixture : null}],
  build:{write:false,minify:false,rollupOptions:{input:entry,output:{inlineDynamicImports:true}}}})
const files = new Map(bundle.output.map(item => [item.fileName,item]))
const script = bundle.output.find(item => item.isEntry)
const style = bundle.output.find(item => item.fileName.endsWith('.css'))
const html = '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width">' +
  '<title>Local curriculum controls</title><link rel="stylesheet" href="/' + style.fileName + '"></head>' +
  '<body><div id="app"></div><script type="module" src="/' + script.fileName + '"></script></body></html>'

const testDirectory = await mkdtemp(join(tmpdir(),'phrasestar-editor-'))
const registry = JSON.parse(await readFile(join(root,'../../config/local-ports.json'),'utf8'))
const origin = 'http://127.0.0.1:' + registry.services['admin-web-dev'].port
const browser = await chromium.launch({channel:process.env.PHRASESTAR_BROWSER ?? 'msedge',headless:true})
const raw = Buffer.from(JSON.stringify({curriculum:buildCurriculum(),drafts:{command:'not-to-be-copied'}}))
const messages = []
try {
  for (const [width,height,language] of [[1280,860,'zh'],[390,844,'en']]) {
    const context = await browser.newContext({viewport:{width,height},reducedMotion:'reduce',serviceWorkers:'block'})
    await context.route('**/*',async route => {
      const url = new URL(route.request().url())
      assert.equal(url.origin,origin)
      if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:html})
      const asset = files.get(url.pathname.slice(1))
      if (!asset) return route.abort()
      return route.fulfill({contentType:asset.isEntry ? 'text/javascript' : 'text/css',body:asset.code ?? asset.source})
    })
    const page = await context.newPage()
    page.on('pageerror',e => messages.push(e.name + ': ' + e.message))
    page.on('console',m => { if (['error','warning'].includes(m.type())) messages.push(m.type() + ': ' + m.text().slice(0,160)) })
    page.setDefaultTimeout(10000)
    const path = origin + '/?' + language
    await page.goto(path)
    assert.equal(page.url(),path)
    assert.equal(await page.title(),'Local curriculum controls')
    assert.equal(await page.locator('vite-error-overlay,webpack-dev-server-client-overlay').count(),0)
    const click = selector => page.locator(selector).click()
    const screenshot = async file => {
      await page.waitForFunction(() => !document.getAnimations().some(animation => animation.playState === 'running'))
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true)
      assert.equal(await page.locator('.el-dialog:visible').last().evaluate(el => el.scrollWidth <= el.clientWidth + 1),true)
      await page.screenshot({path:join(testDirectory,width + '-' + file + '.png')})
    }
    const download = async selector => {
      const [out] = await Promise.all([page.waitForEvent('download'),click(selector)])
      return readFile(await out.path())
    }
    await click('[data-course-export]')
    await page.locator('[data-course-export-dialog]').waitFor()
    await screenshot('export')
    assert.equal(JSON.parse((await download('[data-export-json]')).toString('utf8'))[0].stem,'Test & example')
    assert.equal((await download('[data-export-xlsx]')).readUInt32LE(0),0x04034b50)
    await page.keyboard.press('Escape')
    await page.locator('[data-course-export-dialog]').waitFor({state:'hidden'})
    await click('[data-open-review]')
    const upload = async bytes => page.locator('[data-review-preview] input[type=file]').setInputFiles(
      {name:'review.json',mimeType:'application/json',buffer:bytes})
    await upload(raw)
    await page.locator('[data-edit-course]').waitFor()
    await click('[data-edit-course]')
    const form = page.locator('[data-course-edit]')
    await form.getByRole('textbox').first().fill('Revised first lesson')
    await screenshot('outline')
    await click('[data-apply-course]')
    await form.waitFor({state:'hidden'})
    assert.equal(await page.locator('[data-review-preview] article h3').first().textContent(),'Revised first lesson')
    await screenshot('preview')
    const downloaded = await download('[data-download-course]')
    const copy = JSON.parse(downloaded.toString('utf8'))
    assert.ok(!Object.hasOwn(copy,'drafts'))
    assert.equal(validateCurriculum(copy.curriculum).lessons[0].title,'Revised first lesson')
    await upload(Buffer.from('{}'))
    await page.locator('[data-review-preview] [role=alert]').waitFor()
    assert.equal(await page.locator('[data-review-preview] article h3').first().textContent(),'Revised first lesson')
    await click('[data-undo-course]')
    assert.notEqual(await page.locator('[data-review-preview] article h3').first().textContent(),'Revised first lesson')
    await context.close()
  }
  assert.deepEqual(messages,[])
  console.log(JSON.stringify({result:'PASS',scope:'ISOLATED_VUE_COMPONENTS',testDirectory,viewports:[1280,390]}))
} catch (error) {
  console.error(JSON.stringify({result:'FAIL',testDirectory,messages}))
  throw error
} finally {
  await browser.close()
}
