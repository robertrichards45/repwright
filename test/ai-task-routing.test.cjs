'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAiRouting}=require('../ai-task-routing');
const {requestCompletion}=require('../ai-provider');
const base={name:'openai',model:'owner-configured-model',key:'fixture'};
const messages=Array.from({length:14},(_,i)=>({role:i%2?'assistant':'user',content:'msg '+i+' '+('x'.repeat(1600))}));
messages[13]={role:'user',content:'this exact new question must survive'};
const opt={messages,system:'stable coach directions',maxTokens:1500};
test('routing defaults off; only explicit server features select qualified staged models',()=>{
  assert.equal(createAiRouting({}).forTask(base,'dialogue',opt).provider,base);
  assert.equal(createAiRouting({RW_AI_TEXT_ROUTING:'typo'}).invalid,true);
  const r=createAiRouting({RW_AI_TEXT_ROUTING:'balanced-preview'});
  assert.equal(r.forTask(base,'vision',opt).provider,base);
  assert.equal(r.forTask(base,'workout-screenshot',opt).options,opt);
  assert.equal(r.forTask(base,'input-training-plan-gpt-99',opt).provider,base);
  const plan=r.forTask(base,'training-plan',opt);
  assert.equal(plan.provider.model,'gpt-5-mini');
  assert.equal(plan.provider.reasoningEffort,'low');
  const other={name:'anthropic',model:'abc'};
  assert.equal(r.forTask(other,'dialogue',opt).provider,other);
  assert.equal(r.forTask(base,'dialogue',opt).provider,base);
  assert.equal(r.forTask(base,'dialogue',opt).options,opt);
  const simple=messages.slice();
  simple[simple.length-1]={role:'user',content:'What does RPE mean?'};
  const active=r.forTask(base,'dialogue',{...opt,messages:simple});
  assert.equal(active.provider.model,'gpt-4.1-mini');
  assert.equal(active.options.messages[0].role,'user');
  assert.equal(active.options.messages.at(-1).content,simple.at(-1).content);
  assert.ok(active.options.messages.length>=8&&active.options.messages.length<messages.length);
  assert.equal(active.options.system,opt.system);
  assert.equal(base.model,'owner-configured-model');
});
test('only the planned Responses model receives a compatible reasoning parameter',async()=>{
  const plan=createAiRouting({RW_AI_TEXT_ROUTING:'balanced-preview'}).forTask(base,'training-plan',opt);
  await requestCompletion(plan.provider,{...plan.options,json:true},async(_url,req)=>{
    const b=JSON.parse(req.body);
    assert.deepEqual(b.reasoning,{effort:'low'});
    assert.equal(b.model,'gpt-5-mini');
    assert.equal(b.store,false);
    assert.deepEqual(b.text,{format:{type:'json_object'}});
    return new Response(JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{}'}]}]}));
  });
});

test('only standalone definitions qualify for lower-cost dialogue; personalized or ambiguous requests stay on baseline',()=>{
  const r=createAiRouting({RW_AI_TEXT_ROUTING:'balanced-preview'});
  const model=(role,content)=>r.forTask(base,'dialogue',{...opt,messages:[{role,content}]}).provider.model;
  for(const question of ['What does EMOM stand for?','What is a warm-up set?','What’s progressive overload?','Define RIR'])
    assert.equal(model('user',question),'gpt-4.1-mini',question);
  for(const question of ['What does it mean?','What does RPE mean for me with shoulder pain?',
      'What is a deload? I’m fatigued and need a new plan.','What routine should I run in the next six months?',
      'What does 21% body fat mean for my training?','Can you analyze my nutrition?','Explain the move you suggested.'])
    assert.equal(model('user',question),base.model,question);
  assert.equal(model('assistant','What does RPE mean?'),base.model);
});
