/**
 * Generate a loopback-only IAM test CA, PKCS12 and JVM truststore.
 *
 * Windows uses per-user, per-checkout state. No system trust or keychain
 * changes are made, and the CLI emits public metadata only.
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { currentMaterialDir, defaultMaterialDir, legacyMaterialDir, ordinaryDirectory, prepareTlsParent, protectWindowsTls } from './material-location.mjs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const KEY_ALIAS = 'r3-iam';
export const PUBLIC_FILES = ['test-ca.pem', 'iam-server.p12', 'trust.p12', 'iam-signer.pem', 'public.json', 'local.env'];

export { defaultMaterialDir };

export function assertMaterialDirectory(directory) {
  const resolved = path.resolve(directory);
  const allowed = [path.resolve(defaultMaterialDir()), path.resolve(tmpdir())];
  if (!allowed.some((root) => resolved === root || resolved.startsWith(root + path.sep))) {
    throw new Error(`refusing to write TLS material outside the checkout's local IAM storage or the system temp dir: ${resolved}`);
  }
  return resolved;
}

export function certificateSpkiHash(pemPath) {
  const publicKeyPem = execFileSync('openssl', ['x509', '-in', pemPath, '-pubkey', '-noout'], { encoding: 'utf8' });
  const publicKeyDer = execFileSync('openssl', ['pkey', '-pubin', '-outform', 'der'], { input: publicKeyPem });
  return createHash('sha256').update(publicKeyDer).digest('base64');
}

function run(command, args, env) {
  execFileSync(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
}

function writeSecret(file, text) {
  writeFileSync(file, text, { mode: 0o600 });
  chmodSync(file, 0o600);
}

function inventory(dir) {
  ordinaryDirectory(dir);
  const files = [...PUBLIC_FILES, 'test-key.pem'].sort();
  assert.deepEqual(readdirSync(dir).sort(), files, 'Unexpected or incomplete local IAM directory');
  return files.map(name => {
    const file = path.join(dir, name);
    const info = lstatSync(file);
    assert(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && info.size > 0 && info.size < 1024 * 1024,
      'Local IAM material must consist of private regular files');
    return createHash('sha256').update(readFileSync(file)).digest('hex');
  });
}

// Called only by the managed Windows launcher before any JVM is started.
// Existing app state is moved atomically on its own volume, never regenerated
// to conceal an unreadable or incomplete credential set.
export function prepareManagedIamTls(root = process.cwd(), now = Date.now()) {
  assert.equal(process.platform, 'win32');
  const target = defaultMaterialDir(root);
  const parent = prepareTlsParent(root);
  const legacy = legacyMaterialDir(root);
  const existing = currentMaterialDir(root);
  assert.equal(path.dirname(target),parent);
  assert.equal(path.basename(target),'r3-iam-tls');
  assert.equal(path.resolve(root,'.runtime','r3-iam-tls'),legacy);
  let moved=false;
  if (existing === legacy) {
    ordinaryDirectory(path.dirname(legacy));
    const before=inventory(legacy);
    const old=loadIamTls(legacy);
    assert(old && !existsSync(target), 'Invalid legacy IAM material or occupied destination');
    assert.equal(path.parse(realpathSync(legacy)).root.toLowerCase(),path.parse(realpathSync(parent)).root.toLowerCase(),
      'A credential relocation must stay on the original volume');
    protectWindowsTls(legacy);
    renameSync(legacy,target);
    try {
      protectWindowsTls(target);
      assert.deepEqual(inventory(target),before,'IAM material changed on relocation');
      assert.equal(loadIamTls(target)?.spki,old.spki);
    } catch (error) {
      if (!existsSync(legacy)) renameSync(target,legacy);
      throw error;
    }
    moved=true;
  }
  if (!existsSync(target) || !readdirSync(target).length) {
    assert(!readdirSync(parent).some(name=>/^r3-iam-tls[.](?:renew|previous)-/.test(name)),
      'An interrupted renewal requires recovery before creating a new identity');
    prepareIamTls({root});
    protectWindowsTls(target);
  }
  inventory(target);
  protectWindowsTls(target);
  const active=loadIamTls(target);
  assert(active,'Unreadable Windows IAM material');
  const cert=new X509Certificate(readFileSync(active.caPem));
  assert(cert.checkIP('127.0.0.1') && Date.parse(cert.validFrom)<=now,'Invalid local certificate start or address');
  const metadata={moved,renewed:false,spki:active.spki};
  // Keep the original two-day lifetime, renew before the final 24 hours.
  if (Date.parse(cert.validTo)-now > 86400000) return metadata;
  const suffix=randomUUID();
  const next=path.join(parent,'r3-iam-tls.renew-'+suffix);
  const previous=path.join(parent,'r3-iam-tls.previous-'+suffix);
  assert(!existsSync(previous) && !existsSync(next));
  mkdirSync(next,{mode:0o700});
  protectWindowsTls(next);
  const renewed=generate(next,{},target);
  protectWindowsTls(next);
  inventory(next);
  const refreshed=new X509Certificate(readFileSync(renewed.caPem));
  assert(renewed.spki===active.spki && refreshed.checkIP('127.0.0.1') &&
    Date.parse(refreshed.validFrom)<=Date.now() && Date.parse(refreshed.validTo)>now &&
    Date.parse(refreshed.validTo)>Date.parse(cert.validTo),'Invalid replacement certificate');
  assert(readFileSync(renewed.signerPem).equals(readFileSync(active.signerPem)), 'IAM signing identity changed');
  renameSync(target,previous);
  try { renameSync(next,target); }
  catch(error) {
    if(!existsSync(target)) renameSync(previous,target);
    throw error;
  }
  return {...metadata,renewed:true};
}

/**
 * Create material when the directory is empty. An existing complete directory
 * is left untouched. A partial directory is refused so a failed run is not
 * silently overwritten.
 */
