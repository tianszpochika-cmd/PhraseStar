// L18. Gated suites may create users, schemas and fixtures only inside a fresh disposable MySQL.
// No host port, retained volume, registry pull or write to a running application's Maven target.
//
// node scripts/dev/isolated-mysql-suites.mjs --isolated all
// node scripts/dev/isolated-mysql-suites.mjs --isolated social content
// node scripts/dev/isolated-mysql-suites.mjs --summary <report-uuid> [<rerun-uuid> ...]
// node --test scripts/dev/isolated-mysql-suites.test.mjs
//
// Windows Docker Desktop must already have mysql:8.0 (or explicit --mysql84), maven:3.9-eclipse-temurin-25,
// and the host's Maven repository populated by a normal local build. The report includes per-class counts.
// For this 2026-12-26 run the existing discovery found 42 JDBC classes in 14 services. All 77 tests ran
// with no failures or skips after rerunning content under the two required JDBC URL conventions. The
// first two setup errors remain in the original report. Summary files live in .runtime/isolated-mysql.
// LocalCourseReplayTest (course simulator) and LocalMailpitDeliveryTest (SMTP) use their own runners.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { discoverGatedClasses } from '../runtime/run-gated-db-tests.mjs';
import { root, secureLocalDirectory } from './windows/local.mjs';

const maven = 'maven:3.9-eclipse-temurin-25';
const registry = JSON.parse(fs.readFileSync(join(root,'config/local-ports.json'),'utf8'));
const port = registry.services.mysql.port;
const adminUrl = 'jdbc:mysql://127.0.0.1:' + port + '/';
const jdbc = schema => adminUrl + schema + '?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC&allowPublicKeyRetrieval=true&useSSL=false';
const transient = () => randomBytes(8).toString('hex');
const sourceHash = classes => createHash('sha256').update(classes.map(c=>fs.readFileSync(c.path,'utf8')).join('\n')).digest('hex');

export function suites() {
  const groups = new Map();
  for (const item of discoverGatedClasses(root)) {
    if (item.name === 'LocalCourseReplayTest' && item.property === 'local.course.preview') continue;
    if (item.name === 'LocalMailpitDeliveryTest' && item.property === 'iam.mailpit.integration') continue;
    assert(/^[a-z-]+$/.test(item.service) && /^[A-Za-z0-9_]+$/.test(item.name) && /^[A-Za-z0-9.:-]+$/.test(item.property));
    if (!groups.has(item.service)) groups.set(item.service,[]);
    groups.get(item.service).push(item);
  }
  return groups;
}

export function plan(classes, secret) {
  const env = {};
  const schemas = new Map();
  const admin = prefix => {
    env[prefix + '_URL'] = adminUrl;
    env[prefix + '_USER'] = 'root';
    env[prefix + '_PASSWORD'] = secret;
  };
  for (const entry of classes) {
    const source = fs.readFileSync(entry.path,'utf8');
    const prefixes = [...new Set([...source.matchAll(/\b([A-Z0-9_]+_TEST_ADMIN)_(?:USER|PASSWORD|URL)\b/g)].map(m=>m[1]))];
    for (const prefix of prefixes) admin(prefix);
    if (prefixes.length) continue;
    switch (entry.property) {
      case 'iam.jdbc.integration':
        schemas.set('iam_service',false);
        Object.assign(env,{ IAM_JDBC_URL:jdbc('iam_service'),IAM_JDBC_USERNAME:'root',IAM_JDBC_PASSWORD:secret });
        break;
      case 'iam.jdbc.migration.integration': {
        const schema='iam_v13_test_' + transient();
        schemas.set(schema,false);
        Object.assign(env,{ IAM_V13_TEST_SCHEMA:schema, IAM_V13_TEST_JDBC_URL:jdbc(schema),
          IAM_V13_TEST_JDBC_USERNAME:'root', IAM_V13_TEST_JDBC_PASSWORD:secret });
        break;
      }
      case 'learning.relay.integration':
        schemas.set('learning_service',true);
        Object.assign(env,{ LEARNING_RELAY_TEST_JDBC_URL:jdbc('learning_service'),
          LEARNING_RELAY_TEST_JDBC_USER:'root', LEARNING_RELAY_TEST_JDBC_PASSWORD:secret });
        break;
      case 'learning.reading.integration':
      case 'learning.archive.integration':
      case 'learning.curriculum.integration': {
        const topic=entry.property.split('.')[1];
        const prefix='LEARNING_' + topic.toUpperCase() + '_TEST_';
        const schema='learning_' + topic + '_test_' + transient();
        schemas.set(schema,false);
        env[prefix + 'SCHEMA']=schema;
        env[prefix + 'USER']='root';
        env[prefix + 'PASSWORD']=secret;
        break;
      }
      case 'workflow.jdbc.integration':
        schemas.set('workflow_service',true);
        Object.assign(env,{ WORKFLOW_JDBC_TEST_JDBC_URL:jdbc('workflow_service'),
          WORKFLOW_JDBC_TEST_USERNAME:'root', WORKFLOW_JDBC_TEST_PASSWORD:secret });
        break;
      default: throw new Error('Unmapped database gate: ' + entry.name);
    }
  }
  return { env, schemas };
}

