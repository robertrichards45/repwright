const assert=require('node:assert/strict')
const {planExerciseMove}=require('../public/coach-actions.js')
const item={exId:'curl',kind:'accessory',sets:3,reps:8,load:20}
const p={weeksTotal:2,blocks:[{weeks:[1,2],days:[{dow:1,name:'Upper',items:[{kind:'main',exId:'press'},item]}]}]}
const run=(scope,from=1)=>planExerciseMove(p,{scope,from,to:4,week:1,currentWeek:1,exId:'curl'},[{id:'curl',n:'Curl'}])
const result=run('week')
assert.deepEqual(result.next.blocks[0].days[1].items,[item])
assert.equal(result.next.blocks[0].days[0].items.length,1)
assert.deepEqual(result.next.blocks[1].days,p.blocks[0].days)
assert.equal(run('program').reason,'noday')
assert.ok(run('week',2).invalid)
assert.equal(p.blocks[0].days.length,1)