export function prepareIamTls(options = {}) {
  const directory = assertMaterialDirectory(options.directory ?? defaultMaterialDir(options.root));
  const managed = process.platform === 'win32' && directory === defaultMaterialDir(options.root);
  if (managed) {
    if (currentMaterialDir(options.root) !== directory) throw new Error('Use the managed Windows start to relocate existing IAM material');
    prepareTlsParent(options.root);
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  ordinaryDirectory(directory);
  chmodSync(directory, 0o700);
  if (managed) {
    if (readdirSync(directory).length) inventory(directory);
    protectWindowsTls(directory);
  }
  const existing = loadIamTls(directory);
  if (existing) return { ...existing, created: false };
  const present = [...PUBLIC_FILES, 'test-key.pem'].filter((name) => existsSync(path.join(directory, name)));
  if (present.length) throw new Error(`incomplete TLS directory ${directory}; remove it before generating again`);
  return generate(directory,options);
}

function generate(directory,options,prior) {
  const keystorePassword = randomBytes(18).toString('hex');
  const truststorePassword = randomBytes(18).toString('hex');
  const env = { ...process.env, R3_KEYSTORE_PASSWORD: keystorePassword, R3_TRUSTSTORE_PASSWORD: truststorePassword };
  const caPem = path.join(directory, 'test-ca.pem');
  const keyPem = path.join(directory, 'test-key.pem');
  const keyStore = path.join(directory, 'iam-server.p12');
  const trustStore = path.join(directory, 'trust.p12');
  const signer = path.join(directory, 'iam-signer.pem');
  if (prior) copyFileSync(path.join(prior,'test-key.pem'),keyPem);
  const keyArgs = prior ? ['-key',keyPem] : ['-newkey','rsa:3072','-nodes','-keyout',keyPem];
  run('openssl', ['req', '-x509', ...keyArgs, '-sha256', '-days', String(options.days ?? 2),
    '-subj', '/CN=r3 local IAM loopback', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost',
    '-out', caPem], env);
  chmodSync(keyPem, 0o600);
  chmodSync(caPem, 0o600);
  run('openssl', ['pkcs12', '-export', '-in', caPem, '-inkey', keyPem, '-out', keyStore,
    '-name', KEY_ALIAS, '-passout', 'env:R3_KEYSTORE_PASSWORD'], env);
  chmodSync(keyStore, 0o600);
  const keytool = options.keytool ?? 'keytool';
  run(keytool, ['-importcert', '-noprompt', '-alias', KEY_ALIAS, '-file', caPem,
    '-keystore', trustStore, '-storetype', 'PKCS12', '-storepass:env', 'R3_TRUSTSTORE_PASSWORD'], env);
  chmodSync(trustStore, 0o600);
  if (prior) copyFileSync(path.join(prior,'iam-signer.pem'),signer);
  else run('openssl', ['genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:3072', '-out', signer], env);
  chmodSync(signer, 0o600);
  const spki = certificateSpkiHash(caPem);
  const fingerprint = execFileSync('openssl', ['x509', '-in', caPem, '-noout', '-fingerprint', '-sha256'], { encoding: 'utf8' }).trim();
  const publicRecord = {
    kind: 'R3_LOCAL_IAM_TLS',
    host: '127.0.0.1',
    port: 18087,
    keyAlias: KEY_ALIAS,
    caPem: 'test-ca.pem',
    keyStore: 'iam-server.p12',
    trustStore: 'trust.p12',
    signer: 'iam-signer.pem',
    spkiSha256: spki,
    fingerprintSha256: fingerprint,
    san: ['IP:127.0.0.1', 'DNS:localhost'],
    issuerClaim: 'http://127.0.0.1:18087',
    jwks: 'https://127.0.0.1:18087/api/v1/auth/jwks',
  };
  writeFileSync(path.join(directory, 'public.json'), JSON.stringify(publicRecord, null, 2) + '\n', { mode: 0o644 });
  writeSecret(path.join(directory, 'local.env'), `KEYSTORE_PASSWORD=${keystorePassword}\nTRUSTSTORE_PASSWORD=${truststorePassword}\n`);
  const loaded = loadIamTls(directory);
  if (!loaded) throw new Error('TLS material was written but could not be reloaded');
  return { ...loaded, created: true };
}

function readEnvFile(file) {
  const values = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index <= 0) continue;
    values[trimmed.slice(0, index)] = trimmed.slice(index + 1);
  }
  return values;
}

