import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync, realpathSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';
import { defaultMaterialDir, currentMaterialDir, legacyMaterialDir } from './material-location.mjs';
import { prepareManagedIamTls, prepareIamTls, loadIamTls } from './prepare-iam-tls.mjs';

const onWindows=process.platform==='win32'?test:test.skip;
function fixture(t) {
  const parent=realpathSync(tmpdir());
  const root=mkdtempSync(path.join(parent,'phrasestar-tls-check-'));
  const repo=path.join(root,'test checkout');
  const local=path.join(root,'app data');
  mkdirSync(repo);
  mkdirSync(local);
  const previous=process.env.LOCALAPPDATA;
  const originalPath=process.env.PATH;
  process.env.LOCALAPPDATA=local;
  process.env.PATH+=path.delimiter+path.join(process.env.ProgramFiles,'Git/mingw64/bin');
  t.after(()=>{
    process.env.LOCALAPPDATA=previous;
    process.env.PATH=originalPath;
    assert.equal(path.dirname(realpathSync(root)),parent);
    assert(path.basename(root).startsWith('phrasestar-tls-check-'));
    rmSync(root,{recursive:true,maxRetries:3});
  });
  return {repo,legacy:legacyMaterialDir(repo),dest:defaultMaterialDir(repo)};
}
function checkAccess(dest){
  const script=[
    '$ErrorActionPreference="Stop"',
    '$self=[System.Security.Principal.WindowsIdentity]::GetCurrent().User',
    '$dir=$env:TEST_PRIVATE_TLS',
    '$items=@((Get-Item -LiteralPath $dir))+@(Get-ChildItem -LiteralPath $dir -Force)',
    'if ($items.Count -ne 8) {throw "Missing TLS files"}',
    'foreach($item in $items){',
    '  $acl=$item.GetAccessControl()',
    '  $grants=@($acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]))',
    '  if(!$acl.AreAccessRulesProtected -or $grants.Count -ne 1 -or $grants[0].IdentityReference.Value -ne $self.Value){throw "ACL mismatch"}',
    '}'
  ].join('\n');
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{
    env:{...process.env,TEST_PRIVATE_TLS:dest},windowsHide:true,stdio:'pipe'
  });
}

onWindows('a relocated Windows identity retains its bytes and cannot select another checkout', t=>{
  const {repo,legacy,dest}=fixture(t);
  const initial=prepareIamTls({directory:legacy});
  const original=readdirSync(legacy).map(f=>[f,readFileSync(path.join(legacy,f))]);
  assert.equal(currentMaterialDir(repo),legacy);
  const result=prepareManagedIamTls(repo);
  assert.equal(result.moved,true);
  assert.equal(result.renewed,false);
  assert.equal(result.spki,initial.spki);
  assert.equal(currentMaterialDir(repo),dest);
  assert(!dest.startsWith(repo+path.sep));
  for(const [name,data] of original)assert(readFileSync(path.join(dest,name)).equals(data));
  checkAccess(dest);
  assert.deepEqual(prepareManagedIamTls(repo),{moved:false,renewed:false,spki:initial.spki});
  const other=path.join(repo,'another');
  mkdirSync(other);
  assert.notEqual(defaultMaterialDir(other),dest);
  mkdirSync(legacy);
  assert.throws(()=>prepareManagedIamTls(repo),/Two local/);
});

onWindows('a near-expiry certificate renews without discarding the old identity or changing signing keys', t=>{
  const {repo,legacy,dest}=fixture(t);
  const old=prepareIamTls({directory:legacy,days:1});
  const expiry=new X509Certificate(readFileSync(old.caPem)).validTo;
  const signer=readFileSync(old.signerPem);
  const result=prepareManagedIamTls(repo);
  assert(result.moved&&result.renewed);
  const active=loadIamTls(dest);
  assert.equal(result.spki,old.spki);
  assert.equal(active.spki,old.spki);
  assert(signer.equals(readFileSync(active.signerPem)));
  assert(Date.parse(new X509Certificate(readFileSync(active.caPem)).validTo)>Date.parse(expiry));
  const prior=readdirSync(path.dirname(dest)).filter(f=>f.startsWith('r3-iam-tls.previous-'));
  assert.equal(prior.length,1);
  const priorDir=path.join(path.dirname(dest),prior[0]);
  assert.equal(loadIamTls(priorDir).spki,old.spki);
  checkAccess(dest);
  checkAccess(priorDir);
});

onWindows('unknown files, partial output and extra hardlinks never migrate', t=>{
  const {repo,legacy}=fixture(t);
  mkdirSync(legacy,{recursive:true});
  writeFileSync(path.join(legacy,'local.env'),'incomplete');
  assert.throws(()=>prepareManagedIamTls(repo),/incomplete/);
  assert.equal(readFileSync(path.join(legacy,'local.env'),'utf8'),'incomplete');
  const other=path.join(repo,'other');
  mkdirSync(other);
  const complete=prepareIamTls({directory:legacyMaterialDir(other)});
  linkSync(complete.caPem,path.join(other,'copy'));
  assert.throws(()=>prepareManagedIamTls(other),/regular files/);
  assert.equal(currentMaterialDir(other),legacyMaterialDir(other));
});
