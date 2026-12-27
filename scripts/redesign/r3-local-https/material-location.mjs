// Windows-local loopback credentials belong to one user and one checkout.
// Their location never comes from an HTTP parameter or a configuration file.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export const legacyMaterialDir = (root = process.cwd()) => path.resolve(root, '.runtime', 'r3-iam-tls');
export function defaultMaterialDir(root = process.cwd()) {
  if (process.platform !== 'win32') return legacyMaterialDir(root);
  const home = process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local');
  const resolved = realpathSync.native(root);
  const checkout = createHash('sha256').update(resolved.toLowerCase()).digest('hex').slice(0, 24);
  const target = path.resolve(home, 'PhraseStar', 'workspaces', checkout, 'r3-iam-tls');
  const relative = path.relative(resolved, target);
  assert(path.isAbsolute(relative) || relative.startsWith('..' + path.sep), 'Local app data must be outside this checkout');
  return target;
}

export function currentMaterialDir(root = process.cwd()) {
  const target = defaultMaterialDir(root);
  const previous = legacyMaterialDir(root);
  if (target !== previous && existsSync(previous)) {
    assert(!existsSync(target), 'Two local IAM identities found. Refusing to choose one.');
    return previous; // read-only compatibility until the next managed startup
  }
  return target;
}

export function ordinaryDirectory(dir) {
  // %TEMP% is often an 8.3 alias on Windows. Inspect each ancestor rather
  // than comparing its spelling with the expanded user profile path.
  const absolute=path.resolve(dir);
  for(let part=absolute;;part=path.dirname(part)) {
    const info=lstatSync(part);
    assert(info.isDirectory() && !info.isSymbolicLink(), 'Unexpected link in local IAM location');
    if(part===path.dirname(part) || process.platform!=='win32')break;
  }
}

export function protectWindowsTls(dir) {
  assert.equal(process.platform, 'win32');
  ordinaryDirectory(dir);
  // Set the ACL before a fresh key is written. Explicit inherited grants on a
  // previously generated test directory must not survive a same-volume move.
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$location = $env:PHRASESTAR_PRIVATE_FOLDER',
    '$me = [Security.Principal.WindowsIdentity]::GetCurrent().User',
    '$objects = @((Get-Item -Force -LiteralPath $location)) + @(Get-ChildItem -Force -LiteralPath $location)',
    'foreach ($entry in $objects) {',
    ' if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Link rejected"}',
    ' if($entry.PSIsContainer){',
    '  if($entry.FullName -ne $location){throw "Non-flat credential directory"}',
    '  $acl = [Security.AccessControl.DirectorySecurity]::new()',
    "  $rule = [Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','ContainerInherit,ObjectInherit','None','Allow')",
    ' } else {',
    '  $acl = [Security.AccessControl.FileSecurity]::new()',
    "  $rule = [Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','Allow')",
    ' }',
    ' $acl.SetAccessRuleProtection($true,$false)',
    ' $acl.AddAccessRule($rule)',
    ' $entry.SetAccessControl($acl)',
    ' $after = $entry.GetAccessControl()',
    ' $rules = @($after.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))',
    ' if(!$after.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $me.Value -or',
    "   $rules[0].AccessControlType -ne 'Allow' -or $rules[0].FileSystemRights -ne 'FullControl'){throw 'Unexpected credential ACL'}",
    '}',
  ].join('\n');
  execFileSync('powershell.exe', ['-NoProfile','-NonInteractive','-Command',script], {
    env: { ...process.env, PHRASESTAR_PRIVATE_FOLDER: realpathSync.native(dir) }, stdio:'pipe', windowsHide:true, timeout:30000,
  });
}

export function prepareTlsParent(root) {
  const parent = path.dirname(defaultMaterialDir(root));
  const base = path.dirname(path.dirname(path.dirname(parent)));
  ordinaryDirectory(base);
  for (const dir of [path.dirname(path.dirname(parent)), path.dirname(parent), parent]) {
    if (!existsSync(dir)) mkdirSync(dir, {mode:0o700});
    ordinaryDirectory(dir);
  }
  return parent;
}
