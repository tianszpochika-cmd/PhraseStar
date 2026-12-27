// Offline checks for private editorial material. Runtime schedules and scores remain with the owners.
const levels = ['A1', 'A2', 'B1'];
const normal = s => s.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const allowedWordClasses = ['NOUN', 'VERB', 'ADJ', 'ADV', 'PREP', 'PHRASE'];
const dimensions = { VOCABULARY: 3, BASIC_GRAMMAR: 3, READING: 2, LISTENING: 2 };
const safeIntegerId = n => Number.isSafeInteger(n) && n > 0 && (n < 266001 || n > 266010);

function check(condition, location, message) {
  if (!condition) throw new Error(`${location} · ${message}`);
}

function text(value, location, limit = 512) {
  check(typeof value === 'string' && value.trim().length > 0 && value.length <= limit, location, '文本缺失或超长');
  check(!/[\u0000-\u001f]|<[^>]+>|https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]+/iu.test(value), location, '包含控制符、标记、链接或联系方式');
  return value;
}

function unique(seen, key, location) {
  check(!seen.has(key), location, `重复值 ${key}`);
  seen.add(key);
}

function rejectUnsafeFields(value, location) {
  if (!value || typeof value !== 'object') return;
  for (const [name, entry] of Object.entries(value)) {
    const field = location + '.' + name;
    check(!/^(?:readingRuleSeal|authorizationEvidenceRef|permittedChannels|rightsAllowsLearning|publisher|tenantId|actor|owner|password|token)$/iu.test(name), field, '不能附加服务端事实或权限');
    if (/audio|mediaRef/iu.test(name)) check(entry === null, field, '无已核验的媒体授权');
    rejectUnsafeFields(entry, field);
  }
}

function optionAnswer(q, location) {
  text(q.stem, location + '.stem', 2048);
  check(Array.isArray(q.options) && q.options.length === 3, location + '.options', '需要三个选项');
  const labels = new Set();
  for (const [index, option] of q.options.entries()) {
    check(option.optionId === 'abc'[index], location + '.optionId', '选项编号错误');
    unique(labels, normal(text(option.label, location + '.label')), location + '.options');
  }
  const answer = q.options.find(o => o.optionId === q.answerRule?.correctOption);
  check(answer, location + '.correctOption', '答案没有对应选项');
  return answer.label;
}