/** Return absolute paths and passwords, or null when the directory is absent. */
export function loadIamTls(directory = currentMaterialDir()) {
  const resolved = path.resolve(directory);
  const publicFile = path.join(resolved, 'public.json');
  const envFile = path.join(resolved, 'local.env');
  if (!existsSync(publicFile) || !existsSync(envFile)) return null;
  const record = JSON.parse(readFileSync(publicFile, 'utf8'));
  const secrets = readEnvFile(envFile);
  const required = ['caPem', 'keyStore', 'trustStore', 'signer', 'keyAlias', 'spkiSha256'];
  if (record.kind !== 'R3_LOCAL_IAM_TLS' || required.some((key) => !record[key])) return null;
  if (record.caPem !== 'test-ca.pem' || record.keyStore !== 'iam-server.p12' || record.trustStore !== 'trust.p12'
      || record.signer !== 'iam-signer.pem' || record.host !== '127.0.0.1' || record.port !== 18087
      || record.keyAlias !== KEY_ALIAS) return null;
  if (!secrets.KEYSTORE_PASSWORD || !secrets.TRUSTSTORE_PASSWORD) return null;
  const caPem = path.join(resolved, record.caPem);
  const keyStore = path.join(resolved, record.keyStore);
  const trustStore = path.join(resolved, record.trustStore);
  const signerPem = path.join(resolved, record.signer);
  if ([caPem, keyStore, trustStore, signerPem].some((file) => !existsSync(file))) return null;
  const spki = certificateSpkiHash(caPem);
  if (spki !== record.spkiSha256) return null;
  return {
    directory: resolved,
    caPem,
    keyStore,
    trustStore,
    signerPem,
    keyAlias: record.keyAlias,
    spki,
    keystorePassword: secrets.KEYSTORE_PASSWORD,
    truststorePassword: secrets.TRUSTSTORE_PASSWORD,
    issuer: record.issuerClaim,
    jwks: record.jwks,
  };
}

function main() {
  const dirFlag = process.argv.indexOf('--dir');
  const directory = dirFlag >= 0 ? process.argv[dirFlag + 1] : defaultMaterialDir();
  const material = prepareIamTls({ directory });
  process.stdout.write(JSON.stringify({
    created: material.created,
    directory: material.directory,
    spkiSha256: material.spki,
    caPem: material.caPem,
    listen: 'https://127.0.0.1:18087',
  }) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
