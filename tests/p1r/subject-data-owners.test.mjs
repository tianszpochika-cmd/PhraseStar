import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

// ADR-0033: every service that keeps personal data declares what happens to each of its tables.
const services = resolve(import.meta.dirname, '../../services')
const manifestOf = (service) => join(services, service, 'src/main/resources/privacy/subject-data.json')
const owners = readdirSync(services).filter((service) => existsSync(manifestOf(service))).sort()
/** Hold no row about one person: content, orchestration, aggregates and the redacted audit trail. IAM erases itself. */
const WITHOUT_PERSONAL_ROWS = ['analytics-service', 'audit-service', 'content-service', 'core-api', 'iam-service', 'workflow-service']
/** Kept because the row is about no person at all. The key is the table, the value says why. */
const noPersonalData = (service) => JSON.parse(readFileSync(manifestOf(service), 'utf8')).withoutPersonalData ?? []

function tables(service) {
  const directory = join(services, service, 'src/main/resources/db/migration')
  const found = new Set()
  const files = readdirSync(directory).filter((name) => name.endsWith('.sql'))
    .sort((a, b) => Number(/\d+/.exec(a)[0]) - Number(/\d+/.exec(b)[0]))
  for (const file of files) {
    const sql = readFileSync(join(directory, file), 'utf8').replace(/--[^\n]*/g, '')
    for (const [, verb, , name] of sql.matchAll(/\b(CREATE|DROP)\s+TABLE\s+(IF\s+(?:NOT\s+)?EXISTS\s+)?`?(\w+)`?/gi)) {
      if (verb.toUpperCase() === 'CREATE') found.add(name); else found.delete(name)
    }
    for (const [, pairs] of sql.matchAll(/\bRENAME\s+TABLE\s+([^;]+);/gi)) {
      for (const [, from, to] of pairs.matchAll(/`?(\w+)`?\s+TO\s+`?(\w+)`?/gi)) { found.delete(from); found.add(to) }
    }
  }
  return found
}

test('every service with a schema either owns personal data or is listed as having none', () => {
  const withSchema = readdirSync(services).filter((service) => existsSync(join(services, service, 'src/main/resources/db/migration')))
  assert.deepEqual(withSchema.filter((service) => !owners.includes(service) && !WITHOUT_PERSONAL_ROWS.includes(service)), [])
  assert.equal(owners.length, 9)
})

for (const service of owners) {
  test(`${service} decides what happens to every table`, () => {
    const manifest = JSON.parse(readFileSync(manifestOf(service), 'utf8'))
    assert.equal(manifest.service, service)
    const declared = new Set([...manifest.tables.map((entry) => entry.table), ...noPersonalData(service).map((entry) => entry.table)])
    const actual = tables(service)
    assert.deepEqual([...actual].filter((name) => !declared.has(name)), [], 'tables without a decision')
    assert.deepEqual([...declared].filter((name) => !actual.has(name)), [], 'decisions about tables that do not exist')
  })
}

test('both orchestrators call every owner, and the nine copies stay the same', () => {
  const iam = readFileSync(join(services, 'iam-service/src/main/resources/application.yaml'), 'utf8').split('account-deletion:')[1]
  const learner = readFileSync(join(services, 'learner-service/src/main/resources/application.yml'), 'utf8').split('export:').at(-1)
  for (const service of owners) {
    assert.ok(iam.includes(`${service}:`), `iam-service does not erase ${service}`)
    assert.ok(learner.includes(`${service}:`), `learner-service does not export ${service}`)
  }
  assert.ok(learner.includes('iam-service:'))
  const copies = owners.map((service) => {
    const root = join(services, service, 'src/main/java/com/englishflow')
    const file = readdirSync(root, { recursive: true }).find((name) => name.endsWith(join('privacy', 'SubjectDataConfiguration.java')))
    assert.ok(file, `missing SubjectDataConfiguration.java for ${service}`)
    return readFileSync(join(root, file), 'utf8').split('\n').filter((line) => !/^package |^import com\.englishflow\./.test(line)).join('\n')
  })
  assert.equal(new Set(copies).size, 1)
})
