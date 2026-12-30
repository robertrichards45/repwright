"use strict";
// Automatic Coach reports of 2026-12-30: #1347 (asks about a known injury again), #1344/#1348 (long plans "cut off").
const test = require("node:test"), assert = require("node:assert/strict");
const E = require("../public/coach-memory-engine.js");
const { completeWithRoom } = require("../ai-provider");
const { runCoachTurnWithTools, buildRealCoachSystemPrompt } = require("../virtual-customer-coach-harness");
const save = (...notes) => notes.reduce((list, n) => E.upsertMemory(list, { category:"restriction", source:"coach", ...n }, 1e12).list, []).filter(e => e.status === "active").map(e => e.text);
test("the left and right side are separate injuries; the same one worded again is still one note", () => {
  assert.deepEqual(save({text:"Right knee hurts on downhill runs"}, {text:"Left knee hurts on downhill runs"}), ["Right knee hurts on downhill runs", "Left knee hurts on downhill runs"]);
  assert.equal(save({text:"Left shoulder impingement, avoid overhead press"}, {text:"Right shoulder impingement, avoid overhead press"}).length, 2);
  assert.deepEqual(save({text:"Right knee hurts on downhill runs"}, {text:"Right knee hurts on long downhill runs"}), ["Right knee hurts on long downhill runs"]);
  assert.deepEqual(save({text:"Right knee hurts on downhill runs"}, {text:"Left knee hurts on downhill runs", correction:true}), ["Left knee hurts on downhill runs"], "a correction still replaces it");
});
test("an injury saved as a restriction outlasts a full set of newer notes", () => {
  const notes = [{ id:"k", text:"Shin splints since spring", category:"restriction", updated:1e12, created:1e12 },
    ...Array.from({length:100}, (_, i) => ({ id:"n"+i, text:`Fact ${i} about ${"scheduling ".repeat(12)}`, updated:1.1e12+i, created:1.1e12+i }))];
  for (const query of ["build me a half marathon plan", "I already told you about my injury", ""]) assert.match(E.buildPromptBlock({memories:notes, query}), /Shin splints/, query);
});
test("an answer that ran out of room is tried once more with the most room, and other errors are not repeated", async () => {
  const rooms = [], short = Object.assign(new Error("incomplete"), {incompleteReason:"max_output_tokens"});
  assert.equal(await completeWithRoom(async room => { rooms.push(room); if (room < 6000) throw short; return "whole plan"; }, 950), "whole plan");
  assert.deepEqual(rooms, [950, 6000]);
  for (const [error, max] of [[short, 6000], [Object.assign(new Error("busy"), {status:429}), 950]]) {
    let calls = 0; await assert.rejects(completeWithRoom(async () => { calls++; throw error; }, max)); assert.equal(calls, 1);
  }
});
test("the virtual customer's evaluator sees Coach's whole answer", async () => {
  const answer = "Week by week. ".repeat(320) + "Finish line.";
  const turn = await runCoachTurnWithTools({ ask:async () => ({ok:true, value:answer}), coachModel:{}, system:"", messages:[] });
  assert.equal(turn.value, answer);
  assert.match(buildRealCoachSystemPrompt(), /never ask the athlete to repeat them/);
});
