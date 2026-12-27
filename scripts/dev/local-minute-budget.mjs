// Controlled C4 assertions. Never turn planned estimates into credited seconds.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readJson, root, docker } from './windows/local.mjs';
const rules = Object.values(readJson(join(root,'config/p1r-learning-loop-contract.v1.json')))
  .find(row=>row?.algorithmVersion==='P1_DAILY_PLAN_V1');
const reasons = new Set(rules.reasonCodes);
const policy = rules.algorithmVersion;
const lanes = new Set(rules.budgetLanes.filter(lane=>lane!=='OPTIONAL'));

export function verifyBudget(day) {
  const b = day.dailyBudget;
  assert.ok(b && b.policyVersion===policy && b.quotaMinutes===day.targetMinutes);
  const regular=rules.normalBudgets.find(row=>row.dailyQuotaMinutes===b.quotaMinutes);
  assert.ok(regular);
  assert.equal(b.totalCap,regular.totalCapMinutes);
  assert.ok(Number.isInteger(b.debtMinutes) && b.debtMinutes>=0);
  const catchUp=b.debtMinutes > regular.reviewRepairMinutes*2;
  assert.equal(b.mode,catchUp ? 'CATCH_UP' : 'NORMAL');
  assert.equal(b.reviewCap,catchUp ? Math.ceil(b.quotaMinutes*7/10) : regular.reviewRepairMinutes);
  assert.equal(b.goalCap,catchUp ? Math.ceil(b.quotaMinutes/5) : regular.goalNewMinutes);
  assert.equal(b.rotationCap,catchUp ? Math.max(0,b.totalCap-b.reviewCap-b.goalCap) : regular.skillRotationMinutes);
  assert.equal(b.catchUpDays,catchUp ? Math.min(7, Math.max(2,Math.ceil(b.debtMinutes/b.reviewCap))) : 0);
  assert.equal(typeof b.goalLightItemUnavailable,'boolean');
  assert.ok(Number.isInteger(b.backlogRemainingAfterWindow) && b.backlogRemainingAfterWindow>=0);
  assert.ok(Number.isInteger(b.usedMinutes) && b.usedMinutes>=0 && b.usedMinutes <= b.totalCap);
  assert.equal(b.remainingMinutes, Math.max(0,b.totalCap-b.usedMinutes));
  const active = day.items.filter(item=>item.arrangement==='DUE');
  assert.equal(new Set(active.map(item=>item.candidateId)).size,active.length);
  assert.equal(new Set(active.map(item=>item.itemId)).size,active.length);
  for (const item of active) {
    assert.match(item.candidateId,/^daily_[a-f0-9]{64}$/);
    assert.equal(item.estimateVersion,'LOCAL_PRACTICE_MINUTES_V1');
    assert.ok(lanes.has(item.budgetLane) && reasons.has(item.primaryReasonCode));
    assert.ok(Number.isInteger(item.estimatedMinutes) && item.estimatedMinutes>=1 && item.estimatedMinutes<=45);
  }
  assert.equal(b.plannedMinutes,b.usedMinutes+active.reduce((sum,item)=>sum+item.estimatedMinutes,0));
  assert.ok(b.plannedMinutes <= b.totalCap);
}

export function verifiedAssignment(container,account,date,day) {
  assert.match(account.owner,/^[a-f0-9]{64}$/);
  assert.match(date,/^\d{4}-\d{2}-\d{2}$/);
  assert.match(day.planId,/^plan-[1-9]\d+$/);
  assert.ok(Number.isSafeInteger(day.planVersion));
  const query = sql => docker('exec',container,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root --raw --batch --skip-column-names learning_service -e "$1"', '--',sql);
  const scope = "tenant_id='platform' AND SHA2(principal_id,256)='" + account.owner + "'";
  const result = query('SELECT snapshot_digest,snapshot_json FROM learning_daily_assignment WHERE ' + scope
    + " AND study_day='" + date + "' AND policy_version='P1_DAILY_PLAN_V1' AND plan_id='" + day.planId
    + "' AND plan_version=" + day.planVersion);
  assert.equal(result.split('\n').length,1);
  const [digest,raw] = result.split('\t');
  assert.equal(createHash('sha256').update(raw).digest('hex'),digest);
  const snapshot = JSON.parse(raw);
  const b=day.dailyBudget;
  assert.equal(snapshot.policy,policy);
  assert.deepEqual(snapshot.caps,{quota:b.quotaMinutes,total:b.totalCap,review:b.reviewCap,goal:b.goalCap,
      rotation:b.rotationCap,debt:b.debtMinutes,days:b.catchUpDays});
  const picks=snapshot.selected;
  assert.equal(picks.length,day.completedTodayCount);
  assert.equal(new Set(picks.map(c=>c.id)).size,picks.length);
  const settlements = query('SELECT question_item_id,target_version,content_version_id FROM learning_verified_practice WHERE '
    + scope+" AND practice_kind='TODAY' AND DATE(settled_at+INTERVAL 8 HOUR)='"+date+"'").split('\n')
    .map(line=>line.trim().split('\t'));
  assert.equal(settlements.length,picks.length);
  const byLane={REVIEW_REPAIR:0,GOAL_NEW:0,SKILL_ROTATION:0};
  for (const task of picks) {
    assert.ok(settlements.some(([item,revision,version])=>item===task.id && +revision===task.revision && +version===task.version));
    assert.ok(lanes.has(task.budgetLane) && reasons.has(task.primaryReasonCode));
    assert.equal(task.estimateVersion,'LOCAL_PRACTICE_MINUTES_V1');
    byLane[task.budgetLane]+=task.estimatedMinutes;
  }
  assert.equal(Object.values(byLane).reduce((total,n)=>total+n,0),b.usedMinutes);
  assert.equal(b.usedMinutes,b.plannedMinutes);
  if (b.debtMinutes>0 && !picks.some(c=>c.primaryReasonCode==='RESUME_SESSION')) {
    assert.ok(byLane.REVIEW_REPAIR>0 && byLane.REVIEW_REPAIR<=b.reviewCap);
    assert.ok(byLane.GOAL_NEW>0 || b.goalLightItemUnavailable);
    assert.ok(byLane.GOAL_NEW<=b.goalCap && byLane.SKILL_ROTATION<=b.rotationCap);
  }
  return {mode:b.mode,estimated:b.plannedMinutes,debt:b.debtMinutes,cap:b.totalCap,byLane};
}
