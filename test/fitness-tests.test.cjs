const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const M=require('../public/fitness-tests'),S=require('../fitness-test-scoring'),P=require('../fitness-test-preparation');
const digest=async v=>createHash('sha256').update(v).digest('hex');
const spec=()=>({id:'test1',version:'v1',label:'Synthetic test',origin:'custom',confirmed:true,mode:'pass-fail',events:[{id:'push',label:'Push-ups',protocol:'1 minute',unit:'rep',direction:'at-least',minimum:30},{id:'run',label:'Run',protocol:'1.5 miles',unit:'s',direction:'at-most',minimum:720}]});
test('browser and Node use the same canonical specification, fingerprint and scoring',async()=>{const x=spec();x.private='ignore';const a=await M.snapshot(x,digest);assert.deepEqual(a,P.createCustomSnapshot(x));assert.equal(a.spec.private,undefined);assert.equal(a.official,false);assert.equal(S.scoreCustomTest(a.spec,{push:{unit:'rep',value:30},run:{unit:'min',value:12}}).status,'pass');});
test('version history cannot be silently overwritten and attempts remain linked',async()=>{let x=spec(),state=await M.addVersion(M.blank(),x,digest);const t=state.tests[0];state=M.addResult(state,t,{id:'r1',date:'2026-12-06',today:'2026-12-07',confirmed:true,readings:{push:{value:25,unit:'rep'}}});x.events[0].minimum=20;await assert.rejects(M.addVersion(state,x,digest),/cannot be replaced/);x.version='v2';state=await M.addVersion(state,x,digest);assert.equal(state.tests.length,2);assert.equal(state.results[0].fingerprint,t.fingerprint);assert.equal(S.scoreCustomTest(state.tests[0].spec,state.results[0].readings).events[0].status,'fail');assert.equal((await M.validateState(state,digest)).results.length,1);});
test('incomplete or unconfirmed results never fabricated; invalid date and units rejected',async()=>{const state=await M.addVersion(null,spec(),digest),t=state.tests[0],base={id:'a',date:'2026-12-07',today:'2026-12-07',confirmed:true,readings:{push:{value:30,unit:'rep'}}};assert.equal(S.scoreCustomTest(t.spec,M.addResult(state,t,base).results[0].readings).status,'incomplete');for(const p of [{confirmed:false},{date:'2026-12-08'},{readings:{}},{readings:{push:{value:30,unit:'lb'}}},{readings:{push:{value:30.5,unit:'rep'}}}])assert.throws(()=>M.addResult(state,t,{...base,...p}));});
test('imports validate digest and links, and merge without replacing local history',async()=>{let state=await M.addVersion(null,spec(),digest);state=M.addResult(state,state.tests[0],{id:'r1',date:'2026-12-07',today:'2026-12-07',confirmed:true,readings:{push:{unit:'rep',value:30}}});const a=await M.validateState(state,digest);assert.deepEqual(M.mergeHistories(a,a),{state:a,conflicts:0});const bad=structuredClone(a);bad.tests[0].spec.events[0].minimum=99;await assert.rejects(M.validateState(bad,digest),/rules changed/);const different=structuredClone(a);different.results[0].readings.push.value=40;assert.equal(M.mergeHistories(a,await M.validateState(different,digest)).conflicts,1);assert.equal(M.mergeHistories(a,different).state.results[0].readings.push.value,30);});

test('whole-app backup merge validates rules before creating compare-and-put request',async()=>{
 const local=await M.addVersion(null,spec(),digest);
 const changed=spec();changed.version='v2';changed.events[0].minimum=35;
 const incoming=await M.addVersion(null,changed,digest);
 const p=await M.prepareBackupMerge(local,incoming,digest);
 assert.equal(p.expected,JSON.stringify(local));assert.equal(p.next.tests.length,2);assert.equal(p.conflicts,0);
 assert.equal((await M.prepareBackupMerge(undefined,incoming,digest)).expected,undefined);
 const bad=structuredClone(incoming);bad.tests[0].spec.events[0].minimum=99;
 await assert.rejects(M.prepareBackupMerge(local,bad,digest),/rules changed/);
 await assert.rejects(M.prepareBackupMerge(local,null,digest),/Invalid/);
 const c=await M.prepareBackupMerge(local,local,digest);assert.deepEqual(c.next,local);assert.equal(c.conflicts,0);
});