// L39 shares the lexical and answer checks, but has no path to owner commands.
// Only fields in the fixture contract are accepted, including on nested objects.
export function validateFixtureDraft(input) {
  function only(obj, fields, key) {
    check(obj && typeof obj === 'object' && !Array.isArray(obj), key, '需要对象');
    check(Object.keys(obj).every(k => fields.includes(k)), key, '包含非草稿字段');
  }
  only(input, ['prompt_version', 'model', 'source', 'status', 'level', 'words', 'reading', 'questions'], 'draft');
  check(input.source === 'MOCK' && input.model === 'fixture-v1' && input.prompt_version === '1.0.0' &&
    input.status === 'draft' && levels.includes(input.level), 'draft', '来源、版本、状态或级别不匹配');
  only(input.reading, ['title', 'blocks'], 'reading');
  text(input.reading.title, 'reading.title', 255);
  const { blocks } = input.reading;
  check(Array.isArray(blocks) && blocks.length > 0 && blocks.length <= 50, 'blocks', '段落数超出范围');
  const uniqueBlocks = new Set();
  blocks.forEach((block, i) => {
    const key = 'block-' + (i + 1);
    only(block, ['text', 'translation', 'blockId'], key);
    check(!Object.hasOwn(block, 'blockId') || block.blockId === key, key, '段编号错误');
    unique(uniqueBlocks, normal(text(block.text, key + '.text')), key);
    text(block.translation, key + '.translation');
  });
  check(Array.isArray(input.words) && input.words.length > 0 && input.words.length <= 100, 'words', '词条数超出范围');
  const words = new Set();
  input.words.forEach((word, i) => {
    const key = 'words.' + i;
    only(word, ['headword', 'meaningCn', 'example'], key);
    const term = normal(text(word.headword, key + '.headword', 128));
    unique(words, term, key);
    text(word.meaningCn, key + '.meaningCn');
    only(word.example, ['en', 'cn'], key + '.example');
    text(word.example.cn, key + '.example.cn');
    const sentence = normal(text(word.example.en, key + '.example.en'));
    check(sentence.includes(term), key, '例句中缺少词条');
  });
  check(Array.isArray(input.questions) && input.questions.length > 0 && input.questions.length <= 100, 'questions', '题数超出范围');
  const stems = new Set();
  input.questions.forEach((q, i) => {
    const key = 'questions.' + i;
    only(q, ['stem', 'options', 'answerIndex', 'explanation', 'evidenceBlockId'], key);
    check(Number.isInteger(q.answerIndex) && q.answerIndex >= 0 && q.answerIndex <= 2, key, '答案越界');
    check(Array.isArray(q.options) && q.options.length === 3, key, '需要三个选项');
    optionAnswer({
      stem: q.stem, options: q.options.map((label, i) => ({ optionId: 'abc'[i], label })),
      answerRule: { correctOption: 'abc'[q.answerIndex] },
    }, key);
    unique(stems, normal(q.stem), key);
    text(q.explanation, key + '.explanation');
    check(blocks.some((_, n) => q.evidenceBlockId === 'block-' + (n + 1)), key, '依据段落无效');
  });
  return { status: 'VALID_DRAFT', words: words.size, blocks: blocks.length, questions: stems.size, allowsLearning: false };
}

function validateGroup(state, questions, skill, unit) {
  check(questions?.length === 3, skill, '每组需要原题和两个变式');
  for (const q of questions) {
    const location = skill + '.' + q.id;
    unique(state.ids, q.id, location);
    check(q.skill === skill && q.version === unit.version && q.level === unit.level, location, '知识点、版本或难度不一致');
    const answer = optionAnswer(q, location);
    unique(state.stems, normal(q.stem), location + '.stem');
    text(q.explanation, location + '.explanation');
    const required = questions.filter(other => q.id !== other.id);
    check(q.variantIds?.length === 2 && required.every(other => q.variantIds.includes(other.id)),
      location + '.variantIds', '变式缺失、自引用或跨组');
    if (skill === unit.id + '.grammar') {
      check(q.stem.split('___').length === 2 && q.model === q.stem.replace('___', answer) &&
        q.incorrectExample !== q.model && q.fillIn.stem === q.stem && q.fillIn.accepted.length === 1 &&
        q.fillIn.accepted[0] === answer, location + '.fillIn', '填空、正反例与答案不一致');
    }
  }
}

