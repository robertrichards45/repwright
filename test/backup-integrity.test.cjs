const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {add,verify,mergeMealDay}=require('../public/backup-integrity');
const digest=async s=>createHash('sha256').update(s).digest('hex');
const record=()=>({app:'Repwright',version:1,state:{settings:{unit:'lb',name:'fixture'}},programs:[],sessions:[{id:'a',exercises:[]}]});
test('new backup checksums survive JSON formatting and reordered object keys',async()=>{
  const saved=await add(record(),digest);
  assert.equal(await verify(JSON.parse(JSON.stringify(saved,null,2)),digest),'checked');
  saved.state.settings={name:'fixture',unit:'lb'};
  assert.equal(await verify(saved,digest),'checked');
});
test('damaged payloads and unsupported checksum headers are rejected; old files still restore',async()=>{
  const saved=await add(record(),digest);
  saved.sessions[0].id='changed';
  await assert.rejects(verify(saved,digest),/did not match/);
  saved.integrity.algorithm='unknown';
  await assert.rejects(verify(saved,digest),/unsupported checksum/);
  assert.equal(await verify(record(),()=>assert.fail('Legacy files have no digest')),'legacy');
});
test('export seals a snapshot rather than a mutable workout reference',async()=>{
  const data=record();
  const saved=await add(data,async s=>{data.sessions[0].id='another';return digest(s);});
  assert.equal(saved.sessions[0].id,'a');
  assert.equal(await verify(saved,digest),'checked');
});
test('browser Web Crypto and Node agree on Unicode and nested workout data',async()=>{
  const vm=require('node:vm'),fs=require('node:fs');
  const browser={crypto:require('node:crypto').webcrypto};
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/backup-integrity'),'utf8'),{window:browser,TextEncoder});
  const data=record();
  data.sessions[0].exercises=[{name:'Échauffement 💪',sets:[{reps:6,weight:25.5},{reps:8,weight:20}]}];
  const nodeSaved=await add(data,digest),browserSaved=await browser.RWBackupIntegrity.add(data);
  assert.equal(browserSaved.integrity.value,nodeSaved.integrity.value);
  assert.equal(await browser.RWBackupIntegrity.verify(nodeSaved),'checked');
  assert.equal(await verify(browserSaved,digest),'checked');
  browserSaved.sessions[0].exercises[0].sets.reverse();
  await assert.rejects(verify(browserSaved,digest),/did not match/);
});
test('invalid checksum metadata fails before hashing and never changes the supplied record',async()=>{
  const valid=await add(record(),digest);
  for(const integrity of [null,{},[],{...valid.integrity,schema:2},{...valid.integrity,value:'0'.repeat(63)},{...valid.integrity,value:'A'.repeat(64)}]){
    const input={...valid,integrity};
    const before=JSON.stringify(input);
    await assert.rejects(verify(input,()=>assert.fail('Malformed checksum must not be hashed')),/unsupported checksum/);
    assert.equal(JSON.stringify(input),before);
  }
  for(const input of [null,[],42,'backup'])await assert.rejects(verify(input,digest),/not a BeyondRep backup/);
});
test('unavailable or failing browser digest cannot claim a checked or newly sealed backup',async()=>{
  const vm=require('node:vm'),fs=require('node:fs');
  const browser={};
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/backup-integrity'),'utf8'),{window:browser,TextEncoder});
  const valid=await add(record(),digest);
  await assert.rejects(browser.RWBackupIntegrity.add(record()),/not available/);
  await assert.rejects(browser.RWBackupIntegrity.verify(valid),/not available/);
  assert.equal(await browser.RWBackupIntegrity.verify(record()),'legacy');
  await assert.rejects(add(record(),async()=>''),/create a backup checksum/);
  await assert.rejects(verify(valid,async()=>{throw Error('digest unavailable');}),/digest unavailable/);
});

test('restore rejects ambiguous duplicate IDs in checksummed and legacy backups',async()=>{
  for(const collection of ['programs','sessions']){
    const input=record();
    input[collection]=[{id:'duplicate',name:'First'},{id:'duplicate',name:'Second'}];
    const saved=await add(input,digest);
    for(const backup of [input,saved]){
      const before=JSON.stringify(backup);
      await assert.rejects(verify(backup,digest),/duplicate (workout|plan) records/i);
      assert.equal(JSON.stringify(backup),before);
    }
  }
  const input=record();
  input.programs.push({id:input.sessions[0].id});
  assert.equal(await verify(input,digest),'legacy','Different collections have independent IDs');
});

