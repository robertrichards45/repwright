const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../public/premium.js'),'utf8');
const start = source.indexOf('function todayWorkout(');
const fn = source.slice(start,source.indexOf('\n    }',start)+6);
const window = {RWIntent:{GROUPS:{back:['back'],arms:['arms']},GROUP_LABEL:{arms:'Arms'}}};
let offlineVariation=0;
const sessions=[];
const state=()=>({SESS:sessions}), builderDefaults=()=>({}), withActivityPreferences=x=>x;
const buildCandidates=()=>[1], recommendedPhases=()=>({warmup:3,cooldown:2});
const phaseTargetsOf=x=>x,splitCardioDay=x=>x,estMinutes=x=>x.duration;
const offlineDay=(pool,budget,d,i,j,v)=>({
 items:[{exId:v}],missing:v===0?['arms']:[],duration:[30,39,38][v]
});
const makeBuilder=()=>require('node:vm').runInNewContext('('+fn+')',{window,offlineVariation,state,builderDefaults,withActivityPreferences,buildCandidates,recommendedPhases,phaseTargetsOf,splitCardioDay,estMinutes,offlineDay});
const plan=makeBuilder()({groups:['back','arms'],minutes:38});
assert.equal(plan.minutes,38);
assert.equal(plan.items[0].exId,2);
assert.deepEqual(plan.missing,[]);
assert.deepEqual(plan.phaseTargets,{warmup:3,cooldown:2});
offlineVariation=0;
const partial=makeBuilder()({groups:['back','arms'],minutes:37});
assert.deepEqual(partial.missing,['arms']);
assert.match(partial.reason,/arms/);

const now=Date.now();
const recent={start:now-3600000,exercises:[{exId:1,sets:[{done:true}]}]};
sessions.push(recent);
const pick=(feeling,minutes=40)=>makeBuilder()({groups:['back','arms'],minutes,feeling,now}).items[0].exId;
assert.equal(pick('normal'),1);
assert.equal(pick('tired'),2);
recent.exercises[0].sets[0].done=false;
assert.equal(pick('tired'),1);
recent.exercises[0].sets[0].done=true;
recent.start=now-48*3600000;
assert.equal(pick('tired'),1);
recent.start=now-3600000;
recent.exercises[0].exId=2;
assert.equal(pick('tired',38),2); // Full coverage wins over novelty.

sessions.length=0;
const skipped={start:now-7200000,exercises:[{exId:2,skipped:'time',sets:[]}]};
sessions.push(skipped);
assert.equal(pick('normal'),2);
assert.equal(pick('tired'),1);
sessions.push({start:now-1000,exercises:[{exId:2,sets:[{done:true}]}]});
assert.equal(pick('normal'),1);
sessions.length=0;
sessions.push({start:now-1000,exercises:[{exId:1,sets:[{done:true,rpe:9}]}]});
assert.equal(pick('normal'),2);
sessions[0].exercises[0].sets=[{feedback:{effort:'pain'}}];
assert.equal(pick('normal'),2);
assert.equal(makeBuilder()({groups:['arms'],minutes:40,excludeIds:[2]}).items[0].exId,0);
