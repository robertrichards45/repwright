"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {createCoachMemoryStore} = require("../coach-memory-store");
const hasSqlite = (() => { try { return !!require("node:sqlite").DatabaseSync; } catch { return false; } })();

test("StoreKit account tokens require a signed-in account and survive devices and process reopen", {skip:!hasSqlite}, () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "br-storekit-account-"));
  const file = path.join(folder, "accounts.sqlite");
  let now = Date.UTC(2026, 11, 20);
  let store, peer;
  try {
    store = createCoachMemoryStore(file, {now:() => now});
    peer = createCoachMemoryStore(file, {now:() => now});
    assert.ok(store.enabled && peer.enabled);
    const signIn = (account, label) => {
      const {token} = store.createSession(account.id, label);
      return {cookie:store.sessionCookieHeader(token, {secure:false}).split(";")[0]};
    };
    const a = store.registerAccount({email:"test-a@example.invalid", password:"fixture-password-a"}).account;
    const b = store.registerAccount({email:"test-b@example.invalid", password:"fixture-password-b"}).account;
    const aPhone = signIn(a,"iPhone A"), aBrowser = signIn(a,"Browser A"), bPhone = signIn(b,"iPhone B");
    assert.equal(store.getOrCreateStoreKitAccountToken({"x-rw-pass":"fixture"}), null);
    assert.equal(store.getStoreKitAccountToken(aPhone), null);
    const aToken = store.getOrCreateStoreKitAccountToken(aPhone);
    assert.match(aToken, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(peer.getOrCreateStoreKitAccountToken(aBrowser), aToken);
    assert.equal(peer.getStoreKitAccountToken(bPhone), null);
    const bToken = peer.getOrCreateStoreKitAccountToken(bPhone);
    assert.ok(bToken && bToken !== aToken);
    store.destroySession(aPhone);
    assert.equal(peer.getStoreKitAccountToken(aPhone), null);
    assert.equal(peer.getStoreKitAccountToken(aBrowser), aToken);
    store.close();
    store = createCoachMemoryStore(file, {now:() => now});
    assert.equal(store.getStoreKitAccountToken(aBrowser), aToken);
    assert.equal(store.getStoreKitAccountToken(bPhone), bToken);
    assert.equal(store.deleteAccountCompletely(`acct:${a.id}`).verifiedZeroRemaining, true);
    assert.equal(peer.getStoreKitAccountToken(aBrowser), null);
    assert.equal(peer.getStoreKitAccountToken(bPhone), bToken);
    const aNew = store.registerAccount({email:"test-a@example.invalid", password:"fixture-password-new"}).account;
    const aAgain = signIn(aNew,"Recreated A");
    assert.notEqual(store.getOrCreateStoreKitAccountToken(aAgain), aToken);
    now += 100 * 86400_000;
    assert.equal(peer.getOrCreateStoreKitAccountToken(bPhone), null);
  } finally {
    store?.close(); peer?.close(); fs.rmSync(folder, {recursive:true,force:true});
  }
});

test("owned StoreKit renewal is durable, ordered and preserves lifetime Elite", () => {
  const {createEntitlementStore}=require("../entitlement-store");
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),"br-storekit-chain-"));
  const ledger=path.join(folder,"ledger","entitlements.json");
  const fixed=Date.UTC(2026,11,20), clock={now:()=>new Date(fixed)};
  const account={subject:"acct_test_alpha",tier:"pro",transactionId:"current_alpha",originalTransactionId:"chain_alpha",
    purchaseDateMs:fixed-1000,expiresAtMs:fixed+86400_000};
  const renewal={...account,tier:"elite",transactionId:"renewed_alpha",purchaseDateMs:fixed-50};
  try {
    const store=createEntitlementStore(ledger,clock);
    assert.ok(store.grantLifetimeElite({subject:account.subject}).ok);
    assert.ok(store.recordOwnedStoreKitPurchase(account).ok);
    const reopened=createEntitlementStore(ledger,clock);
    assert.equal(reopened.recordOwnedStoreKitPurchase({...renewal,subject:"acct_test_bravo"}).conflict,true);
    assert.equal(reopened.resolveForAccount("acct_test_bravo").tier,"free");
    fs.renameSync(path.dirname(ledger),path.join(folder,"saved-ledger"));
    fs.writeFileSync(path.dirname(ledger),"fixture path is not a directory");
    assert.equal(reopened.recordOwnedStoreKitPurchase(renewal).ok,false);
    assert.equal(reopened.listSummary().activeSubscriptionCount,1);
    assert.equal(reopened.listSummary().grants.find(g=>g.kind==="store").transactionId,account.transactionId);
    fs.rmSync(path.dirname(ledger));
    fs.renameSync(path.join(folder,"saved-ledger"),path.dirname(ledger));
    assert.ok(reopened.recordOwnedStoreKitPurchase(renewal).ok);
    const restored=createEntitlementStore(ledger,clock);
    assert.equal(restored.recordOwnedStoreKitPurchase({ ...renewal, purchaseDateMs:renewal.purchaseDateMs-1,
      transactionId:"older_alpha" }).superseded,true);
    assert.equal(restored.recordOwnedStoreKitPurchase(renewal).duplicate,true);
    assert.equal(restored.listSummary().activeSubscriptionCount,1);
    assert.equal(restored.listSummary().activeLifetimeCount,1);
    assert.equal(restored.resolveForAccount(account.subject).tier,"elite");
  } finally { fs.rmSync(folder,{recursive:true,force:true}); }
});