function validateUnit(state, unit) {
  const id = text(unit.id, 'lesson.id', 64);
  check(/^local\.en\.[a-z][a-z-]*$/u.test(id), id, '非法课程编码');
  check(unit.day === state.lessons.size + 1 && unit.status === 'draft' && unit.version === 1, id, '日期、状态或版本错误');
  check(levels.includes(unit.level), id + '.level', '未知难度');
  for (const key of ['goal', 'title', 'production', 'scene']) text(unit[key], id + '.' + key, key === 'title' ? 255 : 512);
  check(unit.prerequisites.every(key => state.lessons.has(key)), id + '.prerequisites', '先修缺失、倒序或成环');
  unique(state.lessons, id, id);
  const { article, grammar } = unit;
  check(safeIntegerId(article.articleId), id + '.articleId', '无效编号或覆盖密封题');
  unique(state.numericIds, article.articleId, id + '.articleId');
  check(article.blocks?.length === 3 && unit.words?.length === 5, id, '每课需要三段与五个新词');
  const length = article.blocks.map(b => b.text).join(' ').trim().split(/\s+/u).length;
  const [min, max] = { A1: [30, 60], A2: [45, 80], B1: [55, 110] }[unit.level];
  check(length >= min && length <= max, id + '.article', '文本长度超出本组微课范围');
  for (const [index, block] of article.blocks.entries()) {
    const key = id + '.blocks.' + index;
    check(Object.keys(block).every(k => ['blockId', 'text', 'translation'].includes(k)), key, '阅读段落不得包含答案或扩展字段');
    check(block.blockId === 'block-' + (index + 1), key, '段落编号错误');
    unique(state.passages, normal(text(block.text, key + '.text')), key);
    text(block.translation, key + '.translation');
    check(article.reading[index]?.evidenceBlockId === block.blockId, key + '.evidenceBlockId', '依据段落不匹配');
  }
  for (const [index, word] of unit.words.entries()) {
    const key = id + '.words.' + index;
    const block = article.blocks.find(b => b.blockId === word.blockId);
    for (const field of ['headword', 'meaningCn', 'phrase', 'translation']) text(word[field], key + '.' + field);
    check(allowedWordClasses.includes(word.pos), key + '.pos', '词性不合法');
    check(word.id === id + '.word.' + (index + 1), key + '.id', '词条编号错误');
    check(/^[a-z]+$/u.test(word.headword) && normal(block?.text ?? '').split(/[^a-z]+/u).includes(word.headword),
      key + '.blockId', '找不到带词条的例句');
    check(word.phrase.split(' ').includes(word.headword), key + '.phrase', '搭配缺少词条');
    // One row per headword in a pack. New meanings must be merged into senses before import.
    unique(state.words, normal(word.headword), key + '.headword');
    validateGroup(state, word.questions, word.id, unit);
    for (const [i, q] of word.questions.entries()) {
      check(optionAnswer(q, key) === (i ? word.headword : word.meaningCn), key + '.answerRule', '答案与对应词义不符');
    }
  }
  for (const field of ['topic', 'rule', 'error']) text(grammar[field], id + '.grammar.' + field);
  unique(state.topics, normal(grammar.topic), id + '.grammar.topic');
  validateGroup(state, grammar.questions, id + '.grammar', unit);
  validateGroup(state, article.reading, id + '.locate-detail', unit);
  for (const [index, q] of article.reading.entries()) {
    check(safeIntegerId(q.itemId) && q.itemId === article.articleId * 100 + index + 1, q.id, '题号非法');
    unique(state.numericIds, q.itemId, q.id);
  }
  const ordered = ['goal', 'vocabulary', 'grammar', 'reading', 'production', 'review'];
  check(unit.steps?.length === ordered.length && unit.steps.every((step, i) => step.type === ordered[i]) &&
    unit.steps[3].articleId === article.articleId &&
    unit.steps[1].wordIds.length === unit.words.length && unit.words.every((w, i) => unit.steps[1].wordIds[i] === w.id),
    id + '.steps', '课内任务引用不一致');
}

function validateForms(state, forms) {
  check(forms?.length === levels.length && levels.every(level => forms.some(p => p.level === level)), 'placement', '难度分层不完整');
  for (const paper of forms) {
    const key = paper.code;
    check(key === 'local.placement.' + paper.level.toLowerCase() && paper.feedback === 'AFTER_COMPLETION' &&
      paper.calibration === 'PENDING' && paper.version === 1, key, '候选卷不能替换正式卷或提前讲解');
    check(paper.questions.length === 10, key, '每卷需要十题');
    for (const [dimension, target] of Object.entries(dimensions)) {
      check(paper.questions.filter(q => q.dimension === dimension).length === target, key + '.' + dimension, '题数不符');
    }
    for (const q of paper.questions) {
      const location = key + '.' + q.id;
      unique(state.ids, q.id, location);
      optionAnswer(q, location);
      unique(state.stems, normal(q.stem), location);
      check(q.level === paper.level && q.maxScore === 10 && q.scoringVersion === 'p1-choice-v1', location, '难度或规则错误');
      for (const locale of ['zh-CN', 'en-US']) text(q.explanation?.[locale], location + '.explanation.' + locale);
      if (q.dimension === 'LISTENING') {
        text(q.transcript, location + '.transcript');
        check(q.audioAssetId === null && q.status === 'UNMEASURED', location, '未核验听力音频，必须标为未测');
      } else check(q.status === 'DRAFT', location, '只接受候选题');
    }
  }
}

