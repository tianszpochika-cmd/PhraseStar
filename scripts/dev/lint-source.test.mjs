import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lintFile} from './lint-source.mjs';

test('checks actual code instead of comments, literal words and getter/setter pairs',()=>{
  const good = "/* debugger; */ const label = 'any'; const x={get p(){return 2},set p(v:number){}}";
  assert.deepEqual(lintFile('apps/demo.ts',good),[]);
  const bad = "const one:any = { a:1, 'a':2 };\ndebugger; eval(one); new Function(one)";
  const errors = lintFile('apps/demo.ts',bad);
  assert.deepEqual(errors.map(i=>i.code),['no-explicit-any','no-duplicate-key','no-debugger','no-eval','no-new-function']);
  assert.deepEqual(errors.map(i=>i.line),[1,1,2,2,2]);
  assert.match(lintFile('packages/source.ts','let = {')[0].code,/^syntax/);
});

test('Vue setup and uni-app renderjs both participate',()=>{
  const component = '<template><view/></template>\n<script setup lang="ts">\nlet x:any\n</script>\n'
    + '<script module="audio" lang="renderjs">debugger;</script>';
  const errors = lintFile('apps/mobile/src/Check.vue',component);
  assert.deepEqual(errors.map(i=>[i.line,i.code]),[[5,'no-debugger'],[3,'no-explicit-any']]);
  assert.ok(lintFile('apps/learner-web/src/Broken.vue','<template><div></template>').some(i=>i.code==='vue/parse'));
});
