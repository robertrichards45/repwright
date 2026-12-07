'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {callIdFromLocation,monitoringURL,hangupCoachCall}=require('../realtime-provider-control');
const {startCoachCall}=require('../live-coach');
test('provider ID accepts only the expected endpoint, never redirects or client URLs',()=>{
 assert.equal(callIdFromLocation('/v1/realtime/calls/rtc_fixture'), 'rtc_fixture');
 assert.equal(callIdFromLocation('https://api.openai.com/v1/realtime/calls/rtc_fixture'), 'rtc_fixture');
 for(const input of ['https://wrong.test/v1/realtime/calls/rtc_fixture','//api.openai.com/v1/realtime/calls/rtc_fixture','/v1/realtime/calls/rtc_fixture?x=1','/v1/realtime/calls/rtc_a/../rtc_fixture','/v1/realtime/calls/xxx','/v1/realtime/calls/rtc_%2f'])assert.equal(callIdFromLocation(input),null);
 assert.equal(monitoringURL('rtc_fixture'),'wss://api.openai.com/v1/realtime?call_id=rtc_fixture');
 assert.throws(()=>monitoringURL('https://outside.test'),/call ID/);
});
test('hangup is bounded and ambiguous or missing provider confirmations are not silent success',async()=>{
 const provider={name:'openai',key:'fixture-only'};
 let touched=0;
 let end=await hangupCoachCall(provider,'rtc_fixture',async (url,options)=>{
  touched++;assert.equal(url,'https://api.openai.com/v1/realtime/calls/rtc_fixture/hangup');
  assert.equal(options.method,'POST');assert.equal(options.redirect,'error');return new Response(null,{status:200});
 });
 assert.equal(end.status,'ended');assert.equal(touched,1);
 assert.equal((await hangupCoachCall(provider,'rtc_fixture',async()=>new Response(null,{status:404}))).status,'not_found');
 assert.equal((await hangupCoachCall(provider,'rtc_fixture',async()=>{throw Error('offline');})).status,'unknown');
 await assert.rejects(hangupCoachCall(provider,'outside',()=>{touched++;}),/scope/);
 assert.equal(touched,1);
});
test('existing browser SDP remains unchanged while a server observer can capture a provider handle',async()=>{
 const offer={sdp:'v=0\r\nm=audio 1\r\n'};
 const provider={name:'openai',key:'fixture-only'}, answer='v=0\r\nm=audio 2\r\n';
 let handle;
 const fetcher=async()=>new Response(answer,{headers:{Location:'/v1/realtime/calls/rtc_fixture'}});
 assert.equal(await startCoachCall(provider,offer,fetcher,{onProviderCall:observed=>{handle=observed;}}),answer);
 assert.equal(handle.id,'rtc_fixture');assert.ok(handle.model);
 assert.equal(await startCoachCall(provider,offer,async()=>new Response(answer)),answer);
 await assert.rejects(startCoachCall(provider,offer,async()=>new Response(answer),{onProviderCall:()=>{}}),/controllable call/);
});
