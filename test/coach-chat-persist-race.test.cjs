"use strict";
// A review card added while an earlier message was still being written used to vanish from the chat, so the athlete's
// "yes" found nothing waiting (seen by live voice on a slow machine, 2026-12-28).
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
test("a message added while the chat is being saved is kept and saved next", async () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8"), a = src.indexOf("function persistCoachChat() {");
  let stored = [], release, waiting = new Promise(r => { release = r; }), first = true;
  const ctx = {coachChatKey:() => "chat", warnSave:e => { throw e; }, console, RWDB:{get:async () => structuredClone(stored),
    compareAndPutCoachChat:async (_old, next) => { if (first) { first = false; await waiting; } stored = structuredClone(next); return {saved:true}; }}};
  vm.createContext(ctx);
  vm.runInContext(`var CHAT=[],chatUnsaved=[],chatSaving=Promise.resolve();var add=m=>{CHAT.push(m);chatUnsaved.push(m);};${src.slice(a, src.indexOf("function coachChangeCard(", a))}`, ctx);
  ctx.add({mid:"words", role:"user", content:"do it"});
  const one = ctx.persistCoachChat(); await new Promise(r => setTimeout(r, 10));
  ctx.add({mid:"card", role:"assistant", content:"Review", change:{id:"c1", status:"pending"}});
  const two = ctx.persistCoachChat(); release(); await one;
  assert.deepEqual([...ctx.CHAT].map(m => m.mid), ["words", "card"]);
  await two;
  assert.deepEqual(stored.map(m => m.mid), ["words", "card"]); assert.equal(ctx.chatUnsaved.length, 0);
});
