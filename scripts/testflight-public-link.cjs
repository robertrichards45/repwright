#!/usr/bin/env node
"use strict";
// Keeps BeyondRep's TestFlight public link working with no codes to send: one external "Beta testers" group with a
// public link, the newest processed build added to it, the beta test information filled in, and the build sent to
// Apple's beta review. Safe to run again (each step checks what's already there). The public link itself is never
// printed: the repository and its Actions logs are public. Copy it from App Store Connect → TestFlight → Beta testers.
const crypto = require("node:crypto");

const API = "https://api.appstoreconnect.apple.com";
const BUNDLE_ID = process.env.ASC_BUNDLE_ID || "com.robert.repwright";
const GROUP_NAME = process.env.TESTFLIGHT_GROUP || "Beta testers";
const LINK_LIMIT = Number(process.env.TESTFLIGHT_LINK_LIMIT || 100);
const CONTACT = {
  contactFirstName: "Robert", contactLastName: "Richards",
  contactEmail: process.env.TESTFLIGHT_CONTACT_EMAIL || "beyondrep.support@gmail.com",
  contactPhone: process.env.TESTFLIGHT_CONTACT_PHONE || "",
};
const BETA_DESCRIPTION = "BeyondRep is a strength-training app with an AI Coach: plan workouts, log sets (even offline), train from Apple Watch, and ask Coach to adjust your session.";
const WHAT_TO_TEST = "Try a full workout: log sets, use the rest timer, and ask Coach (Today → Chat with Coach) to change something. Report anything odd from More → Help & status → Report a problem.";
const REVIEW_NOTES = "No sign-in is needed: open the app and every feature works, including the AI Coach. Subscriptions are not active during the beta.";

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
      const err = new Error(`${method} ${path.split("?")[0]} → ${res.status}: ${detail}`);
      err.status = res.status; err.body = json;
      throw err;
    }
    return json;
  };
}

async function ensure({ call, log = console.log }) {
  const apps = await call("GET", `/v1/apps?filter[bundleId]=${encodeURIComponent(BUNDLE_ID)}&limit=1`);
  const app = apps.data?.[0];
  if (!app) throw new Error(`No App Store Connect app with bundle ID ${BUNDLE_ID}.`);
  log(`App: ${app.attributes?.name || app.id}`);

  // Beta test information (required before external testers can install).
  const locs = await call("GET", `/v1/apps/${app.id}/betaAppLocalizations`);
  const en = (locs.data || []).find(l => /^en/.test(l.attributes?.locale || ""));
  const locAttrs = { feedbackEmail: CONTACT.contactEmail, description: BETA_DESCRIPTION };
  if (en) await call("PATCH", `/v1/betaAppLocalizations/${en.id}`, { data: { type: "betaAppLocalizations", id: en.id, attributes: locAttrs } });
  else await call("POST", "/v1/betaAppLocalizations", { data: { type: "betaAppLocalizations", attributes: { locale: "en-US", ...locAttrs },
    relationships: { app: { data: { type: "apps", id: app.id } } } } });
  log("Beta test information: set");

  const detail = await call("GET", `/v1/apps/${app.id}/betaAppReviewDetail`);
  const detailAttrs = { ...Object.fromEntries(Object.entries(CONTACT).filter(([, v]) => v)), demoAccountRequired: false, notes: REVIEW_NOTES };
  await call("PATCH", `/v1/betaAppReviewDetails/${detail.data.id}`, { data: { type: "betaAppReviewDetails", id: detail.data.id, attributes: detailAttrs } });
  log("Beta review contact: set");

  // One external group with a public link (capped so it can't spread without limit).
  const groups = await call("GET", `/v1/betaGroups?filter[app]=${app.id}&filter[name]=${encodeURIComponent(GROUP_NAME)}&limit=5`);
  let group = (groups.data || []).find(g => g.attributes?.name === GROUP_NAME && !g.attributes?.isInternalGroup);
  const groupAttrs = { publicLinkEnabled: true, publicLinkLimitEnabled: true, publicLinkLimit: LINK_LIMIT, feedbackEnabled: true };
  if (!group) {
    group = (await call("POST", "/v1/betaGroups", { data: { type: "betaGroups", attributes: { name: GROUP_NAME, ...groupAttrs },
      relationships: { app: { data: { type: "apps", id: app.id } } } } })).data;
    log(`Created external group "${GROUP_NAME}"`);
  } else {
    group = (await call("PATCH", `/v1/betaGroups/${group.id}`, { data: { type: "betaGroups", id: group.id, attributes: groupAttrs } })).data;
    log(`External group "${GROUP_NAME}": up to date`);
  }
  log(group.attributes?.publicLink ? "Public link: ON (copy it from App Store Connect → TestFlight; not printed here because logs are public)"
    : "Public link: turned on (Apple shows the link once the first build passes beta review)");

  // The newest build that finished processing goes to the group and to beta review.
  const builds = await call("GET", `/v1/builds?filter[app]=${app.id}&filter[processingState]=VALID&filter[expired]=false&sort=-uploadedDate&limit=1&include=betaAppReviewSubmission`);
  const build = builds.data?.[0];
  if (!build) { log("No processed build yet; nothing to add."); return { app, group, build: null }; }
  log(`Newest build: ${build.attributes?.version}`);

  try { await call("POST", `/v1/betaGroups/${group.id}/relationships/builds`, { data: [{ type: "builds", id: build.id }] }); log("Build added to the group"); }
  catch (e) { if (e.status !== 409) throw e; log("Build already in the group"); }

  const bl = await call("GET", `/v1/builds/${build.id}/betaBuildLocalizations`);
  const blEn = (bl.data || []).find(l => /^en/.test(l.attributes?.locale || ""));
  if (blEn) await call("PATCH", `/v1/betaBuildLocalizations/${blEn.id}`, { data: { type: "betaBuildLocalizations", id: blEn.id, attributes: { whatsNew: WHAT_TO_TEST } } });
  else await call("POST", "/v1/betaBuildLocalizations", { data: { type: "betaBuildLocalizations", attributes: { locale: "en-US", whatsNew: WHAT_TO_TEST },
    relationships: { build: { data: { type: "builds", id: build.id } } } } });

  const submitted = (builds.included || []).some(i => i.type === "betaAppReviewSubmissions") || !!build.relationships?.betaAppReviewSubmission?.data;
  if (submitted) log("Beta review: already submitted for this build");
  else {
    try { await call("POST", "/v1/betaAppReviewSubmissions", { data: { type: "betaAppReviewSubmissions", relationships: { build: { data: { type: "builds", id: build.id } } } } }); log("Beta review: submitted"); }
    catch (e) { if (e.status !== 409) throw e; log(`Beta review: ${e.message.split(": ").slice(1).join(": ") || "already submitted"}`); }
  }
  return { app, group, build };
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
