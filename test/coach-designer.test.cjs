// Plan design on the stronger model (owner, 2026-12-28): the everyday model hands plan turns over by structure, never by
// words; everything else stays where it was; past the monthly allowance the everyday model designs instead of refusing.
const test = require("node:test"), assert = require("node:assert"), path = require("node:path");
const {spawn} = require("node:child_process"), {once} = require("node:events");
const D = require("../coach-designer.js"), P = require("../ai-provider.js"), {createPlanLimits} = require("../plan-limits.js");
const {UNIFIED_REALTIME_TOOLS} = require("../public/coach-unified-tools");
const block = calls => "Sure.\n```beyondrep-tools\n" + JSON.stringify(calls) + "\n```";

test("plan work is handed over; today's workout, logging and schedule moves are not", () => {
  for (const call of [{tool:"plan_designer"}, {tool:"plan_edit", days:[]}, {tool:"plan_create"}, {tool:"program_build"}, {tool:"workout_edit", scope:"program"},
    {tool:"workout_edit", scope:"week"}, {tool:"batch", calls:[{tool:"set"}, {tool:"beyondrep_plan_edit"}]}]) assert.ok(D.wantsDesigner(block([call])), JSON.stringify(call));
  for (const call of [{tool:"workout_edit", scope:"today"}, {tool:"workout_edit", scope:"tomorrow"}, {tool:"set"}, {tool:"schedule", action:"move"}, {tool:"read", name:"plan"}, {tool:"batch", calls:[{tool:"set"}]}])
    assert.ok(!D.wantsDesigner(block([call])), JSON.stringify(call));
  assert.ok(!D.wantsDesigner("I'd change your plan: plan_create, plan_edit.")); assert.ok(!D.wantsDesigner("```beyondrep-tools\nnot json\n```"));
  const names = D.talkTools(UNIFIED_REALTIME_TOOLS).map(t => t.name);
  assert.ok(names.includes("beyondrep_plan_designer") && !names.includes("beyondrep_plan_create") && names.includes("beyondrep_workout_edit"));
  assert.strictEqual(names.length, UNIFIED_REALTIME_TOOLS.length - 2);
});

test("a reply that is only a saved note is recognised; a note with an answer, or any other tool, is left alone", () => {
  const note = "```beyondrep-tools\n" + JSON.stringify([{tool:"memory", action:"remember", text:"x"}]) + "\n```";
  assert.ok(D.onlyNoted(note)); assert.ok(!D.onlyNoted("Got it.\n" + note)); assert.ok(!D.onlyNoted("Hello")); assert.ok(!D.onlyNoted("```beyondrep-tools\n[{\"tool\":\"set\"}]\n```"));
  assert.ok(D.withNote(note, "Stop benching.").startsWith("Stop benching.\n```"));
});

test("only plan design has its own default model, and one setting undoes it", () => {
  const luna = {name:"openai", key:"k", model:"gpt-6-luna"};
  assert.strictEqual(P.modelFor(luna, "coach-design", {}), "gpt-6.1-terra"); assert.strictEqual(P.modelFor(luna, "training-plan", {}), "gpt-6.1-terra");
  for (const f of ["dialogue", "dialogue-strong", "vision", "text", "structured"]) assert.strictEqual(P.modelFor(luna, f, {}), "gpt-6-luna");
  assert.strictEqual(P.modelFor(luna, "coach-design", {OPENAI_MODEL_PLANNING:"gpt-6-luna"}), "gpt-6-luna");
  assert.strictEqual(P.modelFor({...luna, name:"anthropic", model:"m"}, "coach-design", {}), "m");
});

test("the monthly design allowance is per account and resets", () => {
  let at = new Date("2026-12-28T12:00:00Z");
  const L = createPlanLimits({designCap:2, now:() => at});
  assert.ok(L.designLeft("a")); L.recordDesign("a"); L.recordDesign("a");
  assert.ok(!L.designLeft("a") && L.designLeft("b")); at = new Date("2027-01-01T00:00:01Z"); assert.ok(L.designLeft("a"));
});

test("on the server: talk stays on the everyday model, a plan turn is answered by the planner with every tool", async () => {
  const mock = `
    const http = require('node:http'), listen = http.Server.prototype.listen;
    http.Server.prototype.listen = function(...args) { const s = listen.apply(this,args); this.once('listening',()=>process.send({port:this.address().port})); return s; };
    global.fetch = async (input, init) => {
      const b = JSON.parse(init.body), last = JSON.stringify(b.input.at(-1)), tools = (b.tools || []).map(t => t.name);
      process.send({model:b.model, tools:tools.length, plan:tools.includes('beyondrep_plan_create')});
      if (last.includes('NOTE') && !last.includes('APP NOTE')) return Response.json({status:'completed', model:b.model, output:[{type:'function_call', name:'beyondrep_memory', arguments:'{"action":"remember","text":"shoulder hurts"}'}]});
      const hand = b.model === 'gpt-6-luna' && last.includes('PLAN');
      return Response.json({status:'completed', model:b.model, output:[hand ? {type:'function_call', name:'beyondrep_plan_designer', arguments:'{}'}
        : {type:'message', content:[{type:'output_text', text:'from ' + b.model}]}]});
    };
    require('./server.js');`;
  const child = spawn(process.execPath, ["-e", mock], {cwd:path.join(__dirname, ".."), stdio:["ignore", "ignore", "ignore", "ipc"],
    env:{...process.env, PORT:"0", OPENAI_API_KEY:"fixture-key", OPENAI_MODEL:"", OPENAI_MODEL_PLANNING:"", APP_PASSCODE:"local-fixture", RW_USAGE_LEDGER_FILE:"", RW_AI_PAUSED:"", RW_AI_MAX_CONCURRENT:"", RW_AI_DAILY_REQUEST_LIMIT:""}});
  try {
    const [{port}] = await once(child, "message", {signal:AbortSignal.timeout(8000)}), seen = []; child.on("message", m => seen.push(m));
    const ask = async (content, extra = {}) => { seen.length = 0; const r = await fetch(`http://127.0.0.1:${port}/api/ai`, {method:"POST", headers:{"Content-Type":"application/json", "x-rw-pass":"local-fixture", "x-rw-provider":"openai"},
      body:JSON.stringify({task:"coach", system:"s", unifiedTools:true, messages:[{role:"user", content}], ...extra})}); assert.equal(r.status, 200); const body = await r.json(); await new Promise(done => setTimeout(done, 60)); return body; };
    let a = await ask("how did I do"); assert.equal(a.text, "from gpt-6-luna"); assert.ok(!a.designer); assert.deepEqual(seen.map(s => [s.model, s.plan]), [["gpt-6-luna", false]]);
    a = await ask("PLAN please"); assert.equal(a.text, "from gpt-6.1-terra"); assert.equal(a.designer, true); assert.deepEqual(seen.map(s => [s.model, s.plan]), [["gpt-6-luna", false], ["gpt-6.1-terra", true]]);
    a = await ask("here is the data", {designer:true}); assert.deepEqual(seen.map(s => s.model), ["gpt-6.1-terra"]); assert.equal(a.designer, true);
    a = await ask("NOTE my shoulder hurts"); assert.match(a.text, /^from gpt-6-luna/); assert.match(a.text, /"tool":"memory"/); assert.equal(seen.length, 2);
    a = await ask("PLAN", {unifiedTools:false}); assert.deepEqual(seen.map(s => s.model), ["gpt-6-luna"]);
  } finally { child.kill(); }
});