export function validateCurriculum(pack) {
  rejectUnsafeFields(pack, 'pack');
  const source = pack.provenance;
  check(pack.version === 1 && source?.status === 'draft' && source.review === 'PENDING' &&
    source.licenseCode === 'PENDING-REVIEW' && source.sourceCode === 'LOCAL-EN-EDITORIAL-V1' &&
    source.allowsLearning === false && !source.authorizationEvidenceRef && source.reviewer === null &&
    source.media?.length === 0, 'provenance', '本地候选不能授予版权、媒体或发布权限');
  for (const key of ['origin', 'model', 'prompt_version']) text(source[key], 'provenance.' + key);
  check(source.input?.length && source.riskFlags?.length, 'provenance', '缺少来源或风险标识');
  const state = Object.fromEntries(['ids', 'stems', 'numericIds', 'lessons', 'words', 'passages', 'topics'].map(k => [k, new Set()]));
  check(pack.lessons?.length > 0, 'lessons', '缺少课程');
  for (const unit of pack.lessons) validateUnit(state, unit);
  validateForms(state, pack.placement);
  const goals = new Set();
  for (const track of pack.tracks) {
    unique(goals, track.goal, 'tracks');
    check(track.lessonIds.length > 0 || !!track.reason, track.goal, '空轨道缺少原因');
    check(track.chapters.length === track.levels.length && new Set(track.levels).size === track.levels.length,
      track.goal, '章节数量或级别错误');
    const ordered = [];
    for (const [i, ch] of track.chapters.entries()) {
      check(ch.level === track.levels[i] && ch.id === track.goal + '.' + ch.level &&
        ch.version === pack.version && ch.lessons.length === pack.lessons.filter(l => l.level === ch.level).length,
        ch.id, '章节级别、课程数或版本错误');
      for (const ref of ch.lessons) {
        const unit = pack.lessons.find(l => l.id === ref.id);
        check(unit && unit.level === ch.level && unit.version === ref.version && !ordered.includes(ref.id) &&
          unit.prerequisites.every(id => ordered.includes(id)), ch.id, '章节缺课、先修缺失或引用版本错误');
        ordered.push(ref.id);
      }
    }
    check(track.lessonIds.length === ordered.length && track.lessonIds.every((id, i) => id === ordered[i]),
      track.goal, '课程目标、顺序或引用错误');
  }
  check(['ZERO_BASIS', 'DAILY_ENGLISH', 'CET4', 'CET6'].every(goal => goals.has(goal)), 'tracks', '缺少课程方向');
  return pack;
}

// Minutes are editorial estimates, never learning time or a competing SRS store.
// Column order: review reserve, vocabulary, grammar, reading, productive task.
const budgets = new Map([[5, [1, 1, 1, 2, 0]], [15, [3, 3, 3, 4, 2]], [30, [6, 6, 5, 8, 5]], [45, [9, 8, 8, 12, 8]]]);

