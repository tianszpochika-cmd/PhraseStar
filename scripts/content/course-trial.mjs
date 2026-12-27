// Explicit operator entry for reviewing unpublished classroom material. No browser or service route.
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { speak } from './trial-pronunciation.mjs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { advance, grade, sentencePieces, validDate, withTrial } from './course-trial-session.mjs';

const statusLabel = {
  PENDING_RETRY: '需要补练', DELAY_VERIFY_D1: 'D+1 复测', DELAY_VERIFY_D7: 'D+7 复测',
  MASTERED: '延迟验证通过', SRS: '到期单词',
};
const notes = JSON.parse(readFileSync(new URL('./local-word-notes.json', import.meta.url), 'utf8'));
const help = [
  '/plan 今日计划    /read 看当前短文    /block 2 看第二段及译文    /lesson 词汇和语法',
  '/word office 查词    /speak office 本机合成示范音    /save office 收藏    /remove office 移除    /saved 生词本',
  '/errors [vocabulary|grammar|reading] 错题    /repair 做一道变式    /back 返回今日',
  '/alerts on|off 到期提示    /retry 读回最近回执    /next 模拟下一日    /quit 暂停并退出',
].join('\n');

function describeWord(session, term) {
  const w = session.index.words.get(term);
  if (!w) return '候选词库里没有这个词。请使用英文原形。';
  const b = w.lesson.article.blocks.find(row => row.blockId === w.blockId);
  return [`${w.headword} · ${w.pos} · ${w.meaningCn}`, `${w.phrase}  ${w.translation}`, b.text, b.translation,
    ...(notes[w.headword] ?? ['此词暂无词形和用法辨析。']),
    '没有已授权录音，/speak 只用本机英文合成音。'].join('\n');
}

function article(lesson, selection) {
  const blocks = lesson.article.blocks;
  if (selection !== undefined) {
    const b = blocks.find(row => row.blockId === 'block-' + selection);
    return b ? b.text + '\n' + b.translation : '当前文章没有该段落。';
  }
  return [lesson.title, ...blocks.map((b, i) => `[${i + 1}] ${b.text}`)].join('\n');
}

function prompt(session, task) {
  const q = session.index.questions.get(task.qid);
  const head = [q.lesson.title];
  if (task.reason) head.push(statusLabel[task.reason]);
  if (q.category === 'READING') head.push(article(q.lesson));
  if (q.category === 'GRAMMAR') head.push(q.lesson.grammar.topic);
  if (task.kind === 'ORDER') {
    head.push('重组句子。用空格分隔编号，保留原句中的标点。');
    head.push(sentencePieces(q).scrambled.map((token, i) => `${i + 1}. ${token}`).join('    '));
  } else if (task.kind === 'FILL') head.push('填空，直接输入缺少的词或短语。', q.fillIn.stem);
  else head.push(q.stem, q.options.map(o => o.optionId + '. ' + o.label).join('    '));
  return head.join('\n');
}

function feedback(session, entry) {
  const q = session.index.questions.get(entry.qid);
  const explanation = grade(q, entry.kind, '').model;
  const lines = [`${entry.correct ? '回答正确' : '需要再练'} · ${explanation}`, q.explanation];
  if (q.word) lines.push(q.word.phrase + '  ' + q.word.translation);
  if (q.evidenceBlockId) lines.push(`答案依据 · ${q.evidenceBlockId}`, article(q.lesson, q.evidenceBlockId.slice(6)));
  if (!entry.correct) lines.push('已记入错题。用 /repair 换题补练。');
  const m = session.projection.mistakes.get(q.skill);
  if (m && m.status !== 'PENDING_RETRY') lines.push(statusLabel[m.status] + ' · ' + m.due);
  const srs = session.projection.srs.get(q.skill);
  if (srs) lines.push('词汇下次到期 ' + srs.due);
  lines.push('回执 ' + entry.key);
  return lines.join('\n');
}

function errors(session, category) {
  const rows = [];
  for (const [id, info] of session.projection.mistakes) {
    const source = session.history(id).findLast(event => !event.correct);
    const q = session.index.questions.get(source.qid);
    if (category && category.toUpperCase() !== q.category) continue;
    rows.push(`${q.lesson.title} · ${q.category} · ${q.stem}\n${info.wrong} 次失误  ${statusLabel[info.status]}  ${info.due}  可用变式 ${q.variantIds.length}`);
  }
  return rows.join('\n') || '此筛选下没有错题。';
}

