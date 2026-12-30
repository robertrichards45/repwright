"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"), vm=require("node:vm");
const app=fs.readFileSync(require.resolve("../public/app.js"),"utf8");
const registry=require("../public/coach-capabilities"),tools=require("../public/coach-unified-tools");
test("all selectable app tabs are addressable through the structured navigation tool, with no data or permission actions",()=>{
  const options=vm.runInNewContext(app.slice(app.indexOf("const TAB_CHOICES ="),app.indexOf("const TAB_INFO ="))+";TAB_CHOICES");
  const tabKeys=options.flatMap(([,items])=>items.map(([key])=>key));
  const nav=tools.UNIFIED_REALTIME_TOOLS.find(t=>t.name==="beyondrep_navigate");
  assert.ok(tabKeys.length>=20);
  for(const screen of [...tabKeys,"photos","guide","balance","about"]){
    assert.ok(nav.parameters.properties.screen.enum.includes(screen),screen);
    const r=tools.validateToolCall("navigate",{screen});
    assert.deepEqual(r.call,{tool:"navigate",screen,tab:""});
  }
  for(const screen of ["camera","owner","admin","modelcheck","editworkout","photos/delete","settings/privacy","account","purchase"])
    assert.equal(tools.validateToolCall("navigate",{screen}).ok,false);
  assert.equal(tools.validateToolCall("navigate",{screen:"library",tab:"no-such-tab"}).ok,false);
});
test("the capability map names real structured tools for nutrition, settings and navigation",()=>{
  const advertised=registry.LIST.flatMap(x=>x.via.split("+")).filter(x=>x.startsWith("tool:"));
  const names=new Set(tools.UNIFIED_REALTIME_TOOLS.map(t=>t.name));
  assert.ok(advertised.length>=45);
  assert.deepEqual(advertised.filter(v=>!names.has("beyondrep_"+v.slice(5))),[]);
  assert.match(registry.prompt(),/log_entry/);
  assert.match(registry.prompt(),/set_targets/);
  assert.match(registry.prompt(),/photos/);
  assert.ok(!names.has("beyondrep_command"));
});
