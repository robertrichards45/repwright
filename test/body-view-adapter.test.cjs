const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const B=require('../public/body-measurements');
const app=fs.readFileSync(require('node:path').join(__dirname,'../public/app.js'),'utf8');
const adapter=app.match(/\/\/ Existing Body screen adapter[\s\S]*?(?=\/\* ---- Connections ---- \*\/)/)[0];
function setup(){
  const S={body:[{date:'2026-12-07',weight:210,waist:42}],settings:{bodyOn:true},profile:{weightLb:210}};
  let persisted=structuredClone(S),failure=false,form={date:'2026-12-07',entries:{bodyFatPct:{value:'23',unit:'%',method:'bia'}},weightUnit:'lb',lengthUnit:'in'},message,undo,renders=0;
  const RWDB={compareAndPutBody:async(expected,next,opts)=>{if(failure)throw Error('write failed');if(JSON.stringify(persisted.body)!==expected)return {saved:false};persisted.body=structuredClone(next);Object.assign(persisted.settings,opts.settings||{});const weightChanged=Object.hasOwn(opts,'weight')&&(!Object.hasOwn(opts,'expectedWeight')||persisted.profile.weightLb===opts.expectedWeight);if(weightChanged)persisted.profile.weightLb=opts.weight;return {saved:true,weightChanged,weight:persisted.profile.weightLb}}};
  const button={};let dialog;
  const context={esc:String,sheet:html=>(dialog={html,isConnected:true}),closeSheet:()=>dialog.isConnected=false,$:()=>button,S,RWBody:{...B,readForm:()=>form},RWDB,document:{},VIEWS:{},route:()=> 'body',ymd:()=> '2026-12-07',render:()=>renders++,toast:(m,u)=>{message=m;undo=u},warnSave:()=>{message='failed'}};
  vm.createContext(context);vm.runInContext(adapter,context);
  return {S,context,persisted:()=>persisted,fail:()=>failure=true,form:f=>form=f,message:()=>message,undo:()=>undo(),renders:()=>renders,review:(index,day)=>context.reviewBodyDayDeletion({isConnected:true,dataset:{i:String(index),day}}),confirm:()=>button.onclick(),dialog:()=>dialog};
}
test('save commits partial readings before acknowledgement and undo preserves other fields',async()=>{const f=setup();await f.context.saveBodyForm();assert.equal(f.message(),'Measurements saved');assert.equal(f.S.body[0].bodyFatPct,23);assert.equal(f.persisted().body[0].weight,210);assert.equal(f.persisted().body[0].waist,42);await f.undo();assert.equal(f.persisted().body[0].bodyFatPct,undefined);assert.equal(f.persisted().body[0].waist,42);});
test('failed save does not change state or rerender draft',async()=>{const f=setup();f.fail();await f.context.saveBodyForm();assert.equal(f.message(),'failed');assert.equal(f.S.body[0].bodyFatPct,undefined);assert.equal(f.renders(),0);});
test('stale body and undo conflicts cannot overwrite newer persisted measurements',async()=>{const f=setup();f.persisted().body[0].neck=16;await f.context.saveBodyForm();assert.match(f.message(),/another tab/);assert.equal(f.persisted().body[0].neck,16);assert.equal(f.S.body[0].bodyFatPct,undefined);});
test('delete and undo restore original row; backdating does not overwrite current profile weight',async()=>{const f=setup();f.form({date:'2026-12-01',entries:{weight:{value:215,unit:'lb'}},weightUnit:'lb',lengthUnit:'in'});await f.context.saveBodyForm();assert.equal(f.persisted().profile.weightLb,210);f.review(0,"2026-12-07");assert.equal(f.S.body.length,2);assert.match(f.dialog().html,/2026-12-07/);await f.confirm();assert.equal(f.S.body.length,1);await f.undo();assert.equal(f.S.body.length,2);assert.equal(f.S.body[0].waist,42);});

test('review refuses stale row identity and a peer update during confirmation',async()=>{const f=setup();f.review(0,'2026-12-01');assert.equal(f.dialog(),undefined);f.review(0,'2026-12-07');f.persisted().body[0].neck=16;await f.confirm();assert.match(f.message(),/another tab/);assert.equal(f.persisted().body[0].neck,16);assert.equal(f.S.body.length,1);});
