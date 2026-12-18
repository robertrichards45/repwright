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

test('points editor uses canonical ordered bands and classifications without inventing rules',()=>{
 const d=M.editDraft(spec());d.mode='points';d.passPoints='80';d.tierText='advanced,120';
 d.events[0].defaultPoints='0';d.events[0].bandText='30,40\n40,60';d.events[1].defaultPoints='0';d.events[1].bandText='720,40\n600,60';
 const s=M.draftToSpec(d,'test1','v2');assert.equal(s.passPoints,80);assert.deepEqual(s.tiers,[{id:'advanced',points:120}]);
 const roundtrip=M.draftToSpec(M.editDraft(s),'test1','v2');assert.deepEqual(roundtrip,s);
 d.events[1].bandText='600,60\n720,40';assert.throws(()=>M.draftToSpec(d,'test1','v2'));
 for(const v of ['30,','30,40,60','x,2','-1,2'])assert.throws(()=>M.parseRows(v,'band'));
});
test('single comparable attempt gap analysis matches shared Node preparation results',async()=>{
 const state=await M.addVersion(null,spec(),digest),t=state.tests[0],o={id:'r1',date:'2026-12-07',today:'2026-12-07',confirmed:true,readings:{push:{value:25,unit:'rep'},run:{value:13,unit:'min'}}};
 const r=M.addResult(state,t,o).results[0];const opts={asOf:'2026-12-07',testDate:'2026-12-21'};
 const a=M.compareAttempt(t,r,opts);assert.equal(a.daysUntilTest,14);assert.deepEqual(a.events.map(e=>e.minimumGap),[5,60]);assert.equal(a.goalMet,false);assert.equal(a.predictsPass,false);
 assert.equal(M.compareAttempt(t,null,opts).goalMet,null);
 assert.throws(()=>M.compareAttempt(t,{...r,fingerprint:'old'},opts),/comparable/);
 const baseline=Object.fromEntries(Object.entries(r.readings).map(([id,v])=>[id,{...v,date:r.date,fingerprint:t.fingerprint,kind:'test',protocolConfirmed:true}]));
 assert.deepEqual(a,P.analyzePreparation(t,{...opts,baseline}));
});

test('saved goals keep their exact rules version and are opt-in, removable, and backup-safe',async()=>{
 let state=await M.addVersion(null,spec(),digest);const t=state.tests[0];
 const input={goal:{kind:'pass',other:'ignored'},testDate:'2026-12-28',savedOn:'2026-12-07'};
 state=M.saveGoal(state,t,input);
 assert.deepEqual(state.goals[0],{fingerprint:t.fingerprint,goal:{kind:'pass'},testDate:'2026-12-28',savedOn:'2026-12-07'});
 assert.deepEqual(await M.validateState(state,digest),state);
 assert.throws(()=>M.saveGoal(state,t,{...input,testDate:'2026-12-06'}),/must not precede/);
 assert.throws(()=>M.saveGoal(state,t,{...input,goal:{kind:'points',points:100}}),/Invalid target/);
 const other=spec();other.version='v2';state=await M.addVersion(state,other,digest);
 assert.equal(state.goals.some(g=>g.fingerprint===state.tests[1].fingerprint),false);
 const conflict=M.saveGoal(state,t,{...input,testDate:'2027-01-02'});
 const kept=await M.prepareBackupMerge(state,conflict,digest);
 assert.equal(kept.conflicts,1);assert.deepEqual(kept.next.goals,state.goals);
 const bad=structuredClone(state);bad.goals[0].fingerprint=state.tests[1].fingerprint;
 bad.goals[0].goal={kind:'tier',id:'fake'};await assert.rejects(M.validateState(bad,digest),/Unknown classification/);
 assert.deepEqual(M.removeGoal(state,t.fingerprint),{version:1,tests:state.tests,results:[]});
});

test('FBI applicant practice draft preserves signed points, category and independent pass gates',()=>{
 const {fbiApplicantPracticeTemplate:template}=require('../public/fitness-source-directory');
 const day='2026-12-07';
 const score=(category,results)=>{const t=template(category,day);const spec=M.draftToSpec({...t,events:t.events.map((e,i)=>({...e,id:'event'+i}))},'test','version1');
   const readings=Object.fromEntries(results.map((value,i)=>['event'+i,{unit:spec.events[i].unit,value}]));
   return S.scoreCustomTest(spec,readings);
 };
 for(const [category,results] of [['male',[8,49.4,33,744]],['female',[3,59.9,19,814]]]){
   const scored=score(category,results);
   assert.equal(scored.total,10);assert.equal(scored.status,'pass');assert.equal(scored.official,false);
 }
 const penalties=score('male',[20,55.1,71,539]);
 assert.deepEqual(penalties.events.map(e=>e.points),[10,-2,10,10]);
 assert.equal(penalties.total,28);assert.equal(penalties.status,'fail');
 assert.equal(score('male',[2,52.4,30,744]).status,'fail');
 assert.equal(score('female',[3,59.9]).status,'incomplete');
 assert.equal(score('male',[20,55,71,539]).events[1].points,0);
 assert.equal(M.parseRows('5,-1\n7,0','band')[0].points,-1);
 assert.throws(()=>template('male','2027-03-08'),/Recheck/);
 assert.throws(()=>template('unknown',day),/scoring category/);
});

