const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const app = require("node:fs").readFileSync(require.resolve("../public/app.js"),"utf8");
const stepsSrc = app.slice(app.indexOf("// Apple Health daily steps"),app.indexOf("function todayNutritionShortcut()"))+"healthSteps";

test("Apple Health steps isolate consent, ignore missing days, discard late results, and validate goal changes with readback",()=>{
  const events={}, messages=[], storage=new Map();
  let account="chat:a";
  const ymd=(d=new Date())=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
  const window={addEventListener:(k,f)=>events[k]=f,RW_NATIVE:{stepImport:true},ReactNativeWebView:{postMessage:s=>messages.push(JSON.parse(s))}};
  const api=vm.runInNewContext(stepsSrc,{
    window,document:{addEventListener:window.addEventListener,getElementById:()=>null},
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    setInterval(){},setTimeout(){},coachChatKey:()=>account,ymd,S:{},SERVER:{health:{purchasesOpen:false}}
  });
  const click=step=>events.click({target:{closest:()=>({dataset:{step}})}});
  const yesterday=new Date();
  yesterday.setDate(yesterday.getDate()-1);
  const reply=(id,days)=>events["rw-step-result"]({detail:{id,days}});
  api.card();
  assert.equal(messages.length,0);
  assert.equal(api.setGoal(8000).ok,false);
  click("connect");
  assert.equal(messages[0].connect,true);
  reply(messages[0].id,{[ymd(yesterday)]:4300});
  click("share");
  assert.equal(api.context(),"");
  click("notify");
  events["rw-step-notices"]({detail:{id:messages.at(-1).id,granted:true}});
  for(let i=0;i<2;i++){
    click("refresh");
    reply(messages.at(-1).id,{[ymd()]:6789,[ymd(yesterday)]:4300});
  }
  assert.match(api.context(),/6789, goal 4300/);
  assert.equal(messages.filter(m=>m.type==="stepGoalNotice"&&!m.enable).length,1);
  assert.ok(![...storage.values()].join("").includes("6789"));

  // Validated goal handler verifies bounds and storage readback, and restores automatic goal cleanly.
  assert.equal(api.setGoal(50).ok,false);
  assert.equal(api.setGoal(150000).ok,false);
  assert.equal(api.setGoal(7500.5).ok,false);
  assert.deepEqual({...api.setGoal(8500)},{ok:true,goal:8500,automatic:false});
  assert.equal(api.status().goal,8500);
  assert.equal(api.status().automaticGoal,false);
  assert.deepEqual({...api.useAutoGoal()},{ok:true,goal:4300,automatic:true});
  assert.equal(api.status().goal,4300);
  assert.equal(api.status().automaticGoal,true);

  click("share");
  assert.equal(api.context(),"");
  click("share");
  account="chat:b";
  assert.equal(api.context(),"");
  account="chat:a";
  api.card();
  const id=messages.at(-1).id;
  click("off");
  assert.equal(storage.has("rwSteps:chat:a"),false);
  reply(id,{[ymd()]:12345});
  assert.match(api.card(),/Connect Apple Health/);
  assert.equal(api.context(),"");
});

test("Apple Health steps module loads cleanly in minimal sandboxes without setInterval or DOM",()=>{
  const api=vm.runInNewContext(stepsSrc,{coachChatKey:()=>"chat:a",ymd:()=>"2026-12-28",S:{},SERVER:{}});
  assert.equal(api.card(),"");
  assert.equal(api.context(),"");
  assert.equal(api.status().available,false);
});
