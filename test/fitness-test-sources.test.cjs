const test=require('node:test');
const assert=require('node:assert/strict');
const {anchors,createStandardsDiscovery}=require('../fitness-test-sources');
const html=s=>new Response(s,{headers:{'content-type':'text/html'}});
test('only fixed public sources, no redirects, no official verification claim',async()=>{
  let calls=0;
  const lookup=createStandardsDiscovery({fetcher:async(url,opts)=>{calls++; assert.equal(url,anchors.army); assert.equal(opts.redirect,'error'); return html('<html>example</html>');}});
  await assert.rejects(lookup('https://localhost'),TypeError);
  await assert.rejects(lookup('__proto__'),TypeError);
  const result=await lookup('army'); assert.equal(result.status,'retrieved-unreviewed'); assert.equal(result.verified,false); assert.equal(result.digest.length,64); assert.equal(calls,1);
});
test('cache, explicit refresh, byte revision and independent returned buffers',async()=>{
  let count=0, clock=10000;
  const lookup=createStandardsDiscovery({now:()=>clock,ttlMs:1000,fetcher:async()=>html('version '+(++count))});
  const first=await lookup('usmc'); first.document.fill(0);
  const cached=await lookup('usmc'); assert.equal(cached.status,'cached-unreviewed'); assert.equal(cached.document.toString(),'version 1');
  const next=await lookup('usmc',{refresh:true}); assert.equal(next.contentChanged,true); assert.notEqual(next.digest,first.digest);
  clock+=1001; assert.equal((await lookup('usmc')).contentChanged,true); assert.equal(count,3);
});
test('concurrent requests coalesce',async()=>{
  let count=0;
  const lookup=createStandardsDiscovery({fetcher:async()=>{count++; return html('same');}});
  const [a,b]=await Promise.all([lookup('navy'),lookup('navy',{refresh:true})]); assert.equal(count,1); assert.equal(a.digest,b.digest);
});
test('failed refresh returns stale unverified prior, not fresh',async()=>{
  let fail=false;
  const lookup=createStandardsDiscovery({fetcher:async()=>{if(fail) throw Error('offline'); return html('old');}});
  const first=await lookup('airforce'); fail=true;
  const stale=await lookup('airforce',{refresh:true}); assert.equal(stale.status,'stale-unreviewed'); assert.equal(stale.fetchedAt,first.fetchedAt); assert.equal(stale.verified,false);
  assert.equal((await lookup('airforce')).status,'stale-unreviewed');
  fail=false; assert.equal((await lookup('airforce')).contentChanged,false);
  fail=true; assert.equal((await lookup('coastguard')).status,'unavailable');
});
test('wrong type, oversized, empty, HTTP errors fail closed',async()=>{
  for(const response of [new Response('{}',{headers:{'content-type':'application/json'}}), new Response('small',{headers:{'content-type':'text/html','content-length':'3000000'}}),html('x'.repeat(2097153)),html(''),new Response('error',{status:403})]){
    const result=await createStandardsDiscovery({fetcher:async()=>response})('lapd'); assert.equal(result.status,'unavailable'); assert.equal(result.document,null);
  }
});

test('browser directory and Node discovery use one fixed source list',()=>{
  const {checkedOn,entries,anchors:directory}=require('../public/fitness-source-directory');
  assert.equal(anchors,directory);
  assert.match(checkedOn,/^\d{4}-\d{2}-\d{2}$/);
  assert.equal(new Set(entries.map(x=>x.id)).size,entries.length);
  assert.equal(entries.filter(x=>x.group==='Military').length,6);
  for(const e of entries){
    const u=new URL(e.url);
    assert.equal(u.protocol,'https:');assert.equal(u.username,'');assert.equal(u.password,'');
    assert.equal(directory[e.id],e.url);
    assert.ok(e.title&&e.note);
    if(e.update)assert.equal(new URL(e.update.url).protocol,'https:');
  }
  assert.equal(entries.find(e=>e.id==='lapd').group,'Law enforcement examples');
  assert.match(entries.find(e=>e.id==='coastguard').note,/recruiting/);
});

test('Coast Guard recruiting prefill uses the category-specific boundaries and expires',()=>{
  const {coastGuardRecruitingTemplate:get,templateCurrent}=require('../public/fitness-source-directory');
  for(const [category,limits] of [['male',[29,78,749]],['female',[15,69,905]]]){
    const sample=get(category,'2026-12-07');
    assert.deepEqual(sample.events.map(e=>e.minimum),limits);
    assert.deepEqual(sample.events.map(e=>e.unit),['rep','s','s']);
    assert.deepEqual(sample.events.map(e=>e.direction),['at-least','at-least','at-most']);
    sample.events[0].minimum=0;
    assert.equal(get(category,'2026-12-07').events[0].minimum,limits[0]);
  }
  assert.throws(()=>get('unknown','2026-12-07'),/scoring category/);
  assert.throws(()=>get('male','2026-12-06'),/Recheck/);
  assert.throws(()=>get('male','2027-03-08'),/Recheck/);
  assert.equal(templateCurrent('2027-02-30'),false);
});