test('Today only shows explicitly opted-in upcoming test dates bound to the current rules version',async()=>{
 const asOf='2026-12-07';
 let state=await M.addVersion(null,spec(),digest);const first=state.tests[0];
 const opted={goal:{kind:'pass'},testDate:'2026-12-28',savedOn:asOf,showOnToday:true};
 state=M.saveGoal(state,first,{...opted,showOnToday:false});assert.equal(M.upcomingTodayGoal(state,asOf),null);
 assert.throws(()=>M.saveGoal(state,first,{...opted,testDate:null}),/Choose a test date/);
 state=M.saveGoal(state,first,opted);
 const normalized=await M.validateState(state,digest);
 assert.deepEqual(M.upcomingTodayGoal(normalized,asOf),{fingerprint:first.fingerprint,days:21,date:'2026-12-28',label:'Synthetic test'});
 assert.equal(M.upcomingTodayGoal(state,'2026-12-29'),null);
 assert.equal(M.upcomingTodayGoal(state,'2026-11-20'),null);
 assert.equal(M.upcomingTodayGoal(state,'2026-12-28').days,0);
 const newer=spec();newer.version='v2';state=await M.addVersion(state,newer,digest);
 assert.equal(M.upcomingTodayGoal(state,asOf),null);
 state=M.saveGoal(state,state.tests[1],opted);
 assert.equal(M.upcomingTodayGoal(state,asOf).fingerprint,state.tests[1].fingerprint);
});

test('fitness test history rejects unmatched readings rather than silently dropping measurements',async()=>{
  const state=await M.addVersion(null,spec(),digest),t=state.tests[0];
  const valid={push:{unit:'rep',value:30}};
  const args={id:'mismatch',date:'2026-12-07',today:'2026-12-07',confirmed:true};
  const unmatched={...valid,unknownEvent:{unit:'rep',value:20}};
  const before=JSON.stringify(unmatched);
  assert.throws(()=>M.addResult(state,t,{...args,readings:unmatched}),/does not belong/);
  assert.equal(JSON.stringify(unmatched),before);
  const stored=M.addResult(state,t,{...args,readings:valid});
  const corrupt=structuredClone(stored);
  corrupt.results[0].readings.unknownEvent=unmatched.unknownEvent;
  await assert.rejects(M.validateState(corrupt,digest),/does not belong/);
  await assert.rejects(M.prepareBackupMerge(stored,corrupt,digest),/does not belong/);
  assert.deepEqual(await M.validateState(stored,digest),stored);
  assert.deepEqual(M.normalizeReadings(t.spec,{...valid,run:null}),valid);
});

test('recent attempt changes use only two unambiguous dates on the original test version',async()=>{
 let state=await M.addVersion(null,spec(),digest);
 state=await M.addVersion(state,{...spec(),version:'v2'},digest);
 const [original,revised]=state.tests, today='2026-12-09';
 const save=(test,id,date,readings)=>{state=M.addResult(state,test,{id,date,today,confirmed:true,readings});};
 save(original,'earlier','2026-12-03',{push:{value:25,unit:'rep'},run:{value:12,unit:'min'}});
 save(original,'latest','2026-12-06',{push:{value:28,unit:'rep'},run:{value:700,unit:'s'}});
 save(revised,'revised','2026-12-08',{push:{value:41,unit:'rep'}});
 const snapshot=JSON.stringify(state);
 const changes=M.recentAttemptChanges(original,state.results,today);
 assert.equal(changes.previousDate,'2026-12-03');
 assert.equal(changes.latestDate,'2026-12-06');
 assert.deepEqual(changes.events.map(e=>e.change),[3,-20]);
 assert.equal(M.recentAttemptChanges(revised,state.results,today),null);
 assert.equal(M.recentAttemptChanges(original,state.results,'2026-12-05'),null);
 assert.equal(JSON.stringify(state),snapshot);
 save(original,'same-day','2026-12-06',{push:{value:20,unit:'rep'}});
 assert.deepEqual(M.recentAttemptChanges(original,state.results,today),{previousDate:'2026-12-03',latestDate:'2026-12-06',ambiguous:true});
});
