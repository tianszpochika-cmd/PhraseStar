// L26-04 • offline editorial compiler. A pool is four separate B9 drafts, not an activation.
// Answer-bearing items stay in the caller's process. The CLI emits aggregate counts and hashes only.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { syntheticEdition } from '../dev/local-placement-editions.mjs';
import { buildAdvanced } from './advanced-curriculum.mjs';
import { compilePilot, pilotSource } from './lexical-pilot.mjs';
import { workbooks } from './practice-workbooks.mjs';

const levels = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const quotas = { VOCABULARY: 3, BASIC_GRAMMAR: 3, READING: 2, LISTENING: 2 };
const dimensions = Object.keys(quotas);
const count = 4;
const scriptPrefix = '【文字脚本演练，不测听辨】';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const norm = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Placement questions are independent of the accompanying lesson. Keys are immutable source
// codes with the final 1-based question number omitted; item order below follows that number.
const paperSkills = {
  b2: [
    '交通时刻与班次间隔', '服务收费减免', '预防措施与备用安排', '非人先行词的所属关系', '过去反事实的情态完成式',
    '将来完成时的参照点', '预约条件与持票资格', '流程延期与资格有效性', '文字脚本中的领取凭证', '文字脚本中的会议变动项',
  ],
  c1: [
    '抵消的程度范围', '有说服力与下定论的区别', '等待复核与推迟决策', '否定前置与助动词', '正式提案中的虚拟被动',
    '倒装条件句与过去结果', '交通变化中的混杂因素', '公开说明与私人告知的界限', '文字脚本中的分流效应', '文字脚本中的附加条件',
  ],
  c2: [
    '保留性措辞与让步范围', '命名与实质的偏离', '道歉的诚意与语气', '转述中的完成被动不定式', '让步从句的前置形容词',
    '紧接事件的连接词', '借表面赞赏表达批评', '线索与决定性证据', '文字脚本中的有限认同', '文字脚本中的数字可信度',
  ],
  'pilot.a1': ['基本需求与饮品', '不可数名词的否定数量', '物品所在房间', '文字脚本中的物品归属'],
  'pilot.a2': ['归还的短语释义', '即将发生的时间从句', '营业与供餐时段', '文字脚本中的用餐改时'],
  'pilot.b1': ['可选方案与选择权', '疑问词接不定式', '课程改期动机', '文字脚本中的维修成本比较'],
  'pilot.b2': ['精确性与计量词义', '过去视角的将来动作', '检查延期与结果未定', '文字脚本中的确认方式'],
  'frequent-02.a1': [
    '衣物与穿戴部位', '取物动作与容器', '并列人称主语和系动词', '名词前的物主限定', '颜色与剩余物品', '文字脚本中的饮品偏好',
  ],
  'frequent-02.a2': [
    '库存耗尽的短语义', '借入物品的动词义', '过去义务与动词原形', '可数物品的数量疑问', '闭馆后的归还安排', '文字脚本中的楼层与路线',
  ],
  'frequent-02.b1': [
    '相互代班的动作', '附加费用与服务范围', '过去叙事中的插入事件', '嵌入问句的语序', '自备设备与剩余需求', '文字脚本中的通行限制',
  ],
  'frequent-02.b2': [
    '暂定安排的语气', '缓解拥堵的动宾搭配', '介词前置的关系从句', '未来参照点前的持续活动', '排队地点对指标的影响', '文字脚本中的检索方式变更',
  ],
  'frequent-02.c1': [
    '让步与维持立场', '支持力度与证据局限', '过去假设与可能结果', '事件先后的固定搭配', '开放与可用性的反讽', '文字脚本中的预算保留意见',
  ],
  'upper-03.c1': [
    '正式撤回陈述', '转折词与证据评价', '委托编制与报告结论', '条件倒装中的过去分词', '低频副词前置倒装',
    '方案回指与关系代词', '购票数量与独立观众', '索引异名的检索用途', '共同前提对选择的限制', '文字脚本中的运输条件',
  ],
  'upper-03.c2': [
    '坦率与审慎的对象', '争议性与内部一致性', '警醒与益处的褒贬色彩', '程度表语前置倒装', '过去未实现的偏好',
    '让步连接词的语序', '编排对叙述节奏的影响', '视觉简约与成本反差', '证据对不同结论的支持度', '文字脚本中的沉默解释修正',
  ],
};

