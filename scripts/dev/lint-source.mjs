// Use the same compilers as the four apps. Check the full source tree,
// including untracked work, so a clean diff can never turn lint into a no-op.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { parse } = createRequire(resolve(root,'apps/learner-web/package.json'))('vue/compiler-sfc');
const apps = ['learner-web','admin-web','mobile','official-site'];
const source = /\.(?:[cm]?[jt]s|[jt]sx|vue)$/;
const ignored = /(?:^|\/)(?:generated|tests?|__tests__|node_modules|dist|\.nuxt|\.output|unpackage|public)(?:\/|$)/;

export function lintFile(name, contents) {
  const issues = [];
  function report(line, code) { issues.push({name, line, code}); }
  function script(body, ext, offset) {
    const tree = ts.createSourceFile(name+'.'+ext, body, ts.ScriptTarget.Latest, false);
    const line = pos => offset + tree.getLineAndCharacterOfPosition(pos).line;
    for (const d of tree.parseDiagnostics) report(line(d.start), 'syntax/TS'+d.code);
    function visit(node) {
      const flag = code => report(line(node.getStart(tree)), code);
      if (node.kind === ts.SyntaxKind.AnyKeyword) flag('no-explicit-any');
      if (ts.isDebuggerStatement(node)) flag('no-debugger');
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'eval') flag('no-eval');
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Function') flag('no-new-function');
      if (ts.isObjectLiteralExpression(node)) {
        const keys = new Set();
        for (const property of node.properties) {
          if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)
              && !ts.isMethodDeclaration(property)) continue;
          const key = property.name;
          if (!ts.isIdentifier(key) && !ts.isStringLiteral(key) && !ts.isNumericLiteral(key)) continue;
          if (keys.has(key.text)) report(line(key.getStart(tree)), 'no-duplicate-key');
          keys.add(key.text);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  if (name.endsWith('.vue')) {
    // uni-app compiles renderjs as a separate script, alongside script setup.
    const normalized = name.startsWith('apps/mobile/') ? contents.replace(
      /<script module="(\w+)" lang="renderjs">([\s\S]*?)<\/script>/g, (match, module, body, index) => {
        script(body, 'js', contents.slice(0,index).split('\n').length);
        return '<renderjs module="'+module+'">'+body+'</renderjs>';
      }) : contents;
    const { descriptor, errors } = parse(normalized, {filename:name,sourceMap:false});
    for (const err of errors) report(err.loc?.start?.line ?? 1,'vue/parse');
    for (const part of [descriptor.script,descriptor.scriptSetup].filter(Boolean)) {
      script(part.content, part.lang ?? 'js', part.loc.start.line);
    }
  } else script(contents, name.slice(name.lastIndexOf('.')+1), 1);
  return issues;
}

export function lintWorkspace() {
  const files = execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard','--','apps','packages'],
    { cwd:root,windowsHide:true,encoding:'utf8',maxBuffer:32*1024**2 }).split('\0')
    .filter(file=>source.test(file) && !ignored.test(file));
  const counts = {};
  const issues = [];
  for (const name of files) {
    const origin = name.split('/').slice(0,2).join('/');
    const full = resolve(root,name);
    if (!lstatSync(full).isFile()) throw new Error('Expected source file: '+name);
    counts[origin] = (counts[origin] ?? 0)+1;
    issues.push(...lintFile(name,readFileSync(full,'utf8')));
  }
  for (const name of [...apps.map(app=>'apps/'+app),'packages/domain','packages/api-client']) {
    if (!counts[name]) throw new Error('No files checked: '+name);
  }
  return {files:files.length,counts,issues};
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const result=lintWorkspace();
  console.log(JSON.stringify(result,null,2));
  if (result.issues.length) process.exitCode=1;
}
