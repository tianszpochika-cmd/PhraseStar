import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../../', import.meta.url));
export const local = path.join(root, '.runtime', 'windows-local');
export const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
export const infra = readJson(path.join(root, 'config/local-services.json'));
const ports = readJson(path.join(root, infra.portSource));
const composeDir = path.dirname(path.resolve(root, infra.composeFile));
export function rehearsalName(id) {
  assert.match(id, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  return 'yx-rehearsal-' + id;
}
function projectName() {
  const id = process.env.PHRASESTAR_REHEARSAL_ID;
  if (!id) return 'yuxuexing-local';
  const expected = rehearsalName(id);
  assert.equal(process.env.COMPOSE_PROJECT_NAME, expected, 'Unexpected rehearsal target');
  const directory = path.join(local, expected);
  safeDirectory(path.dirname(local));
  safeDirectory(local);
  safeDirectory(directory);
  const file = path.join(directory, 'scope.json');
  assert(fs.lstatSync(file).isFile());
  const marker = readJson(file);
  assert.equal(marker.id, id);
  assert.equal(marker.root, root);
  return expected;
}
const project = projectName();

// OS-scoped exclusivity covers the interval between stopping the source and
// restoring it, when the normal application supervisor has no active marker.
export async function withLifecycleLock(action) {
  if (process.env.PHRASESTAR_REHEARSAL_ID) {
    const marker=readJson(path.join(local,project,'scope.json'));
    assert.equal(marker.pid,process.ppid,'Rehearsal requires its parent controller');
    return action();
  }
  const key=createHash('sha256').update(fs.realpathSync.native(root).toLowerCase()).digest('hex');
  const pipe=createServer(socket=>socket.destroy());
  await new Promise((resolve,reject)=>{
    pipe.once('error',()=>reject(new Error('Another local lifecycle operation is in progress')));
    pipe.listen('\\\\.\\pipe\\yx-windows-local-'+key,resolve);
  });
  try { return await action() }
  finally { pipe.close() }
}

// A cold start/configure hashes the entire local GGUF before launching a
// process. At 50 MiB/s a 34 GiB file alone needs more than eleven minutes.
// Leave the model guard, health probe, generation and other commands unchanged.
export function modelCommandTimeout(command, normalMs) {
  return command === 'configure' || command === 'start' ? 25 * 60_000 : normalMs;
}

export function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, {
    windowsHide: true, cwd: root, encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024, ...options,
  });
  // Docker inspect, Compose config and SQL output may include credentials.
  if (result.error || result.status !== 0) throw new Error(cmd + ' failed (' + (result.error?.code ?? result.status) + ')');
  return result.stdout?.trim();
}
export const docker = (...args) => run('docker', args);
export const compose = (...args) => docker('compose', '-f', infra.composeFile, ...args);

export function safeDirectory(dir) {
  const info = fs.lstatSync(dir);
  assert(info.isDirectory() && !info.isSymbolicLink(), 'Expected a regular directory: ' + dir);
}
export function preparePrivateDirectory() {
  for (const dir of [path.dirname(local), local]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
    safeDirectory(dir);
  }
  secureLocalDirectory(local);
}

// Existing, private subdirectory of this checkout's .runtime, before storing secrets in it.
export function secureLocalDirectory(dir) {
  const runtime = path.dirname(local);
  safeDirectory(runtime);
  assert.equal(path.dirname(path.resolve(dir)), runtime, 'Expected a direct child of .runtime');
  safeDirectory(dir);
  if (process.platform !== 'win32') {
    fs.chmodSync(dir, 0o700);
    return;
  }
  // POSIX mode bits are not enough on NTFS. Do not change permissions on other .runtime data.
  const sid = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '[Security.Principal.WindowsIdentity]::GetCurrent().User.Value']);
  assert(/^S-[0-9-]+$/.test(sid));
  run('icacls.exe', [dir, '/inheritance:r', '/grant:r', '*' + sid + ':(OI)(CI)F']);
}

export function validateCompose(config) {
  assert.equal(config.name, project, 'Unexpected Compose project');
  if (project !== 'yuxuexing-local') validateRehearsalMounts(config, project);
  for (const name of infra.requiredDependencies) {
    const spec = infra.services[name];
    const service = config.services[spec.composeService];
    assert.equal(service.image, spec.image, 'Unexpected image for ' + name);
    assert.equal(service.ports.length, spec.bindings.length, 'Unexpected ports for ' + name);
    for (const entry of spec.bindings) {
      const port = service.ports.find(p => p.target === entry.containerPort);
      assert.equal(port?.host_ip, '127.0.0.1', 'Binding must be loopback');
      assert.equal(Number(port.published), ports.services[entry.portKey].port, 'Unregistered port for ' + name);
    }
  }
}

