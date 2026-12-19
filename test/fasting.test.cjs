const test=require("node:test"),assert=require("node:assert/strict");
const F=require("../public/fasting");
const H=3600e3,t0=Date.parse("2026-12-18T22:00:00-05:00");
test("a 16:8 fast across midnight runs on timestamps and records what actually happened",()=>{
  let s=F.start(null,t0,16,"16:8");
  let st=F.status(s,t0+10*H);assert.equal(st.active,true);assert.equal(F.clock(st.elapsedMs),"10:00");assert.equal(st.reached,false);
  assert.equal(st.endsAt,t0+16*H);
  st=F.status(s,t0+17*H);assert.equal(st.reached,true);assert.equal(st.pct,1);
  const r=F.stop(s,t0+17*H);assert.equal(r.ended.end-r.ended.start,17*H);
  const after=F.status(r.state,t0+19*H);assert.equal(after.active,false);assert.equal(F.clock(after.sinceLastMs),"2:00");
  assert.equal(F.recent(r.state)[0].reached,true);
});
test("safeguards: one fast at a time, 1 to 36 hours, ending is always possible",()=>{
  const s=F.start(null,t0,12);
  assert.throws(()=>F.start(s,t0,12),/already running/);
  assert.throws(()=>F.start(null,t0,40),/1 to 36/);assert.throws(()=>F.start(null,t0,0.5));
  assert.equal(F.stop(null,t0).ended,null);
  const early=F.stop(s,t0+H);assert.equal(F.recent(early.state)[0].reached,false);
});
test("corrupt records are ignored; merge keeps both histories",()=>{
  assert.deepEqual(F.clean({v:1,active:{start:"x",hours:16},history:[{start:5,end:1,hours:16}]}),{v:1,active:null,history:[]});
  const a=F.stop(F.start(null,t0,12),t0+12*H).state,b=F.stop(F.start(null,t0+24*H,14),t0+38*H).state;
  assert.equal(F.merge(a,b).history.length,2);assert.equal(F.merge(a,a).history.length,1);
});
