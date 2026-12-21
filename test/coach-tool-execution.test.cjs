const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const app=fs.readFileSync(require('node:path').join(__dirname,'../public/app.js'),'utf8');
function harness(perform){
  const source=app.slice(app.indexOf('let coachToolQueue=null;'), app.indexOf('// Hybrid model routing'));
  const ctx=vm.createContext({Date,pendingCoachChange:()=>ctx.review,coachChangeQuestion:null,
    coachRunCommand:async text=>{await perform(text,ctx);return {ok:true};}});
  vm.runInContext(source+'\nfunction stopQueued(){coachToolQueue=null;}\nfunction queued(){return coachToolQueue?.rest.length??0;}',ctx);
  return ctx;
}
const command=text=>({tool:'command',text});
test('model actions wait for an auto-saved change receipt before running the next action',async()=>{
  const calls=[], ctx=harness(async(text,runner)=>{
    calls.push('start '+text);
    if(text==='first')await runner.coachRunToolNext();
    calls.push('finish '+text);
  });
  await ctx.coachRunToolActions([command('first'),command('second')]);
  assert.deepEqual(calls,['start first','finish first','start second','finish second']);
});
test('an interrupted tool queue cannot run its next action after the in-flight write resolves',async()=>{
  const calls=[], ctx=harness(async(text,runner)=>{calls.push(text);runner.stopQueued();});
  await ctx.coachRunToolActions([command('first'),command('stale')]);
  assert.deepEqual(calls,['first']);
});
test('the next action waits for a pending review and resumes once on approval',async()=>{
  const calls=[], ctx=harness(async(text,runner)=>{calls.push(text);if(text==='first')runner.review=true;});
  await ctx.coachRunToolActions([command('first'),command('next')]);
  assert.deepEqual(calls,['first']);assert.equal(ctx.queued(),1);
  ctx.review=false;await ctx.coachRunToolNext();await ctx.coachRunToolNext();
  assert.deepEqual(calls,['first','next']);assert.equal(ctx.queued(),0);
});

function readHarness(input) {
  const start=app.indexOf('async function coachReadTools(');
  const source=app.slice(start, app.indexOf('async function coachToolFoodLog(',start));
  return vm.createContext(input);
}
test('read tools start together, keep provider context ordered, and isolate a failed read',async()=>{
  const started=[];
  let finish;
  const ctx=readHarness({COACH_READS:{one:()=>{started.push('one');return new Promise(resolve=>{finish=resolve;});},
    two:()=>{started.push('two');throw Error('private store failure');}}});
  vm.runInContext(app.slice(app.indexOf('async function coachReadTools('),app.indexOf('async function coachToolFoodLog(')),ctx);
  const pending=ctx.coachReadTools([{tool:'read',name:'one'},{tool:'read',name:'two'}]);
  assert.deepEqual(started,['one','two']);finish({count:1});
  const result=await pending;
  assert.match(result,/^one\(\{\}\): \{"count":1\}\ntwo\(\{\}\): \{"error":"couldn't read that"\}$/);
});
test('a completed on-device receipt takes no timer delay; unknown commands are not re-sent',async()=>{
  const ctx=readHarness({CHAT:[],coachReplay:false,coachBusy:false,coachToolRun:null,setTimeout:()=>{throw Error('unexpected delay');},
    document:{querySelector:()=>null}});
  ctx.askUnwatched=async words=>{
    if(words==='local')ctx.CHAT.push({role:'assistant',content:'Saved.'});
    else ctx.coachToolRun.cloud=true;
  };
  vm.runInContext(app.slice(app.indexOf('async function coachReadTools('),app.indexOf('async function coachToolFoodLog(')),ctx);
  assert.equal((await ctx.coachRunCommand('local')).ok,true);
  assert.equal((await ctx.coachRunCommand('unknown')).ok,false);
  assert.equal(ctx.coachToolRun,null);
});
test('a cleared conversation cannot receive the old command reply',async()=>{
  const ctx=readHarness({CHAT:[],coachReplay:false,coachBusy:false,coachToolRun:null,setTimeout:()=>{throw Error('unexpected delay');},
    document:{querySelector:()=>null}});
  ctx.askUnwatched=async()=>{ctx.CHAT=[];};
  vm.runInContext(app.slice(app.indexOf('async function coachReadTools('),app.indexOf('async function coachToolFoodLog(')),ctx);
  assert.equal((await ctx.coachRunCommand('old')).abandoned,true);
});

test('courtesy never authorizes a Coach write but explicit conversational approvals still work',()=>{
  const guided=require('../public/guided-coach.js');
  const ctx=vm.createContext();
  vm.runInContext(app.slice(app.indexOf('function coachReviewCourtesy('),app.indexOf('function recentRestNoWriteReply(')),ctx);
  for(const text of ['thanks','thank you','ok thanks','great','perfect','cool thanks coach','got it','please'])
    assert.equal(ctx.coachApprovalDirection(text,guided.parse(text)),null,text);
  for(const text of ['yes','yes please','yes thanks','sounds good','ok do it','go ahead'])
    assert.equal(ctx.coachApprovalDirection(text,guided.parse(text)),'confirm',text);
  for(const text of ['no thanks','cancel','not now'])
    assert.equal(ctx.coachApprovalDirection(text,guided.parse(text)),'cancel',text);
});

test('askCloudCoach passes unifiedTools on initial and follow-up turns',()=>{
  const start=app.indexOf('async function askCloudCoach(q)');
  const fnBody=app.slice(start, start+4500);
  const matches=fnBody.match(/unifiedTools:\s*true/g)||[];
  assert.ok(matches.length>=3, `expected unifiedTools:true on initial, read-followup, and retry turns, found ${matches.length}`);
});