export function resultsOf(output, classes, exit) {
  const parsed = new Map();
  for (const hit of output.matchAll(/Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+),.*? -- in ([\w.$]+)/g)) {
    const name=hit[5].split('.').at(-1);
    parsed.set(name,{ name, tests:Number(hit[1]), failures:Number(hit[2]), errors:Number(hit[3]), skipped:Number(hit[4]) });
  }
  const results=classes.map(({name})=>parsed.get(name) ?? {name,tests:0,missing:true});
  return { passed:exit===0 && results.every(row=>row.tests>0 && !row.failures && !row.errors && !row.skipped),
    tests:results.reduce((sum,r)=>sum+r.tests,0), classes:results };
}

// B9 requires a URL that ends at the slash. The two older tests replace "/?" to select their database.
// Run both unmodified URL contracts in the same disposable server but separate Maven processes.
export function jdbcGroups(classes) {
  const usesQuery = row => ['LegacyPhoneticsBackfillMigrationTest','ReviewTrailJdbcRoundTripTest'].includes(row.name);
  return [
    { rows: classes.filter(row=>!usesQuery(row)), values:{} },
    { rows: classes.filter(usesQuery), values:{ CONTENT_FLYWAY_TEST_ADMIN_URL:jdbc('') } },
  ].filter(group=>group.rows.length);
}