export function previewCoverage(pack, { days, minutes, goal = 'DAILY_ENGLISH', startLevel, due = [] }) {
  validateCurriculum(pack);
  check([14, 30, 90].includes(days) && budgets.has(minutes), 'preview', '时长或天数不合法');
  const track = pack.tracks.find(t => t.goal === goal);
  check(track?.lessonIds.length, 'goal', track?.reason ?? '未知目标');
  const start = startLevel === undefined ? 0 : track.chapters.findIndex(ch => ch.level === startLevel);
  check(start >= 0, 'startLevel', '该方向不含此级别');
  const course = track.chapters.slice(start).flatMap(ch => ch.lessons);
  const lessons = new Map(pack.lessons.map(l => [l.id, l]));
  const [review, vocabulary, grammar, reading, production] = budgets.get(minutes);
  const load = [5, 15, 30, 45].indexOf(minutes);
  const allDue = new Set();
  for (const item of due) {
    unique(allDue, text(item.id, 'due.id'), 'due.id');
    check(Number.isSafeInteger(item.day) && item.day > 0 && Number.isSafeInteger(item.minutes) && item.minutes > 0, item.id, '到期项错误');
  }
  let queue = [];
  const schedule = [];
  for (let day = 1; day <= days; day++) {
    const unit = lessons.get(course[day - 1]?.id);
    let remaining = review;
    const scheduled = [];
    queue.push(...due.filter(item => item.day === day));
    queue = queue.filter(item => {
      if (item.minutes > remaining) return true;
      remaining -= item.minutes;
      scheduled.push(item.id);
      return false;
    });
    const row = {
      day, review: { minutes: review - remaining, scheduled, deferred: queue.map(item => item.id) },
      lesson: unit?.id ?? null, version: unit?.version ?? null, level: unit?.level ?? null,
      plannedMinutes: unit ? minutes : review - remaining,
    };
    if (unit) {
      // With no reviews due, allocate spare time to rereading, not fictitious review events.
      row.tasks = {
        vocabulary: { minutes: vocabulary, ids: unit.words.slice(0, [1, 3, 5, 5][load]).map(w => w.id) },
        grammar: { minutes: grammar, ids: unit.grammar.questions.slice(0, [1, 1, 2, 3][load]).map(q => q.id) },
        reading: { minutes: reading + remaining, ids: unit.article.reading.slice(0, [1, 2, 3, 3][load]).map(q => q.id) },
        ...(production ? { production: { minutes: production, instruction: unit.production } } : {}),
      };
    }
    schedule.push(row);
  }
  const missingDays = schedule.filter(row => !row.lesson).map(row => row.day);
  const used = schedule.filter(row => row.lesson).map(row => row.lesson);
  return {
    days, minutes, goal, missingDays, scheduledDays: used.length,
    repeatedFraction: used.length ? 1 - new Set(used).size / used.length : null, schedule,
  };
}

export function curriculumReport(pack) {
  validateCurriculum(pack);
  const questions = pack.lessons.flatMap(unit => [
    ...unit.words.flatMap(word => word.questions), ...unit.grammar.questions, ...unit.article.reading,
  ]);
  const placement = pack.placement.flatMap(paper => paper.questions);
  const coverage = [14, 30, 90].flatMap(days => [...budgets.keys()].map(minutes => {
    const { scheduledDays, missingDays, repeatedFraction } = previewCoverage(pack, { days, minutes });
    return { days, minutes, scheduledDays, missing: missingDays.length, repeatedFraction };
  }));
  return {
    status: 'DRAFT_ONLY', lessons: pack.lessons.length, vocabulary: pack.lessons.reduce((n, l) => n + l.words.length, 0),
    grammar: pack.lessons.length, articles: pack.lessons.length, readingQuestions: pack.lessons.length * 3,
    practiceQuestions: questions.length, missingVariants: questions.filter(q => q.variantIds.length < 2).length,
    placementQuestions: placement.length, listeningUnmeasured: placement.filter(q => q.status === 'UNMEASURED').length,
    blockedGoals: pack.tracks.filter(t => !t.lessonIds.length).map(t => t.goal),
    warnings: ['AUDIO_UNAVAILABLE', 'HUMAN_REVIEW_REQUIRED', 'RIGHTS_PENDING', 'NO_RUNTIME_PROJECTION'],
    coverage,
  };
}
