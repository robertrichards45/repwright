"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../public/coach-guide");

test("interactive guide covers all 17 core topics including honest iOS wake limitation", () => {
  assert.equal(G.TOPICS.length, 17);
  const hf = G.TOPICS.find(t => t.id === "hands_free");
  assert.match(hf.summary, /foreground/i);
  assert.ok(G.searchTopics("rollover").some(t => t.id === "rollover"));
  assert.ok(G.searchTopics("watch").some(t => t.id === "apple_watch"));
  assert.equal(G.unseenTopics(["getting_started", "hands_free"]).length, 15);
});