function plan(session) {
  const day = session.day;
  const unit = session.index.lessons.get(day.lesson);
  const due = day.tasks.filter(t => t.reason).length;
  const lines = [`${day.date} · ${unit.level} · ${unit.title}    ${day.done}/${day.tasks.length}`, unit.goal,
    `预计 ${day.used}/${session.state.minutes} 分钟，复习 ${due} 项，顺延 ${day.deferred} 项。${day.catchUp ? '已启用积压保护。' : ''}`];
  if (session.state.reminders) {
    const upcoming = [...session.projection.mistakes.values()].filter(m => m.status.startsWith('DELAY_VERIFY'));
    for (const code of ['DELAY_VERIFY_D1', 'DELAY_VERIFY_D7']) {
      const dates = upcoming.filter(m => m.status === code).map(m => m.due).sort();
      if (dates.length) lines.push(`${statusLabel[code]} · ${dates.length} 项，最近 ${dates[0]}${dates[0] <= day.date ? '，已到期' : ''}`);
    }
  }
  return lines.join('\n');
}

export async function interactive(session, date, simulated, input = process.stdin, print = console.log) {
  const reader = createInterface({ input, crlfDelay: Infinity });
  const lines = reader[Symbol.asyncIterator]();
  try {
    if (session.day && (session.task || session.state.activeRepair) && date > session.day.date) {
      print('上次尚未完成，先恢复原日计划。');
      date = session.day.date;
    }
    await session.start(date);
    print('语学星 · 未发布候选试学。只保存本机合成练习，不写入正式成绩。');
    print(simulated ? '模拟学习日，可用 /next 推进日期。' : '使用北京日期；下次启动可继续未完成的练习。');
    print(help);
    print(plan(session));
    let repair = session.state.activeRepair ? session.pendingRepair() : null;
    while (true) {
      const task = repair ?? session.task;
      const lesson = task ? session.index.questions.get(task.qid).lesson : session.index.lessons.get(session.day.lesson);
      if (task) print('\n' + prompt(session, task));
      else print('今日计划已完成。' + lesson.production + '\n可以查词、查错题或退出。');
      const { value, done } = await lines.next();
      if (done) return;
      const typed = value.trim();
      if (typed.startsWith('/')) {
        const [cmd, ...rest] = typed.toLowerCase().split(/\s+/u);
        const text = rest.join(' ');
        switch (cmd) {
          case '/quit': return;
          case '/help': print(help); break;
          case '/plan': print(plan(session)); break;
          case '/lesson':
            print([lesson.goal, ...lesson.words.map(w => w.headword + ' · ' + w.meaningCn + ' · ' + w.phrase),
              lesson.grammar.topic, lesson.grammar.rule, lesson.grammar.error].join('\n'));
            break;
          case '/read': print(article(lesson)); break;
          case '/block': print(article(lesson, text)); break;
          case '/word': print(describeWord(session, text)); break;
          case '/speak':
            if (!session.index.words.has(text)) print('请先查找候选词库中的英文原形。');
            else print(speak(text) === 'SPOKEN' ? '本机英文合成示范音已播放。' : '此设备的英文合成音不可用，可继续文字练习。');
            break;
          case '/save': case '/remove':
            print(session.bookmark(text, cmd === '/save') ? '已更新生词本。' : '请使用词库中的英文原形。');
            break;
          case '/saved': print(session.state.saved.join(' · ') || '生词本为空。'); break;
          case '/errors': print(errors(session, text)); break;
          case '/repair':
            repair = session.pendingRepair();
            if (!repair) print('没有可加练的新错题。已纳入计划的复测请在今日任务中完成。');
            else { session.state.activeRepair = true; session.persist(); }
            break;
          case '/back': repair = null; delete session.state.activeRepair; session.persist(); break;
          case '/alerts':
            if (!['on', 'off'].includes(text)) { print('请使用 /alerts on 或 /alerts off。'); break; }
            session.state.reminders = text === 'on';
            session.persist();
            print(session.state.reminders ? '已开启到期提示。' : '已关闭到期提示，计划照常复习。');
            break;
          case '/retry':
            print(session.state.attempts.length ? feedback(session, session.state.attempts.at(-1)) : '暂无可读回的作答。');
            break;
          case '/next':
            if (!simulated || task) { print('仅模拟模式完成当天任务后可推进。'); break; }
            if (session.state.days.length >= session.route.length) { print('此方向候选课程已用完。'); break; }
            await session.start(advance(session.day.date));
            print(plan(session));
            break;
          default: print(help);
        }
      } else if (task) {
        const result = await session.answer(task, typed, !!repair);
        if (!result.valid) print('输入格式不符。请按题目说明作答，本次没有计分。');
        else {
          print(feedback(session, session.state.attempts.at(-1)));
          repair = null;
        }
      } else print(help);
    }
  } finally { reader.close(); }
}

