'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {observedUsage,estimate,scenario}=require('../realtime-cost');
const raw={input_tokens:100,output_tokens:40,total_tokens:140,
  input_token_details:{text_tokens:40,audio_tokens:60,cached_tokens:28,cached_tokens_details:{text_tokens:8,audio_tokens:20}},
  output_token_details:{text_tokens:10,audio_tokens:30}};
test('provider Realtime usage distinguishes cached text and audio and never double charges',()=>{
 const u=observedUsage({...raw,transcript:'not kept',unknown:'not kept'});
 assert.deepEqual(u,{input:{text:40,audio:60,image:0},cached:{text:8,audio:20,image:0},output:{text:10,audio:30,image:0}});
 assert.deepEqual(estimate('gpt-realtime-1.5',u),{nanos:3499200,microsRoundedUp:3500,usd:.0034992});
 assert.deepEqual(estimate('gpt-realtime-2.1-mini',u),{nanos:1049680,microsRoundedUp:1050,usd:.00104968});
 assert.equal(estimate('unknown',u),null);
});
test('incomplete, contradictory and unsupported receipts are never costed as zero',()=>{
 for(const x of [{...raw,input_tokens:99},
  {...raw,input_token_details:{...raw.input_token_details,cached_tokens_details:null}},
  {...raw,input_token_details:{...raw.input_token_details,cached_tokens:100}},
  {...raw,input_token_details:{...raw.input_token_details,cached_tokens_details:{text_tokens:28,audio_tokens:-3}}},
  {...raw,output_token_details:{text_tokens:20}}])assert.equal(observedUsage(x),null);
 assert.ok(observedUsage({...raw,input_token_details:{...raw.input_token_details,cached_tokens:0,cached_tokens_details:null}}));
});
test('all planned scenarios are synthetic and fewer eligible paid calls reduce modeled costs',()=>{
 for(const minutes of [15,30,60,180,360]){
  const base=scenario(minutes,{model:'gpt-realtime-1.5'});
  const same=scenario(minutes,{model:'gpt-realtime-2.1-mini'});
  const hybrid=scenario(minutes,{model:'gpt-realtime-2.1-mini',localShare:.35,contextTokens:450,historyTurns:10});
  assert.equal(base.modeledPaidResponses,minutes*2);
  assert.equal(hybrid.modeledPaidResponses,Math.round(minutes*2*.65));
  assert.ok(hybrid.estimatedUsd<same.estimatedUsd&&same.estimatedUsd<base.estimatedUsd);
 }
 assert.throws(()=>scenario(60,{model:'gpt-realtime-1.5',localShare:NaN}),/assumptions/);
});
