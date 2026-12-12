const test=require('node:test'),assert=require('node:assert/strict');const M=require('../public/measurement-session');const B=require('../public/body-measurements');
const date='2026-12-07';const start=()=>M.create(['waist','leftArm','rightArm'],date,date);
test('selected fields, dates and distinct sides are explicit',()=>{const s=start();assert.equal(M.current(s),'waist');assert.throws(()=>M.create(['waist','waist'],date,date));assert.throws(()=>M.create(['unknown'],date,date));assert.throws(()=>M.create(['waist'],'2026-12-08',date));assert.equal(M.create(['weight'],date,date,{bodyWeightUnit:'kg'}).units.weight,'kg');});
test('draft does not advance or acknowledge until actual save',()=>{const s=start(),d=M.draft(s,'42','in','tape');assert.equal(d.phase,'confirming');assert.equal(d.results.length,0);assert.equal(s.pending,null);const w=M.beginSave(d);assert.deepEqual(M.writeRequest(w),{date,entries:{waist:{value:42,unit:'in',method:'tape'}},token:1});assert.throws(()=>M.finish(w));assert.throws(()=>M.completeSave(w,9,true));const f=M.completeSave(w,1,false);assert.equal(f.phase,'confirming');assert.equal(f.results.length,0);const next=M.completeSave(M.beginSave(f),1,true);assert.equal(next.results[0].status,'saved');assert.equal(M.current(next),'leftArm');});
test('one-at-a-time values reuse the shared measurement model',()=>{let s=start(),rows=[];for(const [v,u] of [[42,'in'],[40.64,'cm'],[16.5,'in']]){s=M.beginSave(M.draft(s,v,u,'tape'));const req=M.writeRequest(s);rows=B.mergeDay(rows,req.date,req.entries,date);s=M.completeSave(s,req.token,true);}assert.equal(s.phase,'finished');assert.equal(rows[0].waist,42);assert.equal(rows[0].leftArm,16);assert.equal(rows[0].rightArm,16.5);assert.equal(rows[0].measurementMeta.leftArm.unit,'cm');});
test('cancel, retry, skip, pause and resume preserve committed state',()=>{let s=start();assert.throws(()=>M.draft(s,'16lb','in'));s=M.cancel(M.draft(s,42,'in'));s=M.pause(s);assert.throws(()=>M.draft(s,42,'in'));s=M.skip(M.resume(s));assert.equal(s.results[0].status,'skipped');s=M.finish(M.draft(s,16,'in'));assert.equal(s.results.length,1);assert.equal(s.pending,null);});
test('optional legs can be appended without duplicate or implicit bilateral values',()=>{let s=start();s=M.addFields(s,['leftThigh','rightThigh'],{bodyLengthUnit:'cm'});assert.deepEqual(s.keys,['waist','leftArm','rightArm','leftThigh','rightThigh']);assert.equal(s.units.leftThigh,'cm');assert.throws(()=>M.addFields(s,['leftArm']));assert.throws(()=>M.addFields(s,['legs']));});
test('undo last saved entry reopens that field without relabeling other results',()=>{let s=start();s=M.completeSave(M.beginSave(M.draft(s,42,'in')),1,true);const u=M.undoLast(s);assert.equal(M.current(u),'waist');assert.equal(u.results.length,0);assert.throws(()=>M.undoLast(M.skip(s)));});
test('controller acknowledges only committed records and retains a retryable draft',async()=>{let saved=[],fail=true;const host={isConnected:true,innerHTML:'',handlers:{},addEventListener(k,f){this.handlers[k]=f;}};const c=M.createController({today:()=>date,settings:()=>({}),records:()=>saved,save:async r=>{if(fail)return null;const previous=saved;saved=B.mergeDay(saved,r.date,r.entries,date);return {previous};},undo:async r=>{saved=r.previous;return true;}});c.mount(host);const click=act=>host.handlers.click({target:{closest:()=>({dataset:{ms:act}})}});await click('start');host.handlers.input({target:{id:'msValue',value:'42',dataset:{}}});await click('review');await click('save');assert.equal(c.getState().phase,'confirming');assert.match(host.innerHTML,/not saved/);fail=false;await click('save');assert.equal(saved[0].waist,42);assert.match(host.innerHTML,/Waist, 42 in, saved/);await click('undo');assert.equal(saved.length,0);assert.equal(M.current(c.getState()),'waist');});