function task(service, classes, image) {
  const secret=randomBytes(32).toString('hex');
  const {env, schemas}=plan(classes,secret);
  const environment={ ...process.env, MYSQL_ROOT_PASSWORD:secret, ...env };
  const diagnostics=output=>output.replaceAll(secret,'[redacted]').split(/\r?\n/)
    .filter(row=>/ERROR|Exception|failed|denied|unknown|not found/i.test(row) && !/WARN |password|credential|secret|authorization|token|user=/i.test(row))
    .slice(0,10).map(row=>row.slice(0,260));
  function docker(args, options={}) {
    const {error,status,stdout,stderr}=spawnSync('docker',args,{env:environment,windowsHide:true,encoding:'utf8',
      timeout:options.timeout ?? 60000,maxBuffer:12*1024*1024,input:options.input});
    const output=(stdout ?? '')+'\n'+(stderr ?? '');
    if (options.maven) {
      const result=resultsOf(output,options.maven,status);
      return { ...result, ...(result.passed ? {} : { diagnostics:diagnostics(output),exit:status,error:error?.code }) };
    }
    if (error || status !== 0) throw new Error('Docker step failed: '+JSON.stringify(diagnostics(output)));
    return stdout.trim();
  }
  const mysql = 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -u root --protocol=TCP -h 127.0.0.1 -P ' + port + ' -N -B';
  return async () => {
    assert.equal(registry.host,'127.0.0.1');
    assert.equal(port,13306);
    assert(!process.env.DOCKER_HOST);
    assert.match(docker(['context','inspect','--format','{{.Endpoints.docker.Host}}']),/^(npipe:\/\/|unix:\/\/)/);
    for (const ref of [maven,image]) docker(['image','inspect',ref,'--format','{{.Id}}']);
    const instance=docker(['run','-d','--rm','--network','none','--pull=never','--cpus=1.5','--memory=1g',
      '--tmpfs','/var/lib/mysql:rw,nosuid,size=768m','-e','MYSQL_ROOT_PASSWORD',image,
      '--bind-address=127.0.0.1','--mysqlx=OFF','--port='+port,'--innodb-buffer-pool-size=96M']);
    assert.match(instance,/^[a-f0-9]{64}$/);
    let broker;
    try {
      assert.equal(docker(['inspect','--format','{{.HostConfig.NetworkMode}}',instance]),'none');
      if (classes.some(row=>row.property==='gamification.recovery.integration')) {
        assert.equal(service,'gamification');
        const image=JSON.parse(fs.readFileSync(join(root,'config/local-services.json'),'utf8')).services.kafka.image;
        const cluster=randomBytes(16).toString('base64url');
        const config={CLUSTER_ID:cluster,KAFKA_NODE_ID:'1',KAFKA_PROCESS_ROLES:'broker,controller',
          KAFKA_CONTROLLER_QUORUM_VOTERS:'1@127.0.0.1:9093',
          KAFKA_LISTENERS:'PLAINTEXT://127.0.0.1:19092,CONTROLLER://127.0.0.1:9093',
          KAFKA_ADVERTISED_LISTENERS:'PLAINTEXT://127.0.0.1:19092',
          KAFKA_LISTENER_SECURITY_PROTOCOL_MAP:'PLAINTEXT:PLAINTEXT,CONTROLLER:PLAINTEXT',
          KAFKA_CONTROLLER_LISTENER_NAMES:'CONTROLLER',KAFKA_INTER_BROKER_LISTENER_NAME:'PLAINTEXT',
          KAFKA_AUTO_CREATE_TOPICS_ENABLE:'false',KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR:'1',
          KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS:'0',KAFKA_LOG_DIRS:'/tmp/isolated-log'};
        // Only the isolated database network namespace. No host ports or app topics.
        broker=docker(['run','-d','--rm','--network','container:'+instance,'--pull=never',
          '--tmpfs','/tmp/isolated-log:rw,nosuid,nodev,mode=1777',
          ...Object.entries(config).flatMap(([key,value])=>['-e',key+'='+value]),image]);
        assert.match(broker,/^[a-f0-9]{64}$/);
        assert.equal(docker(['inspect','--format','{{.HostConfig.NetworkMode}}',broker]),'container:'+instance);
        env.ISOLATED_GAMIFICATION_CLUSTER=environment.ISOLATED_GAMIFICATION_CLUSTER=cluster;
      }
      const deadline=Date.now()+120000;
      for (;;) {
        if (docker(['exec',instance,'sh','-ec',mysql+' -e "SELECT 1" 2>/dev/null || true'])==='1') break;
        assert(Date.now()<deadline,'MySQL did not become ready');
        await wait(1200);
      }
      const owner=join(root,'services',service+'-service');
      for (const [schema,migrate] of schemas) {
        assert(/^[a-z][a-z0-9_]+$/.test(schema));
        let input='CREATE DATABASE '+schema+' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\nUSE '+schema+';\n';
        if (migrate) {
          const migrations=join(owner,'src/main/resources/db/migration');
          const files=fs.readdirSync(migrations).filter(f=>/^V\d+__.*\.sql$/.test(f))
            .sort((a,b)=>parseInt(a.slice(1))-parseInt(b.slice(1)));
          assert(files.length>0,'Owner migrations missing');
          for (const file of files) input+=fs.readFileSync(join(migrations,file),'utf8')+'\n';
        }
        docker(['exec','-i',instance,'sh','-ec',mysql],{ input });
      }
      const results=jdbcGroups(classes).map(({rows,values})=>{
        Object.assign(environment,values);
        const gates=[...new Set(rows.map(c=>'-D'+c.property+'=true'))];
        const names=rows.map(c=>c.name).join(',');
        return docker(['run','--rm','--pull=never','--cpus=2','--memory=2600m','--network','container:'+instance,
        '--mount','type=bind,source='+join(owner,'src')+',target=/test-src,readonly',
        '--mount','type=bind,source='+join(owner,'pom.xml')+',target=/test-pom.xml,readonly',
        '--mount','type=bind,source='+join(homedir(),'.m2','repository')+',target=/cache,readonly',
        '--tmpfs','/work:rw,nosuid,size=768m','--workdir','/work',
        ...Object.keys(env).flatMap(name=>['-e',name]),
        '-e','JAVA_TOOL_OPTIONS=-XX:ActiveProcessorCount=2 -Xmx768m',
        '--entrypoint','sh',maven,'-ec',
        'cp /test-pom.xml ./pom.xml; cp -R /test-src ./src; mvn -o -B -ntp -Dmaven.repo.local=/cache "$@" test',
        '--',...gates,'-Dtest='+names],{maven:rows,timeout:720000});
      });
      return {service,passed:results.every(r=>r.passed),tests:results.reduce((n,r)=>n+r.tests,0),
        classes:results.flatMap(r=>r.classes),diagnostics:results.flatMap(r=>r.diagnostics??[])};
    } finally {
      try { if (/^[a-f0-9]{64}$/.test(broker)) docker(['stop','--time','20',broker]); }
      finally { docker(['stop','--time','20',instance]); }
    }
  };
}

