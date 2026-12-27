// Private candidate trial runner. The Java adapter is the only source of scheduling/interval decisions.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildCurriculum } from './local-curriculum.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const base = path.join(root, '.runtime', 'course-trial');
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const normalize = value => value.normalize('NFKC').replaceAll('’', "'").replace(/\s+/gu, ' ').trim().toLowerCase();

// Windows can briefly deny an atomic replace while a scanner holds either path open.
// Keep the actor lock and the flushed sibling file throughout. Never unlink the live journal.
export function replaceTrialSnapshot(from, to, { rename = renameSync, platform = process.platform,
  pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } = {}) {
  const waits = [15, 30, 60, 120, 240, 480, 640];
  for (let attempt = 0; ; attempt++) {
    try { rename(from, to); return; }
    catch (error) {
      if (platform !== 'win32' || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt >= waits.length) throw error;
      pause(waits[attempt]);
    }
  }
}
export const validDate = date => /^\d{4}-\d{2}-\d{2}$/u.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
export const advance = date => new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10);

export class TrialRules {
  static async start(alias, lock) {
    const sources = ['learning-service', 'assessment-service'].map(name => path.join(root, 'services', name, 'src/main/java'));
    const folder = mkdtempSync(path.join(tmpdir(), 'phrasestar-course-'));
    let adapter;
    try {
      const compiled = spawnSync('javac', ['--release', '25', '-encoding', 'UTF-8', '-sourcepath',
        sources.join(path.delimiter), '-d', folder, path.join(root, 'scripts/content/TrialRules.java')],
      { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
      assert.equal(compiled.status, 0, '需要 JDK 25 并能编译 learning 和 assessment 规则。');
      adapter = new TrialRules(folder, alias, lock);
      assert.equal((await adapter.lines.next()).value, 'READY', '本代号已有活动窗口，或本地规则未能启动。');
      return adapter;
    } catch (error) {
      if (adapter) await adapter.close();
      else rmSync(folder, { recursive: true, force: true });
      throw error;
    }
  }

  constructor(folder, alias, lock) {
    this.folder = folder;
    this.child = spawn('java', ['-cp', folder, 'TrialRules', alias, lock],
      { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
    this.exited = once(this.child, 'close').catch(() => []);
    this.lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
    this.child.stdin.on('error', () => { this.stopped = true; });
  }

  async close() {
    this.child.stdin.end();
    await this.exited;
    rmSync(this.folder, { recursive: true, force: true });
  }

  send(...fields) {
    assert(!this.stopped && fields.every(f => !/[\t\r\n]/u.test(String(f))), '本地规则通道不可用。');
    this.child.stdin.write(fields.join('\t') + '\n');
  }

  event(entry, number, q) {
    this.send('E', number, entry.key, entry.date, q.skill, q.category, entry.kind, entry.correct ? 1 : 0);
  }

  async project(date, minutes, fresh = []) {
    for (const t of fresh) this.send('N', t.qid, t.priority, t.estimate, t.affinity);
    this.send('P', date, minutes);
    const projection = { mistakes: new Map(), srs: new Map(), selected: [] };
    while (true) {
      const { value, done } = await this.lines.next();
      assert(!done, '学习规则拒绝了试学记录，原文件保留。');
      const [type, id, a, b, c] = value.split('\t');
      if (type === '.') break;
      if (type === 'M') projection.mistakes.set(id, { status: a, due: b, wrong: Number(c) });
      else if (type === 'S') projection.srs.set(id, { due: a, interval: Number(b), version: Number(c) });
      else if (type === 'PLAN') Object.assign(projection, {
        used: Number(id), catchUp: a === 'true', deferred: Number(b), algorithm: c,
      });
      else if (type === 'T') projection.selected.push(id);
      else throw new Error('计划输出格式错误。');
    }
    assert(projection.used <= minutes && projection.algorithm, '计划超时或缺少算法版本。');
    return projection;
  }
}

function catalogue(pack) {
  const words = new Map(), questions = new Map();
  const add = (q, lesson, category, word) => questions.set(q.id, { ...q, lesson, category, word });
  for (const lesson of pack.lessons) {
    for (const word of lesson.words) {
      words.set(word.headword, { ...word, lesson });
      word.questions.forEach(q => add(q, lesson, 'VOCABULARY', word));
    }
    lesson.grammar.questions.forEach(q => add(q, lesson, 'GRAMMAR'));
    lesson.article.reading.forEach(q => add(q, lesson, 'READING'));
  }
  return { words, questions, lessons: new Map(pack.lessons.map(l => [l.id, l])) };
}

function optionsCourse(pack, config) {
  const track = pack.tracks.find(t => t.goal === config.goal);
  assert(track?.chapters.length, '课程方向尚未开放。');
  const start = track.chapters.findIndex(ch => ch.level === config.level);
  assert(start >= 0 && [5, 15, 30, 45].includes(config.minutes), '请检查课程起点和每日时长。');
  return track.chapters.slice(start).flatMap(ch => ch.lessons.map(ref => ref.id));
}

export function newTasks(lesson, minutes) {
  const tasks = [];
  const budgetIndex = [5, 15, 30, 45].indexOf(minutes);
  assert(budgetIndex >= 0, '只接受 5、15、30、45 分钟。');
  function add(q, kind, estimate, priority = 'NEW_CORE') {
    tasks.push({ qid: q.id, kind, estimate, priority, affinity: 100 - tasks.length });
  }
  // Keep one light goal even on catch-up days. The remaining choices are made by DailyAllocation.
  add(lesson.grammar.questions[0], 'CHOICE', 1, 'GOAL_CRITICAL');
  add(lesson.words[0].questions[0], 'CHOICE', 1);
  add(lesson.article.reading[0], 'CHOICE', [1, 1, 2, 3][budgetIndex]);
  if (minutes > 5) {
    add(lesson.grammar.questions[1], 'FILL', [0, 1, 2, 3][budgetIndex]);
    add(lesson.grammar.questions[2], 'ORDER', [0, 2, 3, 4][budgetIndex]);
    for (const w of lesson.words.slice(1, minutes === 15 ? 3 : 5)) {
      add(w.questions[0], 'CHOICE', minutes >= 30 ? 2 : 1);
    }
    for (const q of lesson.article.reading.slice(1, minutes === 15 ? 2 : 3)) {
      add(q, 'CHOICE', [0, 2, 3, 5][budgetIndex]);
    }
  }
  return tasks;
}

export function sentencePieces(q) {
  const model = q.model.replace(/（[^）]*）/gu, '').trim();
  const tokens = model.split(/\s+/u);
  const scrambled = tokens.map((token, i) => ({ token, order: hash([q.id, i]) }))
    .sort((a, b) => a.order.localeCompare(b.order)).map(piece => piece.token);
  if (scrambled.join(' ') === model) scrambled.unshift(scrambled.pop());
  return { model, tokens, scrambled };
}

export function grade(q, kind, input) {
  const answer = normalize(input);
  const correct = q.options.find(o => o.optionId === q.answerRule.correctOption);
  if (kind === 'FILL') {
    return { valid: answer.length > 0 && answer.length <= 160,
      correct: q.fillIn.accepted.some(value => normalize(value) === answer), model: q.model };
  }
  if (kind === 'ORDER') {
    const { model, scrambled } = sentencePieces(q);
    const parts = answer.split(' ');
    const ids = parts.map(n => Number(n) - 1);
    const valid = ids.length === scrambled.length && new Set(ids).size === ids.length &&
      parts.every(n => /^[1-9]\d*$/u.test(n) && Number(n) <= scrambled.length);
    return { valid, correct: valid && ids.map(i => scrambled[i]).join(' ') === model, model };
  }
  return { valid: q.options.some(o => o.optionId === answer), correct: answer === correct.optionId,
    model: correct.optionId + ' · ' + correct.label };
}

export async function withTrial(alias, options, action) {
  assert(/^trial-[0-9]{3,6}$/u.test(alias), '每次都要指定合成代号，如 --alias trial-101。');
  const pack = buildCurriculum();
  const profile = alias + (options.rehearse ? '-simulation' : '-manual');
  for (const location of [path.dirname(base), base]) {
    mkdirSync(location, { mode: 0o700, recursive: true });
    assert(lstatSync(location).isDirectory(), '试学路径必须为普通目录。');
  }
  const file = path.join(base, profile + '.json');
  const engine = await TrialRules.start(alias, path.join(base, profile + '.lock'));
  try {
    let state;
    if (existsSync(file)) {
      assert(lstatSync(file).isFile(), '试学记录必须为普通文件。');
      state = JSON.parse(readFileSync(file, 'utf8'));
      assert.equal(state.alias, alias, '代号与记录不符。');
      assert.equal(state.content, hash(pack), '候选内容已变更，请使用新代号以保留旧版记录。');
      for (const key of ['goal', 'minutes', 'level']) {
        assert(options[key] === undefined || options[key] === state[key], '旧代号的课程与时长已固定，请换一个合成代号。');
      }
    } else {
      state = { alias, content: hash(pack), goal: options.goal ?? 'DAILY_ENGLISH', level: options.level ?? 'A1',
        minutes: options.minutes ?? 15, reminders: true, saved: [], days: [], attempts: [] };
    }
    const trial = new Trial(state, catalogue(pack), optionsCourse(pack, state), engine, file);
    await trial.restore();
    return await action(trial);
  } finally { await engine.close(); }
}

class Trial {
  constructor(state, index, route, engine, file) {
    Object.assign(this, { state, index, route, engine, file });
  }
  get day() { return this.state.days.at(-1); }
  get task() { return this.day.tasks[this.day.done]; }

  persist() {
    const next = this.file + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(next, JSON.stringify(this.state) + '\n', { mode: 0o600, flag: 'wx', flush: true });
      replaceTrialSnapshot(next, this.file);
    } finally { rmSync(next, { force: true }); }
  }

  async restore() {
    let lastDay;
    for (const [offset, day] of this.state.days.entries()) {
      assert(validDate(day.date) && (!lastDay || day.date > lastDay.date && lastDay.done === lastDay.tasks.length) &&
        day.lesson === this.route[offset] && Number.isSafeInteger(day.done) && day.done >= 0 && day.done <= day.tasks.length &&
        day.tasks.every(task => this.index.questions.has(task.qid)) &&
        day.tasks.reduce((n, task) => n + task.estimate, 0) === day.used && day.used <= this.state.minutes,
      '试学计划已损坏或当前课程版本不兼容。');
      lastDay = day;
    }
    const seen = new Set();
    const assigned = new Map();
    for (const [i, entry] of this.state.attempts.entries()) {
      const q = this.index.questions.get(entry.qid);
      const day = this.state.days.find(row => row.date === entry.date);
      const cursor = assigned.get(entry.date) ?? 0;
      assert(q && day && !seen.has(entry.key) && typeof entry.correct === 'boolean' &&
        (entry.extra ? entry.kind === 'VERIFY' && entry.key === entry.date + ':extra:' + i :
          entry.key === entry.date + ':task:' + cursor && day.tasks[cursor]?.qid === entry.qid && day.tasks[cursor]?.kind === entry.kind),
        '作答记录有误，请保留原文件后另选代号。');
      if (!entry.extra) assigned.set(entry.date, cursor + 1);
      seen.add(entry.key);
      this.engine.event(entry, i + 1, q);
    }
    if (this.day) {
      this.projection = await this.engine.project(this.day.date, this.state.minutes);
      assert(this.state.days.every(d => d.done === (assigned.get(d.date) ?? 0)), '进度与作答流水不一致。');
    }
  }

  history(skill) {
    return this.state.attempts.filter(e => this.index.questions.get(e.qid).skill === skill);
  }

  review(skill, kind) {
    const history = this.history(skill);
    const source = this.index.questions.get(history.at(-1).qid);
    const original = history.find(entry => !entry.correct)?.qid;
    const variants = source.variantIds.filter(id => id !== original);
    assert(variants.length > 0, '缺少合适的变式题。');
    const qid = variants[(history.length - 1) % variants.length];
    const mistake = this.projection.mistakes.get(skill);
    return { qid, kind, reason: kind === 'VERIFY' ? mistake.status : 'SRS', estimate: 1 };
  }

  async start(date) {
    assert(validDate(date), '请使用有效的 YYYY-MM-DD 日期。');
    if (this.day?.date === date) return this.day;
    if (this.day) {
      assert(this.day.date < date, '不允许倒退试学时钟。');
      assert(!this.task && !this.state.activeRepair, '上一日任务尚未完成，请先恢复练习。');
    }
    const lesson = this.index.lessons.get(this.route[this.state.days.length]);
    assert(lesson, '此方向的候选课程已用完，未循环复制旧题。');
    const fresh = newTasks(lesson, this.state.minutes);
    this.projection = await this.engine.project(date, this.state.minutes, fresh);
    const tasks = this.projection.selected.map(id => {
      if (id.startsWith('verify:')) return this.review(id.slice(7), 'VERIFY');
      if (id.startsWith('srs:')) return this.review(id.slice(4), 'SRS');
      return fresh.find(t => t.qid === id);
    });
    assert(tasks.length && tasks.every(Boolean), '试学任务缺失。');
    const { used, deferred, catchUp, algorithm } = this.projection;
    this.state.days.push({ date, lesson: lesson.id, tasks, done: 0, used, deferred, catchUp, algorithm });
    this.persist();
    return this.day;
  }

  pendingRepair() {
    for (const [skill, m] of this.projection.mistakes) {
      if (m.status === 'PENDING_RETRY' && m.due <= this.day.date &&
          !this.day.tasks.slice(this.day.done).some(t => t.kind === 'VERIFY' && this.index.questions.get(t.qid).skill === skill)) {
        return this.review(skill, 'VERIFY');
      }
    }
    return null;
  }

  async answer(task, input, extra = false) {
    const q = this.index.questions.get(task.qid);
    const result = grade(q, task.kind, input);
    if (!result.valid) return result;
    const key = this.day.date + (extra ? ':extra:' + this.state.attempts.length : ':task:' + this.day.done);
    assert(extra ? task.qid === this.pendingRepair()?.qid && task.kind === 'VERIFY' : task === this.task,
      '题目已失效，请先查看最新进度。');
    const entry = { key, date: this.day.date, qid: task.qid, kind: task.kind, extra, correct: result.correct,
      ...(task.reason ? { reason: task.reason } : {}) };
    this.engine.event(entry, this.state.attempts.length + 1, q);
    this.projection = await this.engine.project(this.day.date, this.state.minutes);
    this.state.attempts.push(entry);
    if (!extra) this.day.done++;
    else delete this.state.activeRepair;
    this.persist();
    return { ...result, key };
  }

  bookmark(term, add) {
    const word = this.index.words.get(normalize(term));
    if (!word) return false;
    const saved = new Set(this.state.saved);
    if (add) saved.add(word.headword);
    else saved.delete(word.headword);
    this.state.saved = [...saved];
    this.persist();
    return true;
  }
}