test("owned StoreKit refunds survive restart without canceling newer purchases or lifetime Elite", () => {
  const {createEntitlementStore}=require("../entitlement-store");
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),"br-storekit-refund-"));
  const ledger=path.join(folder,"live","entitlements.json");
  const fixed=Date.UTC(2026,11,20), clock={now:()=>new Date(fixed)};
  const paid={subject:"acct_test_alpha",tier:"pro",transactionId:"chain_alpha",originalTransactionId:"chain_alpha",
    purchaseDateMs:fixed-1000,expiresAtMs:fixed+86400_000};
  const updated={...paid,tier:"elite",transactionId:"renewal_alpha",purchaseDateMs:fixed-500};
  const later={...paid,transactionId:"following_alpha",purchaseDateMs:fixed-50};
  try {
    const store=createEntitlementStore(ledger,clock);
    assert.ok(store.grantLifetimeElite({subject:paid.subject}).ok);
    assert.ok(store.recordOwnedStoreKitPurchase(paid).ok);
    assert.ok(store.recordOwnedStoreKitPurchase(updated).ok);
    assert.equal(store.revokeOwnedStoreKitPurchase({...updated,subject:"acct_test_bravo",reason:"REFUND"}).ok,false);
    assert.deepEqual(store.revokeOwnedStoreKitPurchase({...paid,reason:"REFUND"}),{ok:true,changed:false});
    assert.equal(store.hasCurrentOwnedStoreKitTransaction(paid.subject,updated.transactionId),true);
    fs.renameSync(path.dirname(ledger),path.join(folder,"moved"));
    fs.writeFileSync(path.dirname(ledger),"failure fixture");
    assert.equal(store.revokeOwnedStoreKitPurchase({...updated,reason:"REFUND"}).ok,false);
    assert.equal(store.hasCurrentOwnedStoreKitTransaction(paid.subject,updated.transactionId),true);
    fs.rmSync(path.dirname(ledger));
    fs.renameSync(path.join(folder,"moved"),path.dirname(ledger));
    assert.deepEqual(store.revokeOwnedStoreKitPurchase({...updated,reason:"REFUND"}),{ok:true,changed:true});
    const reopened=createEntitlementStore(ledger,clock);
    assert.equal(reopened.hasCurrentOwnedStoreKitTransaction(paid.subject,updated.transactionId),false);
    assert.equal(reopened.resolveForAccount(paid.subject).tier,"elite");
    assert.equal(reopened.listSummary().activeSubscriptionCount,0);
    assert.equal(reopened.revokeOwnedStoreKitPurchase({...updated,reason:"REFUND"}).duplicate,true);
    assert.equal(reopened.recordOwnedStoreKitPurchase(updated).revoked,true);
    assert.ok(reopened.recordOwnedStoreKitPurchase(later).ok);
    assert.equal(reopened.hasCurrentOwnedStoreKitTransaction(paid.subject,later.transactionId),true);
    assert.equal(reopened.listSummary().activeLifetimeCount,1);
  } finally {fs.rmSync(folder,{recursive:true,force:true});}
});