test('restore refuses unreadable meal rows but accepts dates with older record shapes',async()=>{
  for(const row of [null,[],17,"old-entry"]){
    const source={...record(),meals:{"2026-12-07":[{name:"Valid row"},row]}};
    const checked=await add(source,digest);
    for(const backup of [source,checked]){
      const before=JSON.stringify(backup);
      await assert.rejects(verify(backup,digest),/invalid meal log entries. No records changed/);
      assert.equal(JSON.stringify(backup),before);
    }
  }
  const older={...record(),meals:{"2026-12-07":[{name:"Older entry",cal:25}],"2026-12-08":[]}};
  assert.equal(await verify(older,digest),"legacy");
  assert.equal(await verify(await add(older,digest),digest),"checked");
});

test('unreadable active and finished exercise or set rows fail before restore',async()=>{
  for(const exercise of [null,[],3,{sets:"not rows"},{sets:[null]},{sets:[2]},{sets:[[]]}]){
    for(const area of ["active","sessions"]){
      const draft=record(), workout={id:"bad",exercises:[exercise]};
      if(area==="active")draft.active=workout;
      else draft.sessions.push(workout);
      for(const backup of [draft,await add(draft,digest)]){
        const before=JSON.stringify(backup);
        await assert.rejects(verify(backup,digest),/invalid workout entries. No records changed/);
        assert.equal(JSON.stringify(backup),before);
      }
    }
  }
  const legacy=record();
  legacy.sessions[0].exercises=[{name:"Phase"},{sets:null,olderFlag:true},{sets:[{r:"8"}]}];
  assert.equal(await verify(legacy,digest),"legacy");
  assert.equal(await verify(await add(legacy,digest),digest),"checked");
});

test('unambiguous active restore preserves legacy rows and scopes set IDs to one exercise',async()=>{
  for(const exercises of [
    [{uid:"same",name:"First"},{uid:"same",name:"Second"}],
    [{uid:"one",sets:[{id:"same",r:"5"},{id:"same",r:"8"}]}],
  ]){
    const source={...record(),active:{id:"running",exercises}};
    for(const backup of [source,await add(source,digest)]){
      const before=JSON.stringify(backup);
      await assert.rejects(verify(backup,digest),/ambiguous active workout entries. No records changed/);
      assert.equal(JSON.stringify(backup),before);
    }
  }
  const source={...record(),active:{id:"running",exercises:[
    {uid:"first",exId:"bench",sets:[{id:"one"},{r:"5"},{r:"8"}]},
    {uid:"second",exId:"bench",sets:[{id:"one"}]},
    {name:"Old exercise"},{name:"Older exercise"}]}};
  assert.equal(await verify(source,digest),"legacy");
  assert.equal(await verify(await add(source,digest),digest),"checked");
});

test('meal overlap keeps local entries and adds only distinct precise IDs',()=>{
  const local=[{id:'same-date-local',name:'Kept',cal:100}];
  const incoming=[{id:'same-date-local',name:'Do not overwrite',cal:200},{id:'new-row',name:'Add',cal:210,source:'manual'}];
  const before=JSON.stringify(local);
  const result=mergeMealDay(local,incoming);
  assert.deepEqual(result,{expected:before,next:[local[0],incoming[1]],added:1});
  assert.equal(JSON.stringify(local),before);
  assert.equal(mergeMealDay(result.next,incoming),null);
  for(const ambiguous of [[{name:'legacy'}],[{id:''}],[{id:'duplicate'},{id:'duplicate'}],[null]]){
    assert.equal(mergeMealDay(local,ambiguous),null);
    assert.equal(mergeMealDay(ambiguous,incoming),null);
  }
});