async function main(args) {
  const groups=suites();
  const image=args.includes('--mysql84') ? 'mysql:8.4' : 'mysql:8.0';
  const choice=args.filter(v=>v!=='--mysql84');
  const folder=join(root,'.runtime','isolated-mysql');
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  secureLocalDirectory(folder);
  if (choice[0]==='--summary') {
    // Retain original reports and surface unsuccessful attempts. Only a later full rerun of a service supersedes it.
    const latest=new Map(), attempts=[];
    const inputs=choice.slice(1).map(id=>{
      assert(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id),'Expected report ID');
      const file=join(folder,id+'.json');
      const stat=fs.lstatSync(file);
      assert(stat.isFile() && stat.nlink===1 && stat.size<2000000);
      return { id, time:stat.mtimeMs, data:JSON.parse(fs.readFileSync(file,'utf8')) };
    }).sort((a,b)=>a.time-b.time);
    for (const {id,data} of inputs) {
      assert(data.image===image && data.maven===maven && data.network==='none' && data.hostPorts===0);
      for (const row of data.suites) {
        assert(groups.has(row.service));
        if (!row.passed) attempts.push({id, service:row.service,failed:row.classes?.filter(c=>c.missing || c.errors || c.skipped || c.failures).map(c=>c.name)});
        latest.set(row.service,{ id,...row });
      }
    }
    for (const [service,classes] of groups) {
      const row=latest.get(service);
      assert(row?.passed && row.source===sourceHash(classes),'Missing, failed or changed test suite: '+service);
      assert.deepEqual(row.classes.map(c=>c.name).sort(),classes.map(c=>c.name).sort());
      assert(row.classes.every(c=>c.tests>0 && c.failures===0 && c.errors===0 && c.skipped===0));
    }
    const classes=[...latest.values()].flatMap(row=>row.classes);
    const report={image,maven,network:'none',hostPorts:0,attempts,services:latest.size,classes:classes.length,
      tests:classes.reduce((n,c)=>n+c.tests,0),passed:true,latest:[...latest.values()]};
    const destination=join(folder,'summary-'+randomUUID()+'.json');
    fs.writeFileSync(destination,JSON.stringify(report,null,2),{mode:0o600,flag:'wx'});
    console.log(JSON.stringify({services:latest.size,classes:classes.length,tests:report.tests,passed:true,destination}));
    return;
  }
  assert(choice[0]==='--isolated' && choice.length>=2,'Specify --isolated all or space-separated service stems');
  const names=choice[1]==='all' && choice.length===2 ? ['social',...[...groups.keys()].filter(s=>s!=='social')] : choice.slice(1);
  assert(names.every(name=>groups.has(name)) && new Set(names).size===names.length,'Unknown or duplicate service');
  const file=join(folder,randomUUID()+'.json');
  const report={ image, maven, network:'none', hostPorts:0, suites:[], passed:false };
  console.log(file);
  for (const service of names) {
    const classes=groups.get(service);
    const start=Date.now();
    let result;
    try { result=await task(service,classes,image)(); }
    catch(error) { result={service,passed:false,reason:error.message.slice(0,640)}; }
    result.elapsedMs=Date.now()-start;
    result.source=sourceHash(classes);
    report.suites.push(result);
    fs.writeFileSync(file,JSON.stringify(report,null,2),{mode:0o600});
    console.log(JSON.stringify({service,passed:result.passed,tests:result.tests,elapsedMs:result.elapsedMs}));
  }
  report.passed=report.suites.every(row=>row.passed);
  fs.writeFileSync(file,JSON.stringify(report,null,2),{mode:0o600});
  if (!report.passed) process.exitCode=1;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
