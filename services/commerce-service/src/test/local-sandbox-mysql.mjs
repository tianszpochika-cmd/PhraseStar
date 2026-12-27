// Runs only the two MySQL-owning suites. No host socket, persistent volume, existing schema or shared Maven target.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'

assert.deepEqual(process.argv.slice(2),['--isolated'])
const owner = fileURLToPath(new URL('../../',import.meta.url))
const repository = join(homedir(),'.m2','repository')
const runner = 'maven:3.9-eclipse-temurin-25'
const mysql = 'mysql:8.4'
const secret = randomBytes(32).toString('hex')
const env = {...process.env,MYSQL_ROOT_PASSWORD:secret}
for (const prefix of ['COMMERCE_TENANT','COMMERCE_FLYWAY']) {
  env[prefix + '_TEST_ADMIN_PASSWORD'] = secret
  env[prefix + '_TEST_ADMIN_USER'] = 'root'
  env[prefix + '_TEST_ADMIN_URL'] = 'jdbc:mysql://127.0.0.1:3306/'
}
function docker(args,limit = 120000) {
  const result = spawnSync('docker',args,{env,windowsHide:true,encoding:'utf8',timeout:limit,maxBuffer:4*1024*1024})
  if (result.error || result.status !== 0) {
    const diagnostics = (result.stdout + '\n' + result.stderr).replaceAll(secret,'[redacted]').split(/\r?\n/)
      .filter(row => /ERROR|Exception|failed|denied|not found/i.test(row) && !/password|credential|authorization|secret/i.test(row))
      .slice(0,8).map(row => row.slice(0,220))
    console.error(JSON.stringify({error:result.error?.code,status:result.status,diagnostics}))
    throw new Error('Isolated test command failed')
  }
  return result.stdout.trim()
}
assert.ok(!env.DOCKER_HOST)
const endpoint = docker(['context','inspect','--format','{{.Endpoints.docker.Host}}'])
assert.match(endpoint,/^(npipe:\/\/|unix:\/\/)/)
for (const image of [runner,mysql]) docker(['image','inspect',image,'--format','{{.Id}}'])
const instance = docker(['run','-d','--rm','--network','none','--pull=never','--tmpfs','/var/lib/mysql:rw,nosuid,size=1g',
  '-e','MYSQL_ROOT_PASSWORD',mysql,'--bind-address=127.0.0.1','--mysqlx=OFF'])
assert.match(instance,/^[0-9a-f]{64}$/)
try {
  assert.equal(docker(['inspect','--format','{{.HostConfig.NetworkMode}}',instance]),'none')
  let ready = false
  for (let tries = 0; tries < 60; tries++) {
    const status = docker(['exec',instance,'sh','-c',
      'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -u root -h 127.0.0.1 --protocol=TCP -N -B -e "SELECT 1" 2>/dev/null || true'])
    if (status === '1') { ready = true; break }
    await wait(1500)
  }
  assert.ok(ready,'Isolated MySQL did not start')
  const variables = ['COMMERCE_TENANT','COMMERCE_FLYWAY'].flatMap(prefix =>
    ['URL','USER','PASSWORD'].flatMap(suffix => ['-e',prefix + '_TEST_ADMIN_' + suffix]))
  const result = docker(['run','--rm','--pull=never','--network','container:' + instance,
    '--mount','type=bind,source=' + join(owner,'src') + ',target=/test-src,readonly',
    '--mount','type=bind,source=' + join(owner,'pom.xml') + ',target=/test-pom.xml,readonly',
    '--mount','type=bind,source=' + repository + ',target=/cache,readonly',
    '--tmpfs','/work:rw,nosuid,size=768m','--workdir','/work',...variables,
    '--entrypoint','sh',runner,'-ec',
    'cp /test-pom.xml ./pom.xml; cp -R /test-src ./src; ' +
    'mvn -o -B -ntp -Dmaven.repo.local=/cache -Dcommerce.tenant.integration=true -Dcommerce.migration.integration=true ' +
    '-Dtest=CommerceTenantIsolationTest,CommerceFlywayMigrationTest test'],600000)
  assert.match(result,/Tests run: 2, Failures: 0, Errors: 0, Skipped: 0/)
  console.log(JSON.stringify({result:'PASS',suites:['CommerceTenantIsolationTest','CommerceFlywayMigrationTest'],
    tests:2,skipped:0,mysql,runner,network:'none',hostPorts:0}))
} finally {
  docker(['stop','--time','20',instance],45000)
}
