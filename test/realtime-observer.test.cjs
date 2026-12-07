'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createRealtimeObserver}=require('../realtime-observer');
const usage={input_tokens:7,output_tokens:6,total_tokens:13,input_token_details:{audio_tokens:7,cached_tokens:0},output_token_details:{audio_tokens:6}};
function e(id,data=usage,status='completed'){
 return JSON.stringify({type:'response.done',response:{id,status,usage:data,output:[{transcript:'private speech never retained'}]}});
}
test('trusted voice observer counts complete or interrupted provider usage once and never retains speech',async()=>{
 const rows=[];
 const o=createRealtimeObserver({session:'fixture-session',model:'gpt-realtime-2.1-mini',onReceipt:r=>rows.push(r)});
 assert.deepEqual(await o.consume(e('response-1',usage,'cancelled')),{status:'recorded'});
 assert.deepEqual(await o.consume(e('response-1',usage,'cancelled')),{status:'duplicate'});
 assert.deepEqual(await o.consume(e('response-2')),{status:'recorded'});
 assert.equal(rows.length,2);
 assert.equal(rows[0].status,'cancelled');
 assert.ok(!JSON.stringify(rows).includes('private speech'));
 assert.deepEqual(await o.finish({providerEnded:true,completeCapture:true}),{session:'fixture-session',model:'gpt-realtime-2.1-mini',responses:2,unknownReceipts:0,recordedNanos:380000,usageComplete:true});
});
test('unknown meters, conflicts, capacity and transport loss cannot claim complete costs',async()=>{
 const o=createRealtimeObserver({session:'fixture-session',model:'gpt-realtime-1.5',onReceipt:()=>{},maxResponses:1});
 assert.equal((await o.consume(e('response-1',null,'incomplete'))).status,'recorded');
 assert.equal((await o.consume(e('response-1'))).status,'conflicting_receipt');
 assert.equal((await o.consume(e('response-2'))).status,'capacity');
 const s=await o.finish();
 assert.equal(s.unknownReceipts,1);assert.equal(s.usageComplete,false);assert.equal(s.responses,1);
 assert.equal((await o.consume(e('response-3'))).status,'closed');
});
test('a metering sink outage is observable even when the provider supplied billed usage',async()=>{
 const o=createRealtimeObserver({session:'fixture-session',model:'gpt-realtime-1.5',onReceipt:()=>{throw Error('disk unavailable');}});
 assert.equal((await o.consume(e('response-1'))).status,'sink_unavailable');
 assert.equal((await o.finish({providerEnded:true,completeCapture:true})).usageComplete,false);
});
