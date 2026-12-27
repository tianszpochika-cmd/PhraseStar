// ADR-0037 stays outside the production event catalog. This generator owns
// the wire records and their local-only constant tables in both services.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const contract = JSON.parse(readFileSync(join(root, 'packages/contracts/local-review/review.schema.json'),'utf8'));
const schemas = contract.$defs;
const mode = process.argv[2] ?? '--check';
assert.ok(['--check','--generate'].includes(mode));
const py = spawnSync(process.env.PYTHON ?? 'python', ['-c', [
  'import json,sys,jsonschema',
  'doc=json.load(sys.stdin)',
  'jsonschema.Draft202012Validator.check_schema(doc)',
  'validator=jsonschema.Draft202012Validator(doc,format_checker=jsonschema.FormatChecker())',
  'def sample(schema):',
  '  if "$ref" in schema: return sample(doc["$defs"][schema["$ref"].rsplit("/",1)[1]])',
  '  if "const" in schema: return schema["const"]',
  '  if "enum" in schema: return schema["enum"][0]',
  '  if schema["type"]=="object": return {k:sample(v) for k,v in schema["properties"].items()}',
  '  if schema["type"]=="integer": return 1',
  '  if schema.get("format")=="uuid": return "00000000-0000-4000-a000-000000000001"',
  '  if schema.get("format")=="date-time": return "2026-12-26T01:02:03Z"',
  '  pattern=schema["pattern"]',
  '  prefix="rq_" if "rq_" in pattern else "req_" if "req_" in pattern else ""',
  '  return prefix + "a"*(64 if "{64}" in pattern else 32) + (":1" if "}:[" in pattern else "")',
  'for case in doc["oneOf"]:',
  '  example=sample(case);validator.validate(example)',
  '  for field in example: assert not validator.is_valid({k:v for k,v in example.items() if k!=field})',
  '  assert not validator.is_valid(dict(example,answer="forbidden"))',
  '  if "payload" in example: assert not validator.is_valid(dict(example,payload=dict(example["payload"],title="untrusted")))',
  '  if "payload" in example and "verificationStage" in example["payload"]:',
  '    for stage in ["D1","D7","SRS"]: validator.validate(dict(example,payload=dict(example["payload"],verificationStage=stage)))',
  '    assert not validator.is_valid(dict(example,payload=dict(example["payload"],verificationStage="DUE")))',
].join('\n')],{input:JSON.stringify(contract),encoding:'utf8',windowsHide:true});
assert.equal(py.status,0,py.stderr || 'Python jsonschema is required');
assert.equal(contract['x-internal-operations'].length, 3);
for (const op of contract['x-internal-operations']) {
  assert.ok(op.path.startsWith('/internal/v1/') && op.method === 'POST');
  assert.ok(schemas[op.request] && schemas[op.response]);
}
assert.deepEqual(Object.keys(contract['x-source-fields']).sort(),Object.keys(schemas.Payload.properties).sort());
assert.deepEqual(schemas.Payload.properties.verificationStage.enum,['D1','D7','SRS']);
assert.ok(schemas.Check.required.includes('verificationStage'));
assert.deepEqual(schemas.Check.properties.verificationStage,schemas.Payload.properties.verificationStage);
assert.equal(contract['x-srs-source'].queueVersion,1);
const learning = join(root,'services/learning-service/src/main');
const migrations = ['V16__verified_learning_practice.sql','V22__verified_repair_schedule.sql']
  .map(file => readFileSync(join(learning,'resources/db/migration',file),'utf8')).join('\n');
const ledger = ['web/RepairLedger.java','domain/RepairSchedule.java']
  .map(file=>readFileSync(join(learning,'java/com/englishflow/learning',file),'utf8')).join('\n');
for (const path of Object.values(contract['x-source-fields']).flat()) {
  const [column,...fields] = path.replace(/^learning_verified_practice[.]/,'').split('.');
  assert.ok(migrations.includes(column), 'missing source ' + column);
  for (const field of fields) assert.ok(ledger.includes(field),'missing repair field ' + field);
}

