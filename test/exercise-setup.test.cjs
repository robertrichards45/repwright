// RW-P54.04: the person's own smallest weight jump sizes increases and decreases.
const test = require("node:test"), assert = require("node:assert");
const G = require("../public/guided-coach.js");
test("default jumps are unchanged without a custom step", () => {
  assert.deepStrictEqual(G.loadProposal({w:"135", r:"8", u:"lb"}, true, null), {weight:140, unit:"lb", step:5});
  assert.deepStrictEqual(G.loadProposal({w:"60", r:"8", u:"kg"}, true, null), {weight:62.5, unit:"kg", step:2.5});
});
test("a custom jump is used for increases and decreases", () => {
  assert.deepStrictEqual(G.loadProposal({w:"50", r:"12", u:"lb"}, true, null, 2.5), {weight:52.5, unit:"lb", step:2.5});
  assert.deepStrictEqual(G.loadProposal({w:"100", r:"5", u:"lb"}, false, null, 15), {weight:85, unit:"lb", step:15});
  assert.deepStrictEqual(G.loadProposal({w:"20", r:"10", u:"kg"}, true, null, 1), {weight:21, unit:"kg", step:1});
});
test("a custom jump larger than 20% of the load is not suggested; effort rules still apply", () => {
  assert.strictEqual(G.loadProposal({w:"40", r:"10", u:"lb"}, true, null, 10), null);
  assert.strictEqual(G.loadProposal({w:"100", r:"10", u:"lb", rpe:"9"}, true, null, 2.5), null);
  assert.deepStrictEqual(G.loadProposal({w:"100", r:"10", u:"lb"}, true, null, 0), G.loadProposal({w:"100", r:"10", u:"lb"}, true, null));
});

test("invalid load evidence never becomes a Coach weight suggestion", () => {
 const set={w:"100",r:"8",u:"lb"};
 for(const patch of [{w:Infinity},{w:true},{w:"1e2"},{r:Infinity},{r:true},{r:"8.5"},{r:"0"},{r:NaN}])
   assert.strictEqual(G.loadProposal({...set,...patch},true,null),null);
 for(const rpe of ["not recorded",true,-1,11,0,NaN])
   assert.strictEqual(G.loadProposal({...set,rpe},true,null),null);
 for(const step of [Infinity,true,"bad",-1])
   assert.strictEqual(G.loadProposal(set,true,null,step),null);
 assert.strictEqual(G.loadProposal(set,"false",null),null);
 assert.deepStrictEqual(G.loadProposal({...set,rpe:"7.5"},true,null,2.5),{weight:102.5,unit:"lb",step:2.5});
});
test("rounding never suggests an unchanged or out-of-bound load", () => {
 const set={w:100,r:8,u:"lb"};
 for(const easy of [true,false]){
   assert.strictEqual(G.loadProposal(set,easy,null,0.001),null);
   assert.strictEqual(G.loadProposal({...set,w:Number.MAX_VALUE},easy,null),null);
 }
 assert.deepStrictEqual(G.loadProposal(set,true,null,0.01),{weight:100.01,unit:"lb",step:0.01});
});
