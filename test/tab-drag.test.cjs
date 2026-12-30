const assert = require("node:assert/strict");
const test = require("node:test");
const src = require("node:fs").readFileSync("public/app.js","utf8");
const logic = src.slice(src.indexOf("function bindTabDrag("),src.indexOf("function openTabsCustomizer("));
for(const vertical of [false,true]) test(vertical?"editor drag":"bar drag",async()=>{
  const S={settings:{tabs:["train","fuel","history"]}};
  let saves=0, fail=false;
  const [bind,commit]=Function("chosenTabs","S","saveState","warnSave","render",logic+";return [bindTabDrag,saveDraggedTabs]")(
    ()=>S.settings.tabs.slice(),S,async()=>{if(fail)throw Error();saves++},()=>{},()=>{});
  const handlers={};
  const rows=S.settings.tabs.map((key,i)=>({style:{cssText:""},isConnected:true,hash:"#"+key,dataset:{tabRow:key},closest(){return this},
    getBoundingClientRect:()=>({left:i*60,top:i*60,width:60,height:60}),setPointerCapture(){},hasPointerCapture:()=>false}));
  const root={isConnected:true,querySelectorAll:()=>rows,addEventListener:(type,fn)=>handlers[type]=fn};
  bind(root,vertical,commit);
  async function drag(end,pointerType="mouse"){
    const e={isPrimary:true,target:rows[0],button:0,pointerId:1,pointerType,clientX:0,clientY:0};
    handlers.pointerdown(e);
    if(pointerType==="touch"&&!vertical)await new Promise(resolve=>setTimeout(resolve,370));
    handlers.pointermove({...e,clientX:120,clientY:120});
    handlers[end](e);
    await Promise.resolve();
  }
  await drag("pointercancel");
  assert.equal(saves,0);
  await drag("pointerup","touch");
  assert.deepEqual(S.settings.tabs,["fuel","history","train"]);
  fail=true;
  await drag("pointerup");
  assert.deepEqual(S.settings.tabs,["fuel","history","train"]);
  assert.equal(saves,1);
});