// External TestFlight: every installed app sends the same build key, so the monthly per-actor AI allowance must not be
// keyed on that key alone or all testers share one cap. Most specific identity wins; the shared key never identifies.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const {budgetActorId, deriveActorId, createLiveBudgetGuard} = require("../ai-budget-store");

test("testers on the shared build key get separate allowances", () => {
  const key = "shared-build-key";
  const a = budgetActorId({passHeader:key, sharedKey:true, ip:"203.0.113.1"});
  const b = budgetActorId({passHeader:key, sharedKey:true, ip:"203.0.113.2"});
  assert.notEqual(a, b);
  assert.notEqual(a, deriveActorId(key, "203.0.113.1"), "no longer one bucket per build key");
});

test("a signed-in account or trusted device is the actor wherever it connects from", () => {
  const home = budgetActorId({accountId:"u1", passHeader:"k", sharedKey:true, ip:"198.51.100.1"});
  const gym = budgetActorId({accountId:"u1", passHeader:"k", sharedKey:true, ip:"198.51.100.9"});
  assert.equal(home, gym);
  assert.notEqual(home, budgetActorId({accountId:"u2", passHeader:"k", sharedKey:true, ip:"198.51.100.1"}));
  assert.equal(budgetActorId({deviceSession:"s1", ip:"1"}), budgetActorId({deviceSession:"s1", ip:"2"}));
  assert.notEqual(budgetActorId({deviceSession:"s1"}), budgetActorId({deviceSession:"s2"}));
});

test("personal credentials (owner passcode, test credential) keep their own actor as before", () => {
  assert.equal(budgetActorId({passHeader:"owner-pass", ip:"1"}), deriveActorId("owner-pass", "1"));
  assert.equal(budgetActorId({passHeader:"owner-pass", ip:"1"}), budgetActorId({passHeader:"owner-pass", ip:"2"}));
});

test("the guard exposes it and the AI route uses it with the shared-key flag", () => {
  const g = createLiveBudgetGuard({});
  assert.equal(typeof g.budgetActorId, "function");
  const server = fs.readFileSync(path.join(__dirname, "../server.js"), "utf8");
  // A redeemed tester invite (tester-access.js) is its own allowance, ahead of the device session and network address.
  // An account's phones (automatic AI access) share the account's allowance.
  assert.match(server, /budgetGuard\.budgetActorId\(\{accountId:budgetAccount\?\.id \|\| tester\?\.accountId \|\| "", testerId:tester\?\.id \|\| "", deviceSession, passHeader, sharedKey:buildKeyMatches\(passHeader\), ip\}\)/);
  assert.doesNotMatch(server, /budgetGuard\.deriveActorId\(passHeader, ip\)/);
});