// One entry per workbook unit, keyed by CEFR and unit number rather than file position.
const workbookSkills = {
  A1: [
    '信函地址的用途', '并列主语与系动词', '入口告示的方向指令', '用餐结账词义', '球场内外的位置', '单数名词前的元音冠词',
    '速度反义词', '询问职业地点的助动词', '餐饮告示中的赠品', '乐器用品的容纳功能', '留言中的借用关系', '日常营业的第三人称词尾',
    '询问人物身份', '感谢卡的收发人与物品', '行李重量的计量', '否定句末的附和', '房间钥匙的用途', '按颜色筛选搬运物品',
  ],
  A2: [
    '静止动作指令', '免费使用时段', '介词后的人称宾格', '描述人的感受', '尝味动作', '分步口头要求的顺序', '不同位置的票价',
    '时长修饰语的单数单位', '共同工作的关系词', '感叹句中的冠词选择', '座位之间的空间', '清洁时段的区域开放', '过去时间对应的不规则动词',
    '由结束时刻回推起点', '航班时间字段', '主语疑问和过去时', '储物空间与尺寸限制', '服装图案词义', '订单自取时间', '配送费用的包含关系',
    '学科兴趣的介词搭配', '租用与所有权', '归还标签中的例外', '未来具备的能力', '礼貌请求中的动名词', '接站留言中的排除地点',
    '住宿与餐次包含', '否定附和与共同状态',
  ],
  B1: [
    '适应过程中的介词和动名词', '服装里层词义', '由次日安排回推采摘日', '否定信息与事件边界', '使役宾补的动词原形',
    '提前预订的动作', '无偿给予词义', '现在完成时的被动与数', '程度修饰语的对照', '可选事项与强调要求',
    '使役结构中的被动对象', '观察发现的动词义', '预留用途的短语动词', '时间投入后的动作形式', '外观与用途的区别',
    '关系限定中的所属', '线上购买与现场领取', '洗衣服务中的计量词', '即将发生的动作', '演出前的准备活动',
    '促销价格与适用时段', '提醒对象与待办动作', '天气条件的适用范围', '钟表快慢与真实时刻', '过去与当前的交通选择',
    '不限定身份的主语从句', '发票中的费用类型', '计时租赁的总价', '不定式的省略替代', '售票状态的短语动词',
    '形式宾语与真实活动', '单独参观的区域限制', '图书馆借阅期限', '过去时点前的持续活动', '取货截止条件',
    '维修短语释义', '日常路线和临时站点', '物品所需的被动操作', '捐赠告示中的物品', '原先预期与实际来电目的',
  ],
  B2: [
    '库存漏计与实物核对', '让步介词后的事实从句', '倍数与使用比例推算', '过去习惯的时间线索', '被动句中的接受者',
    '直观印象与计量证据', '过去事件的可能性推断', '课程开办的动词义', '接近倍数的数量比较', '计划与延迟的实际结果',
    '介词后指人的关系代词', '过去被动动作与先后顺序', '降低音量的动词搭配', '包含当日的截止条件', '未覆盖群体的动词义',
    '暴露破绽的习语', '时段容量与必要删减', '建议的提出时机', '展品原件与替换说明', '部分数量与人的关系从句',
    '让步假设与开场时间', '均值与个体差异', '活动中断后的恢复', '用途不定式的逻辑主语', '收件人和送印前的安排',
    '过去形式表达当前紧迫性', '更换与维修的动词区别', '报名人数与新增受众', '后续新阶段的不定式', '请求与服务提供者',
    '否认后的动作形式', '进度提前的时间短语', '转述时的人称与时空参照', '直接观察与间接来源', '持续状态的宾语补足语',
    '建筑辨识度与地标词义', '关闭期间的临时地点', '承诺内容的名词从句', '已知来源和未知内容', '因果短语的方向',
  ],
  C1: [
    '原件禁令的适用范围', '时间界限与主句倒装', '紧接事件的连接结构', '句首递进结构的完成时倒装', '地点倒装与空间关系',
    '库存余额词义', '条件承诺的逻辑范围', '曲线呼应的比喻义', '近似表述与非字面含义', '紧迫建议中的否定',
    '证书限定的推断边界', '强调肯定的过去形式', '原因从句与解释对象', '对人的评价和行动条件', '待证结论与既成事实',
    '录音位置的多义词', '自发反应与褒贬态度', '动作替代的回指范围', '愿望与预期分歧', '数量条件中的零值可能',
    '并列谓语省略与角色匹配', '数量短语的主谓一致', '量度整体作主语', '复数同类对象的替代', '群体与个体的数',
    '程度让步与固定单价', '展示和竞赛的分类倾向', '首次经历的限定范围', '事后必要性与事实判断', '预测与协议义务',
  ],
  C2: [
    '过去条件与现在结果', '否定条件倒装的因果', '局部例外的副词义', '备选方案的触发条件', '目的与意外结果的区分',
    '独立主格的完成被动', '主动完成分词的形式', '字迹可读性的形容词', '转述中的完成进行不定式', '克制表述的言外之意',
    '关系从句评价整件事', '先前预警与全体立场', '无生命先行词的所属', '排除数量与近乎完成', '改口修正的对象范围',
    '递进否定的推理', '包含向导的人数上限', '突出理由的非排他性', '过去原定完成的被动安排', '可能性与顺势建议',
    '让步与保留批评', '累积原因中的平行分词', '限定评价的证据范围', '最低努力的否定', '概括事实的固定虚拟式',
  ],
};

