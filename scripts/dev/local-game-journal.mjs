// Exercise server decisions through the gateway. No client-assigned points or owner claims.
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { localClient } from './local-learner.mjs';
import { checkDocker,containers,run } from './windows/local.mjs';
import { gameDeck } from '../content/local-game-deck.mjs';

checkDocker();
const db = containers(['mysql']).mysql;
assert.ok(db?.healthy);
const path='/games/local/rounds';
const player=localClient(), stranger=localClient();
const cards=gameDeck().trim().split('\n').map(row=>row.split('\t'));
const name='games-'+randomUUID().slice(0,8);
const post=(actor,input,key=randomUUID(),statuses=[200])=>actor.call('POST',path,input,statuses,key);
let phase='login';
function answer(round) {
  assert.equal(round.state,'RUNNING');
  assert.ok(!/answerRule|correction|expected|deckVersion|seed/.test(JSON.stringify(round)));
  const {labels,words,instruction}=round.challenge;
  const meaning=w=>cards.find(c=>c[1]===w)?.[2];
  switch(round.gameCode) {
    case 'SENTENCE_TRAIN': {
      const copy=labels.map((_,i)=>i);
      function locate(order, remaining) {
        if (!remaining.length) {
          const sentence=order.map(i=>labels[i]).join(' ');
          return cards.some(c=>c[3]===sentence) ? order.map(i=>i+1).join(','):null;
        }
        for (const i of remaining) {
          const found=locate([...order,i],remaining.filter(v=>v!==i));
          if(found) return found;
        }
      }
      return locate([],copy);
    }
    case 'WORD_MATCH': return words.map(w=>labels.indexOf(meaning(w))+1).join(',');
    case 'WORD_PUZZLE': return cards.find(c=>c[2]===instruction && [...c[1]].sort().join('')===[...labels].sort().join(''))?.[1];
    case 'WORD_DEFENSE': return String(1+labels.findIndex(w=>meaning(w)===instruction));
  }
}

try {
  for(const [client,alias] of [[player,name],[stranger,'games-observer']]) {
    await client.start(alias);
    await client.qualify();
  }
  const subject=(await player.call('GET','/iam/principal/me')).principalId;
  const digest=createHash('sha256').update(subject).digest('hex');
  assert.equal((await player.call('GET',path)).state,'EMPTY');
  const modes=['SENTENCE_TRAIN','WORD_MATCH','WORD_DEFENSE','WORD_PUZZLE','WORD_MATCH'];
  const earned=[];
  for(const [i,gameCode] of modes.entries()) {
    phase=gameCode+' start';
    const input={action:'START',gameCode},key=randomUUID();
    let round=await post(player,input,key);
    if (!i) {
      assert.deepEqual(await post(player,input,key),round);
      await post(player,{action:'START',gameCode:'WORD_MATCH'},key,[409]);
      const pause={action:'PAUSE',sessionId:round.sessionId,expectedSeq:round.seq};
      await post(stranger,pause,randomUUID(),[404]);
      await post(player,{...pause,xp:300},randomUUID(),[400]);
      const paused=await post(player,pause);
      assert.equal(paused.state,'PAUSED');
      await post(player,pause,randomUUID(),[409]);
      round=await post(player,{...pause,action:'RESUME',expectedSeq:paused.seq});
    }
    for(let n=1;n<=3;n++) {
      phase=gameCode+' answer '+n;
      const responseToken=answer(round);
      assert.ok(responseToken);
      const feedback=await post(player,{action:'ANSWER',sessionId:round.sessionId,expectedSeq:round.seq,responseToken});
      assert.equal(feedback.feedback.correct,true);
      const advance={action:'NEXT',sessionId:round.sessionId,expectedSeq:feedback.seq};
      const advanceKey=randomUUID();
      if (n===3) {
        phase=gameCode+' concurrent settlement';
        const pair=await Promise.all([post(player,advance,advanceKey),post(player,advance,advanceKey)]);
        assert.deepEqual(pair[0],pair[1]);
        round=pair[0];
      } else round=await post(player,advance,advanceKey);
    }
    assert.equal(round.state,'FINISHED');
    assert.equal(round.correct,3);
    assert.equal(round.passed,true);
    earned.push(round.xp);
    assert.deepEqual(await player.call('GET',path),round);
  }
  phase='ledger';
  assert.deepEqual(earned,[30,30,30,30,0]);
  const facts=run('docker',['exec','-i',db.id,'sh','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B gamification_service'], {
    input:"SELECT COUNT(*),SUM(state_json->>'$.xp') FROM gamification_feature_state WHERE SHA2(subject_id,256)='"+
      digest+"' AND feature_key LIKE 'local-game-award:%';"
  });
  assert.equal(facts,'4\t120');
  console.log(JSON.stringify({result:'PASS',modes:4,attempts:15,awards:4,totalXp:120,replayed:5,duplicateAward:0}));
} catch(error) {
  console.error(JSON.stringify({result:'FAIL',phase,status:player.calls.at(-1)?.status,code:player.calls.at(-1)?.code,
    name:error.name,line:error.stack?.split('\n').find(l=>l.includes('local-game-journal.mjs:'))}));
  process.exitCode=1;
} finally {
  await Promise.all([player.finish(),stranger.finish()]);
}