test('strict typed unit phrases and mismatch handling',()=>{
 const s=start();assert.equal(M.draft(s,'42 inches','cm').pending.unit,'in');assert.equal(M.draft(s,'40.64 cm','in').pending.value,40.64);
 for(const raw of ['42 inches 16 cm','left 16 right 17','-2 in','42 lb','about 42','42 yards'])assert.throws(()=>M.draft(s,raw,'in'));
 for(const [raw,want] of [['32 and a half inches',32.5],['32½ in',32.5],['32 1/4',32.25],['32 and three quarters inches',32.75],['32 and a quarter',32.25],['32 ¾"'.replace('"',''),32.75]])assert.equal(M.parseReading('waist',raw,'in').original,want,raw);
 for(const raw of ['about 32 and a half','32.5 and a half','32 and a bit','32 1/3 in','32 and a half 16 cm','32 1/22'])assert.throws(()=>M.parseReading('waist',raw,'in'),Error,raw);
 assert.equal(M.parseReading('weight','94 kilos','lb').unit,'kg');assert.equal(M.parseReading('bodyFatPct','22.5 percent','%').original,22.5);
});
test('resume validates saved observations, order, date, units and never assumes interrupted write succeeded',()=>{
 let s=start(),rows=[];s=M.beginSave(M.draft(s,42,'in','tape'));let req=M.writeRequest(s);rows=B.mergeDay(rows,req.date,req.entries,date);s=M.completeSave(s,req.token,true);s=M.pause(s);
 const cp={version:1,state:s};let recovered=M.recoverCheckpoint(cp,date,rows);assert.equal(recovered.phase,'paused');assert.equal(M.current(recovered),'leftArm');
 assert.equal(M.recoverCheckpoint(cp,date,[]),null);assert.equal(M.recoverCheckpoint({...cp,state:{...s,units:{...s.units,leftArm:'lb'}}},date,rows),null);
 s=M.beginSave(M.draft(M.resume(s),16,'in','tape'));recovered=M.recoverCheckpoint({version:1,state:s},date,rows);assert.equal(recovered.phase,'confirming');assert.equal(recovered.results.length,1);assert.equal(recovered.pending.value,16);
 assert.equal(M.recoverCheckpoint({version:1,state:{...s,cursor:99}},date,rows),null);
});
test('selection validation excludes unsupported legacy prompt and duplicates',()=>{assert.deepEqual(M.templateKeys(['leftArm','waist']),['leftArm','waist']);for(const x of [[],['arm'],['waist','waist'],['unknown'],null])assert.equal(M.templateKeys(x),null);});

test('measurement controller detaches old host listeners and keeps one action per remount',async()=>{
  const makeHost=()=>({isConnected:true,innerHTML:'',handlers:new Map(),
    addEventListener(k,f){if(!this.handlers.has(k))this.handlers.set(k,new Set());this.handlers.get(k).add(f);},
    removeEventListener(k,f){this.handlers.get(k)?.delete(f);}});
  const emit=async(host,type,event)=>{for(const f of [...(host.handlers.get(type)||[])])await f(event);};
  const click=(host,act)=>emit(host,'click',{target:{closest:()=>({dataset:{ms:act}})}});
  const a=makeHost(),b=makeHost();
  const c=M.createController({today:()=>date,settings:()=>({}),records:()=>[],save:async()=>null,undo:async()=>false});
  c.mount(a);await click(a,'start');c.mount(b);
  assert.equal(a.handlers.get('click').size,0);
  assert.equal(a.handlers.get('input').size,0);
  assert.equal(a.handlers.get('change').size,0);
  await click(a,'skip');
  assert.equal(M.current(c.getState()),'waist');
  c.mount(a);c.mount(a);
  assert.equal(a.handlers.get('click').size,1);
  assert.equal(b.handlers.get('click').size,0);
  await click(a,'skip');
  assert.equal(c.getState().cursor,1);
});
