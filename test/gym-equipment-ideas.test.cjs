const test=require('node:test'), assert=require('node:assert/strict');
const {parse}=require('../public/gym-equipment-ideas');
test('gym photo suggestions only accept unique known visible equipment IDs',()=>{
  assert.deepEqual(parse({visible:['db','db','bn','bw','brand-x','__proto__',{},5]},['bn','db','bw']),['bn','db']);
  assert.deepEqual(parse({visible:[]},['bn','db']),[]);
  assert.throws(()=>parse({visible:Array(101).fill('db')},['db']),/read a list/);
  assert.throws(()=>parse({visible:'db'},['db']),/read a list/);
});
