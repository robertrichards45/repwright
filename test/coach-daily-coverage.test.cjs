const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../public/premium.js'),'utf8');
const start = source.indexOf('function todayWorkout(');
const fn = source.slice(start,source.indexOf('\n    }',start)+6);
const window = {RWIntent:{GROUPS:{back:['back'],arms:['arms']},GROUP_LABEL:{arms:'Arms'}}};
let offlineVariation=0;
const state=()=>({}), builderDefaults=()=>({}), withActivityPreferences=x=>x;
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
