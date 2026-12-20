const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const {parse, parseWithDetails, followUpQuestions}=require('../public/gym-equipment-ideas');
test('gym photo suggestions only accept unique known visible equipment IDs',()=>{
  assert.deepEqual(parse({visible:['db','db','bn','bw','brand-x','__proto__',{},5]},['bn','db','bw']),['bn','db']);
  assert.deepEqual(parse({visible:[]},['bn','db']),[]);
  assert.throws(()=>parse({visible:Array(101).fill('db')},['db']),/read a list/);
  assert.throws(()=>parse({visible:'db'},['db']),/read a list/);
});
test('parseWithDetails extracts environment, bounded capacities, and conversational follow-up questions',()=>{
  const out=parseWithDetails({visible:['db','kb','bb'], environment:'hotel', capacities:{dbMax:50, kbMax:9999, unit:'lb'}},['db','kb','bb']);
  assert.deepEqual(out.visible,['bb','db','kb']);
  assert.equal(out.environment,'hotel');
  assert.deepEqual(out.capacities,{dbMax:50, unit:'lb'});
  assert.equal(out.followUps.length,2);
  assert.ok(out.followUps.some(f=>f.key==='kbMax')&&out.followUps.some(f=>f.key==='bbMax'));
  const appSrc=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
  assert.ok(appSrc.includes('selected.length>6'));
  assert.ok(appSrc.includes('S.settings.gymCaps'));
});
