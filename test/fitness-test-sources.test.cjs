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
