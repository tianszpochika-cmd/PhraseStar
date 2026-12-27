// Test the local command and redacted editor read without publishing or overwriting a catalogue unit.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { localClient } from './local-learner.mjs';
import { buildOwnerDrafts } from '../content/local-curriculum.mjs';

const editor=localClient();
const root='/admin/content-commands';
const contentCode='local.qa.evidence.v1';
const request=(body,expected=[202]) => editor.call('POST',root,body,expected,
  'qa-reading-'+createHash('sha256').update(JSON.stringify(body)).digest('hex'));
let stage='login';
try {
  await editor.start('editor');
  const source=buildOwnerDrafts(undefined,{withReadingEvidence:true}).readings[0].content;
  const content={ ...source,sourceCode:'LOCAL-QA-READING',licenseCode:'PENDING-REVIEW',title:'Local paragraph check' };
  content.readingArticle.articleId=510001;
  for(const [i,item] of content.gradableQuestions.entries()) item.itemId=51000101+i;
  const create={command:'CREATE_DRAFT',contentCode,content,expectedStateVersion:0};
  const invalid=structuredClone(create);
  invalid.content.gradableQuestions[0].evidenceBlockId='block-9999';
  stage='out of bounds';
  await request(invalid,[400]);
  stage='create';
  const first=await request(create);
  const read=()=>editor.call('GET',root+'/'+contentCode);
  const state=await read();
  assert.ok(state.editorDraft && !/answerRule|correctOption|readingRuleSeal|gradableQuestions/.test(JSON.stringify(state)));
  const {gradableQuestions,readingArticle,...visible} = content;
  const update={command:'SAVE_DRAFT',contentCode,expectedStateVersion:first.stateVersion,targetVersionNumber:1,
    content:{...visible,title:'Local paragraph check, revision two',preserveSealedMaterial:true}};
  stage='non-integer revision';
  await request({...update,targetVersionNumber:1.5},[400]);
  stage='revision';
  const second=await request(update);
  assert.ok(second.stateVersion>first.stateVersion);
  assert.equal((await request(update)).stateVersion,second.stateVersion);
  stage='stale revision';
  await request({...update,content:{...update.content,title:'Stale revision'}},[409]);
  const saved=await read();
  assert.ok(saved.editorDraft.title===update.content.title);
  assert.ok(!/answerRule|correctOption|readingRuleSeal|gradableQuestions/.test(JSON.stringify(saved)));
  assert.ok(saved.reviewSubmissionReady!==true);
  console.log(JSON.stringify({result:'PASS',draftVersions:2,noSensitiveFields:true,notPublished:true}));
} catch {
  console.error(JSON.stringify({result:'FAIL',stage,status:editor.calls.at(-1)?.status,code:editor.calls.at(-1)?.code}));
  process.exitCode=1;
} finally { await editor.finish(); }
