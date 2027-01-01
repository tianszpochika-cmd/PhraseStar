import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const require = createRequire(import.meta.url)
const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')
const packages = path.resolve(src, '../../../packages')
const read = (file) => fs.readFileSync(path.resolve(src, file), 'utf8')
/** Runs a TypeScript module that imports only types and the given modules. */
function load(file, modules = {}) {
  const ts = require('typescript')
  const { outputText } = ts.transpileModule(fs.readFileSync(path.resolve(src, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', outputText)((name) => { if (!(name in modules)) throw new Error(`unexpected import ${name}`); return modules[name] }, module, module.exports)
  return module.exports
}
const icons = load('theme/v2-icons.ts')
const { SPOTS, drawSky, drawSpot } = load('theme/spots.ts', { './v2-icons': icons })
const { subjectsCopy } = load(path.join(packages, 'i18n/src/mobile-resources/subjects.ts'))
const courses = load('domain/course-subject.ts', { '../../../../packages/domain/src/course-subject': load(path.join(packages, 'domain/src/course-subject.ts')) })

test('each drawing uses a known icon and only colors of the current theme', () => {
  const styles = fs.readFileSync(path.join(packages, 'design-tokens/src/mobile.ts'), 'utf8')
  const ids = new Set()
  for (const [name, spot] of Object.entries(SPOTS)) {
    assert.ok(icons.V2_ICONS[spot.icon], `${name}: ${spot.icon}`)
    assert.equal(styles.split(`        ${spot.tone}: ['#`).length, 3, `${spot.tone} needs a light and a dark set`)
    const svg = drawSpot(name)
    assert.deepEqual([...svg.matchAll(/#[0-9a-f]{3,8}\b/gi)].map(([color]) => color).filter((color) => !['#fff', '#000'].includes(color)), [], name)
    const id = svg.match(/linearGradient id="([^"]+)"/)[1]
    assert.ok(!ids.has(id) && svg.includes(`url(#${id})`), `${name} needs a gradient of its own`)
    ids.add(id)
  }
  assert.doesNotMatch(drawSky(), /#[0-9a-f]{3,8}\b/i)
})

test('a learning feature has one color on every page', () => {
  const learning = ['word', 'grammar', 'reading', 'review', 'mistakes', 'report']
  assert.equal(new Set(learning.map((name) => SPOTS[name].tone)).size, learning.length)
  assert.equal(new Set(learning.map((name) => SPOTS[name].icon)).size, learning.length)
  // Pages take the pair from the table, or use the same pair.
  const pairs = new Map(learning.map((name) => [SPOTS[name].icon, SPOTS[name].tone]))
  for (const file of ['pages/home/home.vue', 'pages/learn/learn.vue', 'pages/b2-practice/b2-practice.vue', 'pages/today/today.vue', 'components/StudyDesk.vue', 'components/StudyEntry.vue', 'pages/b2-vocabulary/b2-vocabulary.vue']) {
    for (const [, tone, icon] of read(file).matchAll(/ios-tile--(\w+)"[^>]*><AppIcon name="(\w+)"/g)) if (pairs.has(icon)) assert.equal(tone, pairs.get(icon), `${file}: ${icon}`)
  }
  for (const [, icon, tone] of read('pages/profile/profile.vue').matchAll(/icon: '(\w+)', tone: '(\w+)'/g)) if (pairs.has(icon)) assert.equal(tone, pairs.get(icon), `profile: ${icon}`)
})

test('home, practice and the course page take the names of features from one list', () => {
  const [zh, en] = [subjectsCopy(false), subjectsCopy(true)]
  assert.deepEqual(Object.keys(zh), Object.keys(en))
  for (const name of [...courses.COURSE_SUBJECTS, 'review', 'mistakes', 'report', 'recall', 'assessment']) assert.ok(zh[name] && en[name], name)
  for (const file of ['components/StudyDesk.vue', 'pages/b2-practice/b2-practice.vue', 'pages/learn/learn.vue']) assert.match(read(file), /mobileT\([`']subjects\./, file)
})

test('a course stands under the subject its kind or code names', () => {
  const at = (contentCode, contentType = 'COURSE_UNIT') => courses.courseSubject({ contentCode, contentType })
  assert.equal(at('first-word.en.a1'), 'word')
  assert.equal(at('r5-walk-a1.phrases'), 'word')
  assert.equal(at('r5-walk-a1'), 'reading')
  assert.equal(at('coach.1.2'), 'coach')
  assert.equal(at('any', 'GRAMMAR'), 'grammar')
  assert.equal(at('coach.1.2', 'VOCABULARY'), 'word', 'the kind from the server comes first')
  assert.equal(at('p1', 'COURSE'), 'course')
  assert.equal(at('p1', 'SOMETHING_NEW'), 'course')
  const list = ['coach.1', 'coach.2', 'coach.3', 'first-word.a', 'walk'].map((contentCode) => ({ contentCode, contentType: 'COURSE_UNIT' }))
  assert.deepEqual(courses.subjectsIn(list), ['word', 'coach', 'reading'])
  assert.deepEqual(courses.mixedShelf(list, 4).map((item) => item.contentCode), ['first-word.a', 'coach.1', 'walk', 'coach.2'])
  assert.equal(courses.mixedShelf(list, 9).length, 5)
  assert.deepEqual(courses.mixedShelf([], 6), [])
})

test('decoration is silent and stands still when asked to', () => {
  for (const name of ['StarArt', 'StarSky', 'StarBurst', 'OrbitRing']) assert.match(read(`components/${name}.vue`), /aria-hidden="true"/, name)
  const styles = read('theme/stars.scss')
  const moving = [...styles.matchAll(/^\s*([^\n{}@]+?) \{[^{}\n]*\banimation: (?!none)/gm)].flatMap(([, selector]) => selector.split(',').map((part) => part.trim().split(/[\s>]+/).pop()))
  const [app, system] = [/\[data-motion="reduced"\], \[data-motion="off"\] \{[\s\S]*?\n\}/, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/].map((rule) => styles.match(rule)[0])
  assert.ok(moving.length >= 8, String(moving))
  for (const selector of new Set(moving)) if (!selector.startsWith('.star-burst')) for (const rule of [app, system]) assert.ok(rule.includes(selector), `${selector} keeps moving`)
  for (const rule of [app, system]) assert.match(rule, /\.star-burst \{ display: none/)
})

test('only the large drawing of a page twinkles, so scrolling stays smooth', () => {
  const styles = read('theme/stars.scss')
  for (const [, selector] of styles.matchAll(/^([^\n{}]*spot-star[^\n{}]*) \{[^{}\n]*animation(?:-delay)?: (?!none)/gm)) assert.match(selector, /^\.star-art--live /, selector)
  assert.doesNotMatch(read('components/StarRow.vue'), /\slive\b/)
})

test('the drawing styles use only variables that exist', () => {
  const made = [read('theme/stars.scss'), read('theme/glass.scss'), read('theme/spots.ts'), read('components/StarBurst.vue'), fs.readFileSync(path.join(packages, 'design-tokens/src/mobile.ts'), 'utf8')].join('\n')
  for (const [, name, fallback] of read('theme/stars.scss').matchAll(/var\((--[\w-]+)(,)?/g)) {
    if (fallback || name.endsWith('-') || /^--ios-(violet|blue|green|orange|pink|gold|gray)/.test(name)) continue
    assert.ok(new RegExp(`['\\s;{(]${name}'?:`).test(made), `${name} is not defined`)
  }
})

test('the reading line on the home page says how far the learner is', () => {
  assert.match(read('components/StudyDesk.vue'), /name="reading"[^\n]*:note="readingNote" :done="finished \? t\.complete : ''"/)
  assert.match(read('components/StudyDesk.vue'), /readingNote=computed\([^\n]*finished\.value \? t\.value\.complete[^\n]*ux\.value\.continueAt\+/)
})

test('every entry of the four tabs is a line of the one shared list', () => {
  const tabs = ['pages/home/home.vue', 'components/StudyDesk.vue', 'pages/b2-practice/b2-practice.vue', 'pages/learn/learn.vue', 'pages/profile/profile.vue']
  for (const file of tabs) {
    const page = read(file)
    const template = page.slice(page.indexOf('<template>'), page.indexOf('<style'))
    assert.match(template, /class="[^"]*star-list/, file)
    // No grids of icons, no shelf that scrolls sideways, and no second kind of row beside the shared one.
    assert.doesNotMatch(page, /star-(grid|shelf|cover|card)\b/, file)
    assert.doesNotMatch(template, /class="ios-row\b|<scroll-view/, file)
    assert.ok([...template.matchAll(/class="(?:[^"]* )?star-hero[ "]|look="hero"/g)].length <= 2, `${file}: one main card for a view`)
  }
})