test('restore refuses invalid dated meal buckets and duplicate meal identities before preview',async()=>{
  for(const meals of [
    {'2026-02-29':[{id:'a'}]},
    {'2026-12-32':[]},
    {'2026-12-07':{id:'not-a-list'}},
    {'2026-12-07':[{id:'duplicate',cal:50},{id:'duplicate',cal:60}]},
  ]){
    const source={...record(),meals};
    for(const backup of [source,await add(source,digest)]){
      const before=JSON.stringify(backup);
      await assert.rejects(verify(backup,digest),/invalid meal log entries. No records changed/);
      assert.equal(JSON.stringify(backup),before);
    }
  }
  const compatible={...record(),meals:{'2028-02-29':[{id:'same'},{name:'Older'}],
    '2028-03-01':[{id:'same'},{name:'Another older row'}],olderMetadata:'ignored'}};
  assert.equal(await verify(compatible,digest),'legacy');
  assert.equal(await verify(await add(compatible,digest),digest),'checked');
});

test('restore rejects unreadable saved plan phases before offering a write',async()=>{
  const valid={weeks:[1],days:[{dow:0,items:[{ex:'Legacy exercise'}]},{dow:2,items:[]}]};
  for(const phase of [null,[],{days:[]},{weeks:[1],days:null},
      {weeks:[1],days:[null]},{weeks:[1],days:[{items:'not rows'}]},
      {weeks:[1],days:[{items:[null]}]}]){
    const source={...record(),programs:[{id:'readable',blocks:[valid]},{id:'damaged',blocks:[valid,phase]}]};
    for(const backup of [source,await add(source,digest)]){
      const before=JSON.stringify(backup);
      await assert.rejects(verify(backup,digest),/invalid plan entries. No records changed/);
      assert.equal(JSON.stringify(backup),before);
    }
  }
  const older={...record(),programs:[{id:'legacy',blocks:[valid,{weeks:[2],days:[]}]}]};
  assert.equal(await verify(older,digest),'legacy');
  assert.equal(await verify(await add(older,digest),digest),'checked');
});

test('unreadable imported water dates fail before restore, while exact valid dates remain usable',async()=>{
  const fixture={id:'drink',ml:250,at:1765195200000};
  for(const day of ['2026-13-01','2026-02-30','not-a-date']){
    const backup={...record(),hydration:{v:1,days:{[day]:[fixture]}}};
    await assert.rejects(verify(backup,digest),/invalid water log date/);
  }
  const valid={...record(),hydration:{v:1,days:{'2028-02-29':[fixture]}}};
  assert.equal(await verify(valid,digest),'legacy');
});

test('restore rejects unreadable or ambiguous custom exercises without changing a backup',async()=>{
  const valid={id:'custom-step',n:'Fixture step-up',custom:true};
  for(const customEx of [{row:valid},[null],[{id:'custom-missing-name'}],[{n:'Missing ID'}],
    [{id:'custom-blank',n:'  '}],[valid,{...valid,n:'Different name'}]]){
    const input=record();
    input.state.customEx=customEx;
    const before=JSON.stringify(input);
    for(const backup of [input,await add(input,digest)])
      await assert.rejects(verify(backup,digest),/invalid custom exercises.+No records changed/);
    assert.equal(JSON.stringify(input),before);
  }
  for(const customEx of [null,[],[valid,{id:'old-exercise',n:'Échauffement',unknown:{legacy:true}}]]){
    const input=record();
    input.state.customEx=customEx;
    const snapshot=JSON.stringify(input);
    assert.equal(await verify(input,digest),'legacy');
    assert.equal(JSON.stringify(input),snapshot);
  }
});

test('backup refuses an explicitly invalid recorded workout day but preserves legacy logs and leap days',async()=>{
  for(const day of ['2026-02-29','2026-11-31','',42,'2026-11-11T12:30:00Z']){
    const data=record();
    data.sessions[0].dateOnly=true;
    data.sessions[0].recordedDate=day;
    await assert.rejects(verify(data,digest),/invalid recorded workout date/);
  }
  for(const day of [null,undefined,'2024-02-29']){
    const data=record();
    data.sessions[0].dateOnly=true;
    if(day!==undefined)data.sessions[0].recordedDate=day;
    assert.equal(await verify(data,digest),'legacy');
  }
});

test('restore refuses finite workout timestamps outside the supported calendar range',async()=>{
  for(const start of [8640000000000001,-8640000000000001]){
    const data=record();
    data.sessions[0].start=start;
    await assert.rejects(verify(data,digest),/invalid workout timestamp/);
  }
  const data=record();
  data.sessions[0].start=Date.UTC(2026,11,7,13);
  assert.equal(await verify(data,digest),'legacy');
});
