import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const records = JSON.parse(read('config/outbox-local-records.v1.json'))
const catalog = JSON.parse(read('packages/contracts/events/v1/catalog.json'))
const registered = new Set(catalog.events.map((event) => event.eventName))
const allLocal = new Set(Object.values(records.services).flat().map((entry) => entry.eventName))
const javaOf = (service, dir = `services/${service}/src/main/java`) => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
  .flatMap((entry) => entry.isDirectory() ? javaOf(service, `${dir}/${entry.name}`) : entry.name.endsWith('.java') ? [read(`${dir}/${entry.name}`)] : [])

/** Names that look like events but are envelope schemas, topics, consumer groups or rule versions. */
const notEvents = /^(?:cg\..+|(?:assessment|content|learner|learning)\.event|platform\..+|mastery\.rule)\.v\d+$/

for (const [service, list] of Object.entries(records.services)) {
  const local = list.map((entry) => entry.eventName)
  const source = javaOf(service).join('\n')
  const emitted = new Set([...source.matchAll(/"([a-z_]+(?:\.[a-z_-]+)+\.v\d+)"/g)].map((match) => match[1]).filter((name) => !notEvents.test(name)))

  test(`${service}: every event in the code is known: in the catalog or a local record`, () => {
    assert.deepEqual([...emitted].filter((name) => !registered.has(name) && !allLocal.has(name)), [])
  })

  test(`${service}: the local record list has no duplicates, gaps or stale names`, () => {
    assert.equal(new Set(local).size, local.length)
    assert.deepEqual(local.filter((name) => !emitted.has(name)), [])
    assert.ok(list.every((entry) => entry.reason))
  })
}

test('services start undelivered events as RECORDED and never claim them', () => {
  const port = (service, name) => read(`services/${service}-service/src/main/java/com/englishflow/${service}/port/${name}.java`)
  const local = (service) => records.services[`${service}-service`].map((entry) => entry.eventName)
  const assessment = port('assessment', 'AssessmentOutboxRelayPort').match(/DELIVERED_EVENT = "([^"]+)"/)[1]
  assert.ok(!local('assessment').includes(assessment))
  const learning = [...port('learning', 'LearningOutboxRelayPort').match(/DELIVERED_EVENTS = Set\.of\(([\s\S]*?)\);/)[1].matchAll(/"([^"]+)"/g)].map((match) => match[1])
  assert.deepEqual(learning.filter((name) => local('learning').includes(name) || !registered.has(name)), [])
  assert.ok(local('content').every((name) => /^content\.(?:item|lexeme)\./.test(name)))
  assert.match(read('services/learner-service/src/main/java/com/englishflow/learner/adapter/jdbc/JdbcLearnerProfileStore.java'), /'RECORDED'/)
  assert.equal(records.state, 'RECORDED')
})
