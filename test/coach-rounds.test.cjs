"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {cases,groups,source,replay,instructions,voice}=require("../scripts/coach-review.cjs");
test("all 36 brain rows have conversation rounds with a follow-up, distinct profiles and bounded batches",()=>{
  const covered=new Set(cases.flatMap(x=>x.rows));
  for(let row=1;row<=36;row++)assert.ok(covered.has(row),"row "+row);
  assert.deepEqual(groups.flat(),cases.map(c=>c.id));
  assert.ok(cases.every(c=>c.turns.length>=2));
  assert.equal(new Set(voice).size,5);
  for(const [i,g] of groups.entries()){
    assert.ok(cases.filter(c=>g.includes(c.id)).reduce((n,c)=>n+c.turns.length,0)<=7);
    assert.match(source(i),/redirect:"error"/);
    assert.ok(instructions().startsWith(instructions(true)));
  }
});
test("replay carries the real preceding answer and resets context between athletes",async()=>{
  const sent=[],rows=[];
  const count=await replay(cases.slice(0,2),instructions(),async body=>{
    sent.push(JSON.parse(body));return Response.json({text:"Answer "+sent.length});
  },x=>rows.push(x));
  assert.equal(count,4);assert.equal(rows.length,4);
  assert.equal(sent[1].messages[1].content,"Answer 1");
  assert.equal(sent[2].messages.length,1);
  assert.equal(sent[3].messages[1].content,"Answer 3");
  assert.ok(!sent[2].system.includes(cases[0].profile));
});
test("a failed answer is visible and cannot fabricate a follow-up, authentication or cost stops all later calls",async()=>{
  for(const code of [502,429,403,402,401]){
    const rows=[];
    await assert.rejects(replay(cases.slice(0,2),instructions(),async()=>Response.json({},{status:code}),r=>rows.push(r)));
    assert.equal(rows.length,code===502?2:1);
    assert.match(rows[0][2],new RegExp("HTTP "+code));
  }
});