test('Marine Corps starter only defines events, with no default scores or user category',()=>{
  const {marineGeneralPracticeDraft:get}=require('../public/fitness-source-directory');
  for(const [variant,first] of [['pull','Pull-ups'],['push','Push-ups']]){
    const draft=get(variant,'2026-12-07');
    assert.deepEqual(draft.events.map(e=>e.label),[first,'Forearm plank','3-mile run']);
    assert.deepEqual(draft.events.map(e=>e.minimum),['','','']);
    assert.deepEqual(draft.events.map(e=>e.unit),['rep','s','s']);
    assert.deepEqual(draft.events.map(e=>e.direction),['at-least','at-least','at-most']);
    assert.equal(draft.sourceId,'usmc');
    assert.equal(draft.mode,'pass-fail');
    assert.equal(draft.passPoints,undefined);
  }
  assert.throws(()=>get('auto','2026-12-07'),/administrator/);
  assert.throws(()=>get('pull','2027-03-08'),/Recheck/);
});

test('source search recognizes agency aliases, combines search terms and never fetches',()=>{
  const {entries,searchEntries}=require('../public/fitness-source-directory');
  const ids=query=>searchEntries(query).map(e=>e.id);
  assert.deepEqual(ids(' UsMc PFT '),['usmc']);
  assert.deepEqual(ids('Federal Bureau'),['fbi']);
  assert.deepEqual(ids('usaf'),['airforce']);
  assert.deepEqual(ids('military navy'),['navy']);
  assert.deepEqual(ids('coast guard recruiting'),['coastguard']);
  assert.deepEqual(ids('arbitrary URL https://localhost'),[]);
  assert.deepEqual(ids(''),entries.map(e=>e.id));
  assert.deepEqual(ids(null),[]);
});

test('public reference status keeps agency bytes private and coalesces explicit checks',async()=>{
  const {createReferenceStatus}=require('../fitness-test-sources');
  let t=Date.parse('2026-12-07T12:00:00Z'), calls=0, fail=false;
  const lookup=createReferenceStatus({now:()=>t,discover:async()=>{
    calls++;
    if(fail)return {status:'stale-unreviewed',fetchedAt:'2026-12-07T12:00:00.000Z',document:Buffer.from('PRIVATE UPSTREAM'),verified:true,unsafe:'omit'};
    return {status:'retrieved-unreviewed',fetchedAt:new Date(t).toISOString(),document:Buffer.from('PRIVATE UPSTREAM'),verified:true,contentChanged:true};
  }});
  const [a,b]=await Promise.all([lookup('usmc'),lookup('usmc')]);
  assert.deepEqual(a,b);assert.equal(calls,1);
  assert.deepEqual(a,{sourceId:'usmc',status:'retrieved-unreviewed',verified:false,fetchedAt:'2026-12-07T12:00:00.000Z',contentChanged:true});
  a.status='mutated';
  assert.equal((await lookup('usmc')).status,'cached-unreviewed');assert.equal(calls,1);
  t+=6*3600000;fail=true;
  assert.equal((await lookup('usmc')).status,'stale-unreviewed');assert.equal(calls,2);
  assert.equal((await lookup('usmc')).status,'stale-unreviewed');assert.equal(calls,2);
  t+=60000;assert.equal((await lookup('usmc')).status,'stale-unreviewed');assert.equal(calls,3);
  await assert.rejects(lookup('__proto__'),/Unknown discovery source/);
  assert.equal(calls,3);
});

test('listed supporting documents are separate fixed references, not arbitrary URLs',async()=>{
 const {anchors,referenceAnchors,createStandardsDiscovery}=require('../fitness-test-sources');
 const followed=[];
 const lookup=createStandardsDiscovery({fetcher:async url=>{followed.push(url);
   return new Response('synthetic document',{headers:{'content-type':'application/pdf'}});
 }});
 assert.notEqual(referenceAnchors['army-update'],anchors.army);
 assert.equal((await lookup('army-update')).mediaType,'application/pdf');
 assert.deepEqual(followed,[referenceAnchors['army-update']]);
 await assert.rejects(lookup('https://www.army.mil/'),/Unknown discovery source/);
 await assert.rejects(lookup('army-url-override'),/Unknown discovery source/);
 assert.equal(followed.length,1);
});


test('direct Marine Corps orders are discoverable but distinct from live check identities and automatic scoring',()=>{
  const dirs=require('../public/fitness-source-directory');
  assert.deepEqual(dirs.searchEntries('6100 13A').map(r=>r.id),['usmc']);
  assert.equal(dirs.marineDocs.length,3);
  for(const doc of dirs.marineDocs){
    const url=new URL(doc.url);assert.equal(url.protocol,'https:');assert.match(url.hostname,/(^|\.)marines\.mil$/);
    assert.ok(!Object.values(dirs.referenceAnchors).includes(doc.url));
  }
  assert.ok(dirs.marineGeneralPracticeDraft('pull','2026-12-07').events.every(e=>e.minimum===''));
});
