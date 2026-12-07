const test=require('node:test'),assert=require('node:assert/strict');
const {save,remove,normalize}=require('../public/gym-profiles');
const known=['db','bk','bn','bw'];
test('named gym presets use distinct names, normalized gear and immutable snapshots',()=>{
  const first=save(null,{id:'w',label:' Work   gym  ',equipment:['db','bn','db']},known);
  assert.deepEqual(first,[{id:'w',label:'Work gym',equipment:['bn','db']}]);
  assert.throws(()=>save(first,{id:'b',label:'work gym',equipment:[]},known),/different name/);
  const changed=save(first,{id:'w',label:'Work gym',equipment:[]},known);
  assert.deepEqual(changed[0].equipment,[]);
  assert.deepEqual(first[0].equipment,['bn','db']);
  assert.deepEqual(remove(changed,'w',known),[]);
});
test('unknown equipment, malformed stored values and oversized lists are rejected',()=>{
  assert.throws(()=>save(null,{id:'a',label:'Example',equipment:['unknown']},known),/recognize/);
  assert.throws(()=>save(null,{id:'a',label:'x'.repeat(41),equipment:[]},known),/40 characters/);
  assert.throws(()=>normalize({wrong:true},known),/could not be read/);
  const full=Array.from({length:12},(_,i)=>({id:'a'+i,label:'Gym '+i,equipment:['bk']}));
  assert.throws(()=>save(full,{id:'new',label:'New',equipment:[]},known),/up to 12/);
});

test('backup merge preserves local IDs and same-name presets and keeps capacity bounded',()=>{
  const {mergeBackup}=require('../public/gym-profiles');
  const local=[{id:'l',label:'Training room',equipment:['db']}];
  const incoming=[{id:'other',label:'training room',equipment:['bk']},{id:'new',label:'TRAVEL',equipment:['bn']},{id:'l',label:'Renamed room',equipment:['bk']}];
  const report=mergeBackup(local,incoming,known);
  assert.deepEqual(report,{next:[...local,incoming[1]],added:1,kept:2,full:0});
  assert.deepEqual(local,[{id:'l',label:'Training room',equipment:['db']}]);
  const packed=Array.from({length:12},(_,i)=>({id:'g'+i,label:'Gym '+i,equipment:['bk']}));
  assert.equal(mergeBackup(packed,[incoming[1]],known).full,1);
  assert.throws(()=>mergeBackup(local,[{...incoming[1],equipment:['wrong']}],known),/recognize/);
});