function requireDraft(bundle) {
  assert(bundle.provenance.allowsLearning === false &&
    bundle.provenance.licenseCode === 'PENDING-REVIEW' && bundle.provenance.status === 'draft',
  'Expected a local candidate catalogue, not a release');
}

function material(question, skill) {
  const { id: code, level, dimension, stem, transcript, audioAssetId, options, answerRule, explanation } = question;
  const listening = dimension === 'LISTENING';
  assert(question.scoringVersion === 'p1-choice-v1' && question.maxScore === 10, 'Unexpected placement scoring');
  if (listening) {
    assert(question.status === 'UNMEASURED' && audioAssetId === null && transcript?.trim(),
      'Expected an unmeasured transcript without audio');
  } else {
    assert(question.status === 'DRAFT' && !transcript && !audioAssetId, 'Unexpected candidate media');
  }
  return { code, level, dimension, skill,
    stem: listening ? scriptPrefix + transcript + '\n' + stem : stem,
    options, correctOption: answerRule.correctOption, explanation };
}

function candidates() {
  const original = syntheticEdition();
  assert.equal(original.source, 'LOCAL_SYNTHETIC');
  const items = [...original.items];
  const books = [buildAdvanced(), ...['pilot', 'frequent-02', 'upper-03'].map(name => compilePilot(pilotSource(name)))];
  for (const book of books) {
    requireDraft(book);
    for (const paper of book.placement) {
      assert(paper.feedback === 'AFTER_COMPLETION' && paper.calibration === 'PENDING', 'Unexpected paper policy');
      const labels = paperSkills[paper.code.slice('local.placement.'.length)];
      assert(paper.code.startsWith('local.placement.') && labels?.length === paper.questions.length,
        'A paper requires a complete editorial skill map');
      paper.questions.forEach((question, i) => {
        assert(question.id === paper.code + '.' + (i + 1) && question.level === paper.level, 'Unexpected paper order');
        items.push(material(question, labels[i]));
      });
    }
  }
  const sourceQuestions = items.length;
  const workbook = workbooks();
  requireDraft(workbook);
  for (const { placement: q, level, id } of workbook.units) {
    const number = Number(id.split('.').at(-1));
    assert(q.id === 'local.en.practice.' + level.toLowerCase() + '.' + number + '.placement' &&
      q.level === level && q.calibration === 'PENDING' && q.feedback === 'AFTER_COMPLETION',
    'Unexpected workbook placement metadata');
    items.push(material(q, workbookSkills[level]?.[number - 1]));
  }
  assert(sourceQuestions === 126 && workbook.units.length === 181, 'Incomplete or changed L26-04 source inventory');
  return { items, sourceQuestions, workbookQuestions: workbook.units.length };
}

function text(value, limit) {
  return typeof value === 'string' && value.length <= limit && value.length > 0 && value.trim() === value &&
    !/[\u0000-\u001f\u007f]/u.test(value);
}

