// Coach remembers between chats (owner, 2026-12-22): every saved note reaches Coach, not only keyword matches,
// and the end of the previous conversation goes with the next one in the person's and Coach's own words.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const E = require("../public/coach-memory-engine.js");

const note = (id, text, extra = {}) => ({id, text, kind:"note", category:"preference", source:"auto", created:1, updated:1, ...extra});

test("a saved note reaches Coach even when the new question shares no words with it", () => {
  const block = E.buildPromptBlock({memories:[note("a", "Trains on Saturdays now instead of Fridays")], conversations:[], query:"what should I eat after leg day?"});
  assert.match(block, /Trains on Saturdays now instead of Fridays/);
});

test("the previous conversation's last exchange goes with the next chat; the chat in progress does not", () => {
  const msgs = [
    {role:"user", content:"My left knee hurts on deep squats", at:1},
    {role:"assistant", content:"Let's swap back squats for box squats to a high box until it settles.", at:2},
    {role:"user", content:"Ok do that for the next two weeks", at:3},
    {role:"assistant", content:"Done. Box squats for two weeks.", at:4},
  ];
  const earlier = E.summarizeConversation(msgs, {id:"conv-old", updatedAt:10});
  assert.ok(earlier.excerpt.some(l => /Athlete: Ok do that for the next two weeks/.test(l)));
  const current = E.summarizeConversation([{role:"user", content:"hi", at:20}], {id:"conv-now", updatedAt:20});
  const block = E.buildPromptBlock({memories:[], conversations:[current, earlier], query:"what's today?", activeConversationId:"conv-now"});
  assert.match(block, /box squats/i);
  assert.match(block, /lastExchange/);
  assert.doesNotMatch(block, /"title":"hi"/, "the chat in progress is already in the request");
});

test("a long excerpt stays bounded", () => {
  const msgs = Array.from({length:40}, (_, i) => ({role:i % 2 ? "assistant" : "user", content:"word ".repeat(30) + i, at:i}));
  const s = E.summarizeConversation(msgs, {id:"long"});
  assert.ok(s.excerpt.join("\n").length <= 1700);
  assert.match(s.excerpt.at(-1), /39$/, "the newest turn is kept");
});

test("forty notes all fit the prompt budget", () => {
  const memories = Array.from({length:40}, (_, i) => note("n" + i, "Athlete fact number " + i + " about training preferences", {updated:i}));
  const ctx = E.retrieveContext({memories, conversations:[], query:"unrelated question"});
  assert.equal(ctx.packedMemories.length, 40);
});

test("Coach saves a memory note straight away, with no review step", async () => {
  const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  const a = app.indexOf("async function coachSaveMemoryNote(parsed){"), b = app.indexOf("\n}\n", a) + 3;
  let stored = null;
  const ctx = vm.createContext({
    String, Array, Object, Number, Date, JSON, Promise,
    RWMemory:require("../public/coach-memory.js"), S:{coachMemory:[]}, coachCapture:null,
    coachLegacyNotes:() => ctx.S.coachMemory, coachChatKey:() => "chat", parseYmd:s => new Date(s + "T12:00:00"),
    saveState:async () => { stored = JSON.parse(JSON.stringify(ctx.S.coachMemory)); }, warnSave:() => {},
    window:{RWMemoryClient:{addMemory:async () => ({ok:true})}},
  });
  vm.runInContext(app.slice(a, b), ctx);
  const r = await ctx.coachSaveMemoryNote({text:"Trains on Saturdays now", kind:"note"});
  assert.equal(r.ok, true);
  assert.equal(r.saved, true);
  assert.match(r.message, /Saved to Coach memory: “Trains on Saturdays now”/);
  assert.equal(stored[0].text, "Trains on Saturdays now");
  const again = await ctx.coachSaveMemoryNote({text:"trains on saturdays now"});
  assert.match(again.message, /already have/);
});
