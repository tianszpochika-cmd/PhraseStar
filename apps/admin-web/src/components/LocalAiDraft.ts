import type { LocalDraft, Record as Generation } from '../../../../packages/contracts/phase2-local/types'
import type { ContentDraftCommand } from '../domain/content'

export type Candidate = { digest: string; command: ContentDraftCommand }
const sourceCode = 'LOCAL-EN-AI-V1'
const licenseCode = 'PENDING-REVIEW'

function valid(value: unknown): asserts value {
  if (!value) throw new Error('Draft preflight failed')
}
function plain(text: string, max = 400) {
  valid(typeof text === 'string' && text.trim() && text.length <= max && !/[\p{Cc}\p{Cf}<>@]|https?:|[0-9]{6}/iu.test(text))
  return text
}
function canonical(input: unknown): string {
  if (Array.isArray(input)) return '[' + input.map(item => canonical(item) + ';').join('') + ']'
  if (typeof input === 'object' && input) {
    const data = input as Record<string, unknown>
    return '{' + Object.keys(data).sort().map(key => JSON.stringify(key) + ':' + canonical(data[key]) + ';').join('') + '}'
  }
  valid(input !== undefined && (typeof input !== 'number' || Number.isSafeInteger(input)))
  return JSON.stringify(input)
}
async function fingerprint(payload: unknown) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(payload)))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}
function contains(text: string, term: string) {
  const normalized = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
  const phrase = normalized(term).replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
  return new RegExp('(?:^|[^a-z0-9_])' + phrase + '(?:$|[^a-z0-9_])').test(normalized(text))
}

export async function prepareCandidate(record: Generation): Promise<Candidate> {
  valid(record.synthetic && record.state === 'DELIVERED' && record.task === 'content'
    && record.provider === 'qwen4-35b-a3b-local' && record.result && 'reading' in record.result
    && record.result.source === 'LOCAL_QWEN' && record.result.model === record.provider
    && record.result.prompt_version === record.prompt_version)
  const draft: LocalDraft = record.result
  valid(draft.status === 'draft' && ['A1','A2','B1'].includes(draft.level)
    && draft.words.length === 1 && draft.reading.blocks.length === 2 && draft.questions.length === 1)
  const title = plain(draft.reading.title, 200)
  const word = draft.words[0]
  const headword = plain(word.headword, 96)
  const example = { en: plain(word.example.en), cn: plain(word.example.cn) }
  valid(contains(example.en, headword))
  const blocks = draft.reading.blocks.map(block => ({ text: plain(block.text), translation: plain(block.translation) }))
  valid(blocks[0].text !== blocks[1].text)
  const q = draft.questions[0]
  valid(q.options.length === 3 && new Set(q.options.map(t => t.trim().toLowerCase())).size === 3
    && Number.isSafeInteger(q.answerIndex) && q.answerIndex >= 0 && q.answerIndex < 3
    && /^block-[12]$/.test(q.evidenceBlockId))
  const evidence = blocks[Number(q.evidenceBlockId.slice(6)) - 1]
  for (const [i, term] of q.options.entries()) {
    plain(term)
    valid(i === q.answerIndex ? contains(evidence.text, term) : blocks.every(b => !contains(b.text, term)))
  }
  const digest = await fingerprint(draft)
  const contentCode = 'lab.ai.reading.' + digest.slice(0, 32)
  const origin = { model: draft.model, promptVersion: draft.prompt_version, sourceDigest: digest,
    explanationDigest: await fingerprint(plain(q.explanation)) }
  // No answer, explanation or question text is copied to item definitions.
  const payload = {
    summary: 'LOCAL-EN-AI-V1 ' + draft.prompt_version,
    contentLocale: 'en-US', targetLevel: draft.level,
    items: [{ itemCode: contentCode + '.word', itemType: 'VOCABULARY', displayOrder: 1,
      stimulusRef: 'text:' + contentCode, displayText: headword,
      definition: { skill: 'VOCABULARY', headword, meaningCn: plain(word.meaningCn), example, origin } }],
    readingArticle: { articleId: 100000000000 + Number.parseInt(digest.slice(0, 11), 16), blocks },
    gradableQuestions: [{ itemId: 20000000000000 + Number.parseInt(digest.slice(11, 22), 16),
      stem: plain(q.stem), options: q.options.map((label, i) => ({ optionId: 'abc'[i], label })),
      answerRule: { correctOption: 'abc'[q.answerIndex] }, evidenceBlockId: q.evidenceBlockId }],
  }
  return { digest, command: { contentCode, contentType: 'COURSE_UNIT', title, sourceCode, licenseCode,
    contentHash: await fingerprint(payload), allowsLearning: false, payload } }
}
