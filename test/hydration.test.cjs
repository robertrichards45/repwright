const test=require("node:test"),assert=require("node:assert/strict");
const H=require("../public/hydration");
const D="2026-12-18";
test("adds, totals and undoes per day; defaults are labelled defaults",()=>{
  let s=H.add(null,D,500,"a",1);s=H.add(s,D,237,"b",2);
  assert.equal(H.total(s,D),737);assert.equal(H.total(s,"2026-12-17"),0);
  assert.equal(H.targetOf(s),H.DEFAULT_TARGET_ML);assert.equal(H.clean(s).targetMl,null);
  const r=H.undoLast(s,D);assert.equal(r.removed.id,"b");assert.equal(H.total(r.state,D),500);
  const empty=H.undoLast(H.undoLast(r.state,D).state,D);assert.equal(empty.removed,null);
  assert.deepEqual(H.clean(empty.state).days,{});
});
test("the same id is not counted twice",()=>{let s=H.add(null,D,500,"a",1);s=H.add(s,D,500,"a",1);assert.equal(H.total(s,D),500);});
test("rejects bad amounts, days and totals",()=>{
  assert.throws(()=>H.add(null,D,0,"a",1));assert.throws(()=>H.add(null,D,3500,"a",1));assert.throws(()=>H.add(null,"2026-02-30",200,"a",1));
  let s=null;for(let i=0;i<6;i++)s=H.add(s,D,3000,"x"+i,i);assert.throws(()=>H.add(s,D,3000,"y",9),/20 litres/);
});
test("targets and bottles",()=>{
  let s=H.setTarget(null,3000);assert.equal(H.targetOf(s),3000);assert.throws(()=>H.setTarget(s,100));
  assert.equal(H.targetOf(H.setTarget(s,null)),H.DEFAULT_TARGET_ML);
  s=H.setBottles(s,[355,355,750,1000,600,5000]);assert.deepEqual(H.bottlesOf(s),[355,750,1000,600]);
  assert.deepEqual(H.bottlesOf(H.setBottles(s,[])),H.DEFAULT_BOTTLES_ML);
});
test("units, history and merge",()=>{
  assert.equal(H.fmt(H.toMl(16,false),false),"16 fl oz");assert.equal(H.fmt(1500,true),"1.5 L");assert.equal(H.fmt(250,true),"250 ml");
  const s=H.add(H.add(null,"2026-12-16",500,"a",1),D,250,"b",2);
  assert.deepEqual(H.history(s,D,3).map(h=>h.ml),[500,0,250]);
  const m=H.merge(H.setTarget(H.add(null,D,250,"b",2),2500),H.add(H.add(null,D,250,"b",2),D,300,"c",3));
  assert.equal(H.total(m,D),550);assert.equal(m.targetMl,2500);
});
test("old days are pruned after about 13 months",()=>{
  let s=H.add(null,"2025-01-01",200,"old",1);s=H.add(s,D,200,"new",2);assert.equal(H.total(s,"2025-01-01"),0);
});