function output(file, value) {
  if (mode === '--generate') {
    mkdirSync(dirname(file), {recursive:true});
    writeFileSync(file,value);
  } else assert.equal(readFileSync(file,'utf8'),value, 'stale wire definition ' + file);
}
const rules = [];
const records = [];
const ts = [];
for (const [name, s] of Object.entries(schemas)) {
  assert.equal(s.additionalProperties,false);
  assert.deepEqual(s.required,Object.keys(s.properties));
  const fields = [], guards = [], types = [];
  for (const [key, spec] of Object.entries(s.properties)) {
    const ref = spec.$ref?.split('/').at(-1);
    const type = ref ?? (spec.type === 'integer' ? 'int' : spec.format === 'date-time' ? 'Instant' : 'String');
    fields.push(type + ' ' + key);
    types.push('  readonly ' + key + ': ' + (ref ?? (spec.enum ? spec.enum.map(v=>JSON.stringify(v)).join(' | ')
      : Object.hasOwn(spec,'const') ? JSON.stringify(spec.const) : type==='int' ? 'number':'string')));
    if (type !== 'int') guards.push(key + ' == null');
    if (Object.hasOwn(spec,'const')) {
      if (type === 'int') guards.push(key + ' != ' + spec.const);
      else {
        rules.push(name + '.' + key + '=' + spec.const);
        guards.push('!constant("' + name + '.' + key + '").equals(' + key + ')');
      }
    }
    if (spec.pattern) guards.push('!' + key + '.matches(' + JSON.stringify(spec.pattern) + ')');
    if (spec.enum) guards.push('!Set.of(' + spec.enum.map(v => JSON.stringify(v)).join(', ') + ').contains(' + key + ')');
    if (spec.minimum !== undefined) guards.push(key + ' < ' + spec.minimum);
  }
  assert.ok(guards.length, 'wire record has no validation rules: ' + name);
  records.push('    public record ' + name + '(' + fields.join(',\n            ') + ') {\n        public ' + name + ' {\n'
    + '            if (' + guards.join('\n                    || ') + ') throw new IllegalArgumentException("invalid ' + name + '");\n        }\n    }\n');
  ts.push('export type ' + name + ' = {\n' + types.join('\n') + '\n}\n');
}
const header = '// Generated by scripts/contracts/local-review-check.mjs. ADR-0037 only.\n';
output(join(root,'packages/contracts/local-review/wire.ts'),header + ts.join('\n'));
for (const domain of ['learning','notification']) {
  const dir = join(root,'services',domain + '-service','src/main');
  const channel = readFileSync(join(root,'packages/contracts/local-review/LocalReviewChannel.java.template'),'utf8');
  output(join(dir,'java/com/englishflow',domain,'localreview/LocalReviewChannel.java'), channel.replace('DOMAIN',domain));
  output(join(dir,'resources/localreview/wire.properties'), '# ADR-0037, generated from review.schema.json\n' + rules.join('\n') + '\n');
  const code = header + 'package com.englishflow.' + domain + '.localreview;\n\n'
    + 'import java.time.Instant;\nimport java.util.Properties;\nimport java.util.Set;\n\n'
    + 'public final class LocalReviewWire {\n    private LocalReviewWire() {}\n'
    + '    private static final Properties VALUES = new Properties();\n    static {\n'
    + '        try (var in = LocalReviewWire.class.getResourceAsStream("/localreview/wire.properties")) {\n'
    + '            VALUES.load(in);\n        } catch (java.io.IOException e) { throw new IllegalStateException(e); }\n    }\n'
    + '    public static String constant(String field) { return java.util.Objects.requireNonNull(VALUES.getProperty(field)); }\n\n'
    + records.join('\n') + '}\n';
  output(join(dir,'java/com/englishflow',domain,'localreview/LocalReviewWire.java'),code);
}
console.log('ADR-0037 contracts: schema, 6 wire shapes, source fields, Java and TS OK');
