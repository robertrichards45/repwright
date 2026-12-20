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
