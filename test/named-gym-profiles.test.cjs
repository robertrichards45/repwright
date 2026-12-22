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

test("remembered equipment limits are exact to exercise, gym and load convention",()=>{
  const G=require("../public/gym-profiles");
  const gear=["db","bb"], home={id:"home",label:"Home",equipment:["db"]},away={id:"away",label:"Away",equipment:["bb"]};
  const entry={exerciseId:"dumbbell-curl",basis:"each",weight:35,unit:"lb"};
  const rows=G.rememberLoadLimit([home,away],"home",entry,gear);
  assert.deepEqual(G.loadLimit(rows[0],"dumbbell-curl","each"),entry);
  assert.equal(G.loadLimit(rows[0],"dumbbell-curl","total"),null);
  assert.equal(G.loadLimit(rows[1],"dumbbell-curl","each"),null);
  assert.deepEqual(G.save(rows,{...home,label:"Usual gym"},gear)[0].loadLimits,[entry]);
  assert.deepEqual(G.mergeBackup([],rows,gear).next[0].loadLimits,[entry]);
  assert.deepEqual(G.mergeBackup(rows,[{...home,loadLimits:[{...entry,weight:45}]}],gear).next[0].loadLimits,[entry]);
  assert.throws(()=>G.rememberLoadLimit(rows,"nowhere",entry,gear));
  assert.throws(()=>G.rememberLoadLimit(rows,"home",{...entry,unit:"stone"},gear));
  assert.deepEqual(G.forgetLoadLimit(rows,"home","dumbbell-curl","each",gear),[home,away]);
});

test('a saved gym keeps validated heaviest weights and applies them only to matching single-tool exercises',()=>{
  const {maxLoad,rememberLoadLimit,mergeBackup}=require('../public/gym-profiles');
  const gear=['db','bb','kb','bn','rk','sm','bw'];
  const rows=save(null,{id:'g',label:'Garage',equipment:['db','bb','rk'],maxLoads:{db:50,bb:315.257,unit:'lb'}},gear);
  assert.deepEqual(rows[0].maxLoads,{db:50,bb:315.26,unit:'lb'});
  // Updating without naming maxLoads keeps them; naming null clears them.
  assert.deepEqual(save(rows,{id:'g',label:'Garage',equipment:['db']},gear)[0].maxLoads,{db:50,bb:315.26,unit:'lb'});
  assert.equal(save(rows,{id:'g',label:'Garage',equipment:['db'],maxLoads:null},gear)[0].maxLoads,undefined);
  // Per-exercise limits and backups carry the maximums along.
  assert.deepEqual(rememberLoadLimit(rows,'g',{exerciseId:'x',basis:'',weight:40,unit:'lb'},gear)[0].maxLoads,rows[0].maxLoads);
  assert.deepEqual(mergeBackup([],rows,gear).next[0].maxLoads,rows[0].maxLoads);
  for(const bad of [{db:50},{db:50,unit:'st'},{db:-1,unit:'lb'},{db:301,unit:'lb'},{kb:'x',unit:'kg'},[1]])
    assert.throws(()=>save(null,{id:'b',label:'Bad',equipment:[],maxLoads:bad},gear),/maximum weights/);
  const gym=rows[0];
  assert.deepEqual(maxLoad(gym,'db+bn','each'),{tool:'db',weight:50,unit:'lb',basis:'each'});
  assert.deepEqual(maxLoad(gym,'db','total'),{tool:'db',weight:100,unit:'lb',basis:'total'});
  assert.deepEqual(maxLoad(gym,'bb+rk|sm','total'),{tool:'bb',weight:315.26,unit:'lb',basis:'total'});
  assert.equal(maxLoad(gym,'sm|bb+rk',''),null);       // first option is the Smith machine
  assert.equal(maxLoad(gym,'kb',''),null);             // no kettlebell maximum saved
  assert.equal(maxLoad(gym,'bb+db',''),null);          // ambiguous tool
  assert.equal(maxLoad({...gym,maxLoads:undefined},'db',''),null);
});
