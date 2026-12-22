const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const {parse, parseWithDetails, followUpQuestions, scanRequest, maxLoadsFrom}=require('../public/gym-equipment-ideas');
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
  // Follow-up maximums are kept with the chosen saved gym (not an unused setting).
  assert.ok(appSrc.includes('RWNamedGyms.save(raw,{...gym,maxLoads},known)'));
  assert.ok(!appSrc.includes('S.settings.gymCaps'));
});
test('every gym scan asks for the fields parseWithDetails reads, with only known labels and no extra request keys',()=>{
  const req=scanRequest({db:'Dumbbells',bn:'Adjustable bench',bw:'Bodyweight only'},['AAAA','BBBB']);
  assert.deepEqual(Object.keys(req).sort(),['images','maxTokens','prompt','system','task']);
  assert.equal(req.task,'json');
  assert.deepEqual(req.images,['AAAA','BBBB']);
  for(const field of ['"visible"','"maybe"','"environment"','"capacities"','"dbMax"','"kbMax"','"bbMax"','"unit"'])assert.ok(req.prompt.includes(field),field);
  assert.ok(req.prompt.includes('"db":"Dumbbells"')&&req.prompt.includes('"bn":"Adjustable bench"'));
  assert.ok(!req.prompt.includes('Bodyweight only'));
  assert.match(req.system,/untrusted/);
  assert.match(req.system,/Do not identify or describe people/);
  assert.throws(()=>scanRequest({db:'Dumbbells'},[]),/one to eight/);
  assert.throws(()=>scanRequest({db:'Dumbbells'},Array(9).fill('A')),/one to eight/);
  // A typical model reply round-trips through the parser.
  const out=parseWithDetails({visible:['db','bn','rk'],environment:'Garage',capacities:{dbMax:'52.5',bbMax:405,unit:'lb'}},['db','bn','rk','bw']);
  assert.deepEqual(out,{visible:['bn','db','rk'],maybe:[],environment:'garage',capacities:{dbMax:53,bbMax:405,unit:'lb'},followUps:[]});
  // "Maybe" items (walk-through scan follow-up questions): known ids only, never one already seen, at most six.
  assert.deepEqual(parseWithDetails({visible:['db'],maybe:['sm','db','zz','bw','cb',7]},['db','sm','cb','bw']).maybe,['sm','cb']);
  assert.equal(parseWithDetails({visible:[],maybe:['a','b','c','d','e','f','g']},['a','b','c','d','e','f','g']).maybe.length,6);
});
test('maximum weights become a saved gym record only when valid and in a stated unit',()=>{
  assert.deepEqual(maxLoadsFrom({dbMax:'50',kbMax:0,bbMax:2000},'lb'),{db:50,unit:'lb'});
  assert.deepEqual(maxLoadsFrom({dbMax:22.5,kbMax:24,bbMax:140},'kg'),{db:22.5,kb:24,bb:140,unit:'kg'});
  assert.equal(maxLoadsFrom({dbMax:50},'stone'),null);
  assert.equal(maxLoadsFrom({},'lb'),null);
});