// Controlled rehearsal feeds synthetic responses through exactly the same grading, owner calls and journal.
function sampleAnswer(q, kind, miss) {
  if (kind === 'ORDER') {
    const { tokens, scrambled } = sentencePieces(q);
    const remaining = [...scrambled];
    return tokens.map(t => {
      const position = remaining.indexOf(t);
      remaining[position] = null;
      return position + 1;
    }).join(' ');
  }
  if (kind === 'FILL') return q.fillIn.accepted[0];
  return miss ? q.options.find(o => o.optionId !== q.answerRule.correctOption).optionId : q.answerRule.correctOption;
}

export async function rehearse(session, first, days) {
  assert(Number.isInteger(days) && days >= 1 && days <= session.route.length, '模拟天数超出当前课程供给。');
  const before = session.state.attempts.length;
  assert(session.state.days.length <= days, '不允许倒退试学时钟。');
  let date = first;
  for (let i = 0; i < days; i++, date = advance(date)) {
    const previous = session.state.days[i];
    if (previous) {
      assert.equal(previous.date, date, '模拟起点与已保存的试学记录不同。');
      if (i < session.state.days.length - 1) continue;
    }
    await session.start(date);
    while (session.task || session.pendingRepair()) {
      const repair = session.pendingRepair();
      const task = repair ?? session.task;
      const q = session.index.questions.get(task.qid);
      // Exercise all three mistake types, including a failed delay check and reset to day zero.
      const miss = (task.kind === 'CHOICE' && ((i === 0 && q.category === 'GRAMMAR')
        || (i === 1 && q.category === 'VOCABULARY' && q.id.endsWith('.1.sense'))
        || (i === 2 && q.category === 'READING' && q.id.endsWith('.1'))))
        || (task.reason === 'DELAY_VERIFY_D1' && i === 3 && q.category === 'READING');
      const result = await session.answer(task, sampleAnswer(q, task.kind, miss), !!repair);
      assert(result.valid && result.correct !== miss, '受控作答结果异常。');
    }
  }
  const { attempts, minutes, level } = session.state;
  const count = predicate => attempts.filter(predicate).length;
  return {
    mode: 'CANDIDATE_SIMULATION', days, minutes, level, addedAttempts: attempts.length - before,
    uniqueLessons: new Set(session.state.days.map(d => d.lesson)).size,
    completedDays: session.state.days.filter(d => d.done === d.tasks.length && d.done > 0).length,
    attempts: attempts.length, wrong: count(e => !e.correct), extraVariants: count(e => e.extra),
    d1: count(e => e.reason === 'DELAY_VERIFY_D1'), d7: count(e => e.reason === 'DELAY_VERIFY_D7'),
    delayedPassed: [...session.projection.mistakes.values()].filter(m => m.status === 'MASTERED').length,
    srs: count(e => e.kind === 'SRS'), fill: count(e => e.kind === 'FILL'), order: count(e => e.kind === 'ORDER'),
    maxPlannedMinutes: Math.max(...session.state.days.map(d => d.used)),
    maxDeferred: Math.max(...session.state.days.map(d => d.deferred)),
    algorithm: session.day.algorithm,
  };
}

async function main() {
  const { values } = parseArgs({ options: Object.fromEntries(
    ['alias', 'level', 'minutes', 'goal', 'date', 'rehearse'].map(k => [k, { type: 'string' }])) });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format();
  const date = values.date ?? today;
  assert(validDate(date), '日期请用 YYYY-MM-DD 表示。');
  const config = { ...values, minutes: values.minutes === undefined ? undefined : Number(values.minutes) };
  if (values.rehearse !== undefined) assert(values.date && /^[1-9]\d?$/u.test(values.rehearse), '自动演练请显式给出 --date 和 --rehearse 天数。');
  await withTrial(values.alias, config, async session => {
    if (config.rehearse) console.log(JSON.stringify(await rehearse(session, date, Number(config.rehearse))));
    else await interactive(session, date, !!values.date);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
