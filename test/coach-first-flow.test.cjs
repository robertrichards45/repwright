const assert=require('node:assert/strict'),vm=require('node:vm');
const source=require('node:fs').readFileSync(require.resolve('../public/app.js'),'utf8');
function bind(name,ctx){
 const i=source.indexOf('function '+name+'(');
 assert.ok(i>6);
 return ctx[name]=vm.runInNewContext('('+source.slice(source.slice(i-6,i)==='async '?i-6:i,source.indexOf('\n}',i)+2)+')',ctx);
}
const test=require('node:test');
test('review pauses an ordered edit batch and a failed edit stops dependent changes',async()=>{
 let pending=false, calls=0;
 const ctx={COACH_ACTION_QUEUE_MAX:128,coachToolQueue:null,coachChangeQuestion:null,
 pendingCoachChange:()=>pending,coachPost:async()=>{},window:{RWCoachUnifiedTools:{validateToolCall:(name,c)=>({ok:true,call:c})}},
 coachRunToolAction:async()=>{calls++;if(calls===1){pending=true;return {ok:true,pending:true}}return false},
 // Queue state the release's runner reads (no save in progress, nothing expired).
 coachWriteReconciling:()=>false,coachQueueExpired:()=>false,coachWriteOwner:null,coachRequestLog:null,coachChangeBusy:false,
 persistCoachToolQueue(){},coachFinishRequest(){},noteIncident(){},COACH_STEP_LABELS:{},coachQueueExpiryNotice:'',coachTalk:()=>[],coachSameCall:()=>false,coachAgreed:()=>false,coachWithConsent:c=>c,coachChangeHandlers:new Map(),COACH_PLAN_TOOLS:new Set(['plan_edit']),
 COACH_TOOL_NAMES:new Set(['plan_edit'])};
 bind('coachRunToolNext',ctx);
 await bind('coachRunToolActions',ctx)([{tool:'batch',calls:Array.from({length:3},()=>({tool:'plan_edit'}))}]);
 assert.equal(calls,1);assert.equal(ctx.coachToolQueue.rest.length,2);
 pending=false;await ctx.coachRunToolNext();assert.equal(calls,2);assert.equal(ctx.coachToolQueue,null);
});
test('lost read retries once without replaying a program write',async()=>{
 let writes=0,reads=0,stored;
 const ctx={planEditSaving:false,releaseUntouchedPlanDraft(){},editBuf:null,PROGS:{p:{id:'p'}},snapshot(){},
 RWDB:{programLockConflict:()=>false,compareAndPutProgram:async(id,before,next)=>{writes++;stored=next;return true},
 get:async()=>{if(++reads===1)throw Error('transient');return stored}}};
 const result=await bind('coachProgramWrite',ctx)('p','{"id":"p"}',[{weeks:[1]}],'edit');
 assert.equal(result.ok,true);assert.equal(reads,2);assert.equal(writes,1);assert.equal(ctx.PROGS.p.blocks[0].weeks[0],1);
});
test('history counts old work once without exposing old loads',()=>{
 const now=Date.now(),row={id:'x',start:now,exercises:[{name:'Curl',exId:'curl',kind:'strength',sets:[{done:true,w:10,u:'lb',r:8}]}]};
 const old={...row,id:'old',start:now-200*864e5};
 const ctx={SESS:[row,old,old],coachReportedWarning:()=>false,ymd:()=>''};
 const result=bind('coachHistoricalEvidence',ctx)('curl',now);
 const g=JSON.parse(result.split('\n').at(-1));
 assert.deepEqual(g.allTimeLoggedWork,{sessions:2,sets:2});assert.equal(g.observations.length,1);
});
