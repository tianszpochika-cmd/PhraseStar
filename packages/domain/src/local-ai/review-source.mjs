// Only these aggregates can leave the learner's own assessment projection.
const skills = ['grammar', 'reading', 'vocabulary'];
const papers = ['CET4', 'CET6', 'checkpoint'];
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
const requireField = condition => { if (!condition) throw new Error('Invalid local skills summary'); };

export function reviewSource(response) {
  const data = response?.data, report = data?.progress;
  requireField(nonnegative(data?.revision) && typeof data.unlocked === 'boolean' && Array.isArray(data.history)
    && data.history.length === 0 && nonnegative(report?.serverNow) && nonnegative(report.exams)
    && Array.isArray(report.skills) && report.skills.length <= 9
    && Array.isArray(report.mistakes) && report.mistakes.length <= 12);
  const groups = new Set(), questions = new Set(), bySkill = new Map();
  let total = 0;
  for (const entry of report.skills) {
    requireField(papers.includes(entry?.paper) && skills.includes(entry.skill)
      && [entry.total, entry.correct, entry.unanswered, entry.unclassified].every(nonnegative)
      && entry.total > 0 && entry.correct + entry.unanswered + entry.unclassified <= entry.total);
    total += entry.total;
    groups.add(entry.paper + '/' + entry.skill);
  }
  requireField(total === report.exams * 4 && groups.size === report.skills.length);
  for (const mistake of report.mistakes) {
    requireField(papers.includes(mistake?.paper) && skills.includes(mistake.skill)
      && nonnegative(mistake.question) && mistake.question < 4
      && nonnegative(mistake.wrongCount) && mistake.wrongCount > 0
      && groups.has(mistake.paper + '/' + mistake.skill)
      && ['MASTERED', 'PENDING_RETRY', 'DELAY_VERIFY_D1', 'DELAY_VERIFY_D7'].includes(mistake.state)
      && typeof mistake.due === 'boolean');
    const question = mistake.paper + '/' + mistake.question;
    requireField(!questions.has(question));
    questions.add(question);
    if (mistake.state === 'MASTERED') {
      requireField(!mistake.due && mistake.nextAt === undefined);
      continue;
    }
    requireField(nonnegative(mistake.nextAt) && mistake.due === (mistake.nextAt <= report.serverNow));
    const current = bySkill.get(mistake.skill) ?? {
      point: mistake.skill, misses: 0, pending: 0, due_count: 0, due: false,
    };
    current.pending++;
    current.misses += mistake.wrongCount;
    current.due_count += Number(mistake.due);
    current.due = current.due_count > 0;
    requireField(current.misses <= 100 && data.revision > 0);
    bySkill.set(current.point, current);
  }
  return { revision: data.revision, snapshot: skills.filter(key => bySkill.has(key)).map(key => bySkill.get(key)) };
}

export function confirmReview(source, minutes) {
  requireField(source.snapshot.length > 0 && [5, 15, 30, 45].includes(minutes));
  return { task: 'review', minutes, snapshot: source.snapshot,
    confirmation: { source: 'local-skills-v1', confirmed: true, revision: source.revision } };
}
