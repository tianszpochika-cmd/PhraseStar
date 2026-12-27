import assert from 'node:assert/strict';
import path from 'node:path';
import { checkDocker, docker, root, readJson, run } from './local.mjs';

const mailFile = 'infra/docker/docker-compose.mailpit.yml';
const image = 'axllent/mailpit@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721';
const project = 'phrasestar-synthetic-mail';
const registry = readJson(path.join(root,'config/local-ports.json'));
const mappings = [['mailpit-smtp',1025],['mailpit-ui',8025]];
const compose = (...options) => docker('compose','-p',project,'-f',mailFile,...options);
function validateBindings(ports) {
  assert.equal(ports.length,mappings.length);
  for (const [key,target] of mappings) {
    assert(ports.some(p=>p.host_ip==='127.0.0.1' && p.target===target && p.protocol==='tcp'
      && Number(p.published)===registry.services[key].port),'Unexpected mail binding');
  }
}
function inspect() {
  const id=compose('ps','-aq','mailpit');
  if (!id) return null;
  assert.match(id,/^[0-9a-f]{12,64}$/);
  const [info]=JSON.parse(docker('inspect',id));
  const labels=info.Config.Labels;
  assert.equal(labels['com.docker.compose.project'],project);
  assert.equal(labels['com.docker.compose.service'],'mailpit');
  assert.equal(path.resolve(labels['com.docker.compose.project.config_files']).toLowerCase(),
    path.resolve(root,mailFile).toLowerCase(),'Unexpected mail project');
  assert.equal(info.Config.Image,image);
  assert(info.HostConfig.ReadonlyRootfs && info.HostConfig.Tmpfs['/tmp']);
  const bindings=info.HostConfig.PortBindings;
  assert.equal(Object.keys(bindings).length,2);
  for(const [key,target] of mappings) assert.deepEqual(bindings[target+'/tcp'],
    [{HostIp:'127.0.0.1',HostPort:String(registry.services[key].port)}]);
  return {id:info.Id, running:info.State.Running, healthy:info.State.Health?.Status==='healthy'};
}

export function mail(command) {
  checkDocker();
  const config=JSON.parse(compose('config','--format','json'));
  assert.equal(config.services.mailpit.image,image);
  assert.equal(config.networks.mailbox.driver,'bridge');
  assert(!Object.keys(config.services.mailpit.environment).some(key=>/RELAY|FORWARD/.test(key)));
  validateBindings(config.services.mailpit.ports);
  const previous=inspect();
  if (command==='status') return {running:!!previous?.running,healthy:!!previous?.healthy};
  if (command==='stop') {
    if (previous?.running) docker('stop',previous.id);
    return {running:false};
  }
  assert.equal(command,'start');
  if (!previous?.running) {
    for(const [name] of mappings) {
      run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
        'pnpm ports:check -- --service '+name+'; exit $LASTEXITCODE'],{stdio:'inherit'});
    }
    compose('up','-d','--wait','--wait-timeout','45','mailpit');
  }
  const state=inspect();
  assert(state?.healthy,'Mailpit not ready');
  assert(docker('port',state.id,'1025/tcp')==='127.0.0.1:'+registry.services['mailpit-smtp'].port);
  assert(docker('port',state.id,'8025/tcp')==='127.0.0.1:'+registry.services['mailpit-ui'].port);
  return {running:true,healthy:true,started:!previous?.running};
}