export function validateRehearsalMounts(config, expected) {
  assert.equal(config.name, expected);
  assert.match(expected, /^yx-rehearsal-[a-f0-9-]{36}$/);
  for (const resource of ['networks','volumes']) {
    for (const [name,item] of Object.entries(config[resource])) {
      assert(!item.external && !item.driver_opts && !item.driverOpts, 'External storage is not isolated');
      if (resource==='volumes') assert(!item.driver || item.driver==='local','Only local volumes may be used');
      assert.equal(item.name, expected+'_'+name, 'Unexpected storage or network name');
    }
  }
  for (const name of infra.requiredDependencies) {
    const volume = 'yuxuexing-'+name;
    assert.equal(config.volumes[volume]?.name, expected+'_'+volume);
    const mounts=config.services[name].volumes;
    assert.equal(mounts.length,1);
    assert.equal(mounts[0].source,volume);
    assert(!mounts[0].read_only && !mounts[0].readOnly);
    assert.equal(mounts[0].target,{mysql:'/var/lib/mysql',kafka:'/tmp/kraft-combined-logs',minio:'/data',redis:'/data'}[name]);
  }
  for (const service of Object.values(config.services)) {
    assert(!service.container_name && !service.network_mode && !service.volumes_from);
    for(const mount of service.volumes ?? []) {
      assert.equal(mount.type,'volume');
      assert(Object.hasOwn(config.volumes,mount.source));
    }
  }
}

// Never operate on a remote Docker host, an unrelated checkout or a project name override.
export function checkDocker() {
  assert(!process.env.DOCKER_HOST, 'Use the local Docker Desktop context without DOCKER_HOST');
  const host = docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}');
  assert(host.startsWith('npipe:////./pipe/'), 'Local Windows Docker context required');
  validateCompose(JSON.parse(compose('config', '--format', 'json')));
}

export function validateContainer(info, name) {
  const labels = info.Config.Labels;
  assert.equal(labels['com.docker.compose.project'], project, 'Unexpected Compose project');
  assert.equal(labels['com.docker.compose.service'], name, 'Unexpected Compose service');
  assert.equal(path.relative(composeDir, labels['com.docker.compose.project.working_dir']), '',
    'Container belongs to a different checkout');
  assert.equal(info.Config.Image, infra.services[name].image, 'Unexpected image for ' + name);
  const bindings = info.HostConfig.PortBindings;
  assert.equal(Object.keys(bindings).length, infra.services[name].bindings.length);
  for (const { portKey, containerPort } of infra.services[name].bindings) {
    const mapped = bindings[containerPort + '/tcp'];
    assert.equal(mapped?.length, 1);
    assert.equal(mapped[0].HostIp, '127.0.0.1');
    assert.equal(+mapped[0].HostPort, ports.services[portKey].port);
  }
  return { id: info.Id, running: info.State.Running, healthy: info.State.Health?.Status === 'healthy', image: info.Image };
}

export function containers(names = infra.requiredDependencies) {
  const ids = compose('ps', '-a', '-q', ...names).split(/\s+/).filter(Boolean);
  const result = {};
  if (!ids.length) return result;
  for (const info of JSON.parse(docker('inspect', ...ids))) {
    const name = info.Config.Labels['com.docker.compose.service'];
    assert(names.includes(name) && !result[name], 'Unexpected or duplicate project container');
    result[name] = validateContainer(info, name);
  }
  return result;
}

export function verifyPorts(output, existing) {
  // pnpm may prefix its own banner and wrap an exit code. Parse the canonical check's result.
  const entries = [...output.matchAll(/^(FREE|BUSY)\s+(\d+)\s+([\w-]+)\s*$/gm)];
  assert.equal(entries.length, Object.keys(ports.services).length, 'Incomplete pnpm ports:check');
  assert.equal(new Set(entries.map(row => row[3])).size, entries.length, 'Duplicate port check result');
  for (const [, , port, name] of entries) assert.equal(+port, ports.services[name]?.port, 'Port registry mismatch');
  const allowed = new Set(infra.requiredDependencies.filter(n => existing[n]?.running)
    .flatMap(n => infra.services[n].bindings.map(b => b.portKey)));
  const conflicts = entries.filter(([, state, , name]) => state === 'BUSY' && !allowed.has(name));
  assert(!conflicts.length, 'Occupied ports; no processes were adopted: ' +
    conflicts.map(([, , port, name]) => name + '=' + port).join(', '));
}

export function checkCertificateDates(cert, now = Date.now()) {
  assert(Date.parse(cert.validFrom) <= now && now < Date.parse(cert.validTo),
    'IAM certificate not valid now; replace the local test materials after the stack is stopped');
}

export function startedHere(before, after) {
  return Object.fromEntries(infra.requiredDependencies
    .filter(name => !before[name]?.running && after[name]?.running)
    .map(name => [name, after[name].id]));
}

export function stopOwned(owned, current) {
  const ids = [];
  for (const [name, id] of Object.entries(owned)) {
    assert(infra.requiredDependencies.includes(name) && /^[a-f0-9]{64}$/.test(id), 'Invalid owned container');
    if (!current[name]?.running) continue;
    assert.equal(current[name].id, id, 'Refusing to stop a replacement container');
    ids.push(id);
  }
  return ids;
}
