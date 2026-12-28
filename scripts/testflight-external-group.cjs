#!/usr/bin/env node
"use strict";
// Gives the newest processed TestFlight build to the owner's EXISTING external tester group and sends it to Apple's beta
// review. Never creates, renames or reconfigures a group (public link settings stay the owner's), and only fills in
// test information that is blank: text the owner wrote in App Store Connect is never overwritten.
// Safe to run again (each step checks what's already there).
const crypto = require("node:crypto");

const API = "https://api.appstoreconnect.apple.com";
const BUNDLE_ID = process.env.ASC_BUNDLE_ID || "com.robert.repwright";
const GROUP_NAME = process.env.TESTFLIGHT_GROUP || ""; // optional: which existing external group to use
const FEEDBACK_EMAIL = process.env.TESTFLIGHT_CONTACT_EMAIL || "beyondrep.support@gmail.com";
const BETA_DESCRIPTION = "BeyondRep is a strength-training app with an AI Coach: plan workouts, log sets (even offline), train from Apple Watch, and ask Coach to adjust your session.";
const WHAT_TO_TEST = "Try a full workout: log sets, use the rest timer, and ask Coach (Today → Chat with Coach) to change something. Report anything odd from More → Help & status → Report a problem.";
// External states where Apple already has (or has finished with) the build, so there is nothing to submit.
const SUBMITTED = new Set(["WAITING_FOR_BETA_REVIEW", "IN_BETA_REVIEW", "BETA_APPROVED", "READY_FOR_BETA_TESTING", "IN_BETA_TESTING"]);
const blank = v => !String(v || "").trim();

