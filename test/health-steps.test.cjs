const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const app = require("node:fs").readFileSync(require.resolve("../public/app.js"),"utf8");
test("Apple Health steps isolate consent, ignore missing days and discard late results",()=>{
  const events={}, messages=[], storage=new Map();
  let account="chat:a";
  const ymd=(d=new Date())=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
  const window={addEventListener:(k,f)=>events[k]=f,RW_NATIVE:{stepImport:true},ReactNativeWebView:{postMessage:s=>messages.push(JSON.parse(s))}};
  const api=vm.runInNewContext(app.slice(app.indexOf("// Apple Health daily steps"),app.indexOf("function todayNutritionShortcut()"))+"healthSteps",{
    window,document:{addEventListener:window.addEventListener,getElementById:()=>null},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
    setInterval(){},setTimeout(){},coachChatKey:()=>account,ymd,S:{},SERVER:{health:{purchasesOpen:false}}
  });
  const click=step=>events.click({target:{closest:()=>({dataset:{step}})}});
  const yesterday=new Date();
  yesterday.setDate(yesterday.getDate()-1);
  const reply=(id,days)=>events["rw-step-result"]({detail:{id,days}});
  api.card();
  assert.equal(messages.length,0);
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
  click("share");
  assert.equal(api.context(),"");
  click("share");
  account="chat:b";
  assert.equal(api.context(),"");
  account="chat:a";
  api.card();
  const id=messages.at(-1).id;
  click("off");
  reply(id,{[ymd()]:12345});
  assert.match(api.card(),/Connect Apple Health/);
  assert.equal(api.context(),"");
});