function validateItem(item) {
  const { code, level, dimension, skill, stem, options, correctOption, explanation } = item;
  assert(Object.keys(item).length === 8 && /^[A-Za-z0-9._-]{2,64}$/.test(code) &&
    levels.includes(level) && dimensions.includes(dimension), 'Invalid placement identity or category');
  assert(text(skill, 120) && /\p{Script=Han}/u.test(skill), 'Expected a meaningful local skill for ' + code);
  assert(typeof stem === 'string' && stem.length <= 4096, 'Invalid stem length');
  const sections = stem.split('\n');
  if (dimension === 'LISTENING') {
    assert(sections.length === 2 && sections[0].startsWith(scriptPrefix) && sections[0].length > scriptPrefix.length,
      'Listening is restricted to labeled text simulations');
  } else {
    assert(sections.length === 1 && !stem.includes(scriptPrefix), 'Text item cannot carry a transcript');
  }
  assert(sections.every(s => text(s, 4096)), 'Invalid stem or transcript');
  assert(Array.isArray(options) && options.length === 3 && options.every(({ optionId, label }, i) =>
    Object.keys(options[i]).length === 2 && optionId === 'abc'[i] && text(label, 512)),
  'Expected three distinct single-choice options');
  assert(new Set(options.map(o => norm(o.label))).size === 3 && options.some(o => o.optionId === correctOption),
    'Missing answer or duplicate option for ' + code);
  assert(explanation && Object.keys(explanation).length === 2 &&
    text(explanation['zh-CN'], 1000) && /\p{Script=Han}/u.test(explanation['zh-CN']) &&
    text(explanation['en-US'], 1000) && /[a-z]/iu.test(explanation['en-US']),
  'Expected bilingual explanations for ' + code);
}

function counts(items) {
  const tally = (keys, field) => Object.fromEntries(keys.map(k => [k, items.filter(x => x[field] === k).length]));
  const byLevel = tally(levels, 'level');
  const byDimension = tally(dimensions, 'dimension');
  const missingCells = levels.flatMap(level => dimensions
    .filter(dim => !items.some(x => x.level === level && x.dimension === dim))
    .map(dim => level + '/' + dim));
  return { total: items.length, levels: byLevel, dimensions: byDimension,
    textScripts: byDimension.LISTENING, missingCells };
}

// Source-only API for local editorial tooling. Never accepts learner-supplied questions,
// permissions, grades, a partial set of workbooks, or a caller-selected answer key.
export function localPlacementPool() {
  const { items, sourceQuestions, workbookQuestions } = candidates();
  const codes = new Set(), stems = new Set();
  for (const item of items) {
    validateItem(item);
    const id = item.code.toLowerCase(), stem = norm(item.stem);
    assert(!codes.has(id) && !stems.has(stem), 'Duplicate candidate ID or normalized stem');
    codes.add(id);
    stems.add(stem);
  }
  // Keep a single cursor across all strata. Every item is assigned exactly once, and each
  // level/dimension cell and overall dimension differs by at most one item across forms.
  const buckets = Array.from({ length: count }, () => []);
  let cursor = 0;
  for (const dimension of dimensions) for (const level of levels) {
    const cell = items.filter(item => item.level === level && item.dimension === dimension);
    cell.sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
    for (const item of cell) buckets[cursor++ % count].push(item);
  }
  assert(cursor === items.length && items.length === 307, 'Incomplete pool');
  const editions = buckets.map((batch, i) => ({
    title: '【本地合成】定级候选 A1–C2 · ' + (i + 1) + '/' + count + ' · ' + hash(batch).slice(0, 16),
    source: 'LOCAL_SYNTHETIC',
    items: batch,
  }));
  const reports = editions.map(edition => {
    const report = counts(edition.items);
    assert(report.total <= 100 && Object.values(report.levels).every(n => n > 0), 'Missing CEFR level or oversized draft');
    for (const [dimension, minimum] of Object.entries(quotas)) {
      assert(report.dimensions[dimension] >= minimum, 'Insufficient questions for ' + dimension);
    }
    return { title: edition.title, digest: hash(edition), ...report };
  });
  // There are only three C2 scripts. The fourth edition can still draw its two text
  // simulations using PlacementEdition's existing nearest-band behavior.
  const totals = counts(items);
  assert(totals.textScripts === 23 && reports.flatMap(r => r.missingCells).join() === 'C2/LISTENING',
    'Unexpected coverage or change to the unmeasured script inventory');
  return { editions, summary: { digest: hash(editions), ...totals, sourceQuestions, workbookQuestions,
    allowsLearning: false, audioVerified: false, calibration: 'PENDING', editions: reports } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 2, 'This compiler only prints a local summary');
  console.log(JSON.stringify(localPlacementPool().summary));
}