function token({ keyId, issuerId, privateKeyPem, now = Math.floor(Date.now() / 1000) }) {
  const b64 = v => Buffer.from(JSON.stringify(v)).toString("base64url");
  const head = b64({ alg: "ES256", kid: keyId, typ: "JWT" });
  const body = b64({ iss: issuerId, iat: now, exp: now + 15 * 60, aud: "appstoreconnect-v1" });
  const sig = crypto.sign("sha256", Buffer.from(`${head}.${body}`), { key: privateKeyPem, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${sig.toString("base64url")}`;
}

function client({ jwt, fetchImpl = fetch }) {
  return async function call(method, path, body) {
    const res = await fetchImpl(API + path, { method, headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    const json = text ? (() => { try { return JSON.parse(text); } catch { return { raw: text }; } })() : {};
    if (!res.ok) {
      const detail = (json.errors || []).map(e => `${e.code || ""} ${e.detail || e.title || ""}`.trim()).join("; ") || res.status;
      const hint = res.status === 403 ? " (the App Store Connect API key needs the App Manager or Admin role)" : "";
      const err = new Error(`${method} ${path.split("?")[0]} → ${res.status}: ${detail}${hint}`);
      err.status = res.status; err.body = json;
      throw err;
    }
    return json;
  };
}

// Fills in only the blank attributes of the English localization, creating it when there is none.
async function fillLocalization(call, { list, type, attributes, parent }) {
  const en = ((await call("GET", list)).data || []).find(l => /^en/.test(l.attributes?.locale || ""));
  if (!en) {
    await call("POST", `/v1/${type}`, { data: { type, attributes: { locale: "en-US", ...attributes }, relationships: parent } });
    return true;
  }
  const missing = Object.fromEntries(Object.entries(attributes).filter(([k]) => blank(en.attributes?.[k])));
  if (!Object.keys(missing).length) return false;
  await call("PATCH", `/v1/${type}/${en.id}`, { data: { type, id: en.id, attributes: missing } });
  return true;
}

async function ensure({ call, log = console.log, groupName = GROUP_NAME }) {
  const app = (await call("GET", `/v1/apps?filter[bundleId]=${encodeURIComponent(BUNDLE_ID)}&limit=1`)).data?.[0];
  if (!app) throw new Error(`No App Store Connect app with bundle ID ${BUNDLE_ID}.`);

  const groups = await call("GET", `/v1/betaGroups?filter[app]=${app.id}&limit=50`);
  const external = (groups.data || []).filter(g => !g.attributes?.isInternalGroup);
  const group = groupName ? external.find(g => g.attributes?.name === groupName) : external.length === 1 ? external[0] : null;
  if (!group) {
    const names = external.map(g => `"${g.attributes?.name}"`).join(", ") || "none";
    throw new Error(`${groupName ? `No external TestFlight group named "${groupName}"` : "Set TESTFLIGHT_GROUP to one external group"} (external groups: ${names}). Nothing was changed.`);
  }

  const builds = await call("GET", `/v1/builds?filter[app]=${app.id}&filter[processingState]=VALID&filter[expired]=false&sort=-uploadedDate&limit=1`);
  const build = builds.data?.[0];
  if (!build) { log("No processed build yet; nothing to add."); return { group, build: null, state: null }; }
  log(`Newest build: ${build.attributes?.version}`);

  if (await fillLocalization(call, { list: `/v1/apps/${app.id}/betaAppLocalizations`, type: "betaAppLocalizations",
    attributes: { feedbackEmail: FEEDBACK_EMAIL, description: BETA_DESCRIPTION }, parent: { app: { data: { type: "apps", id: app.id } } } }))
    log("Beta test information: blank fields filled in");
  if (await fillLocalization(call, { list: `/v1/builds/${build.id}/betaBuildLocalizations`, type: "betaBuildLocalizations",
    attributes: { whatsNew: WHAT_TO_TEST }, parent: { build: { data: { type: "builds", id: build.id } } } }))
    log("What to Test: was blank, filled in");

  // Without automatic notification an approved build waits for someone to press "Start Testing".
  const detail = (await call("GET", `/v1/builds/${build.id}/buildBetaDetail`)).data;
  if (detail && detail.attributes?.autoNotifyEnabled !== true)
    await call("PATCH", `/v1/buildBetaDetails/${detail.id}`, { data: { type: "buildBetaDetails", id: detail.id, attributes: { autoNotifyEnabled: true } } });

  try { await call("POST", `/v1/betaGroups/${group.id}/relationships/builds`, { data: [{ type: "builds", id: build.id }] }); log(`Build is in "${group.attributes?.name}"`); }
  catch (e) { if (e.status !== 409) throw e; log(`Build was already in "${group.attributes?.name}"`); }

  // Read the state again: adding the build to the group can move it along.
  const state = (await call("GET", `/v1/builds/${build.id}/buildBetaDetail`)).data?.attributes?.externalBuildState || "";
  if (SUBMITTED.has(state)) { log(`Beta review: nothing to submit (${state})`); return { group, build, state }; }
  if (state !== "READY_FOR_BETA_SUBMISSION") throw new Error(`Build ${build.attributes?.version} can't go to external testers yet: ${state || "unknown state"}. Check it in App Store Connect → TestFlight.`);
  try {
    await call("POST", "/v1/betaAppReviewSubmissions", { data: { type: "betaAppReviewSubmissions", relationships: { build: { data: { type: "builds", id: build.id } } } } });
    log("Beta review: submitted");
  } catch (e) {
    // One build per version can be in review at a time; the next scheduled run submits this one.
    if (!(e.body?.errors || []).some(x => /ANOTHER_BUILD_IN_REVIEW/.test(x.code || ""))) throw e;
    log("Beta review: another build is in review; the next run tries again");
  }
  return { group, build, state };
}

async function main() {
  const keyId = process.env.ASC_KEY_ID, issuerId = process.env.ASC_ISSUER_ID, p8 = process.env.ASC_PRIVATE_KEY_BASE64;
  if (!keyId || !issuerId || !p8) throw new Error("ASC_KEY_ID, ASC_ISSUER_ID and ASC_PRIVATE_KEY_BASE64 are required.");
  const privateKeyPem = Buffer.from(p8, "base64").toString("utf8");
  const call = client({ jwt: token({ keyId, issuerId, privateKeyPem }) });
  await ensure({ call });
}

if (require.main === module) main().catch(e => { console.error(String(e.message || e)); process.exit(1); });
module.exports = { token, client, ensure };
