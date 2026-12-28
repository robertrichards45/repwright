"use strict";
// Hosted Privacy Policy, Terms of Use and Support pages (/privacy, /terms, /support) for App Store Connect, TestFlight
// and in-app Settings. Server-rendered HTML with no script, so reviewers and crawlers see the full text.
//
// The contact email is never in code: the owner sets RW_SUPPORT_EMAIL on Railway (and can change it any time).
// Until it's set, pages point people to Report a problem in the app. Keep every statement true to the build:
// test/legal-pages.test.cjs checks the claims that can drift. These pages are drafts for the owner's legal review.

const fs = require("node:fs"), path = require("node:path");
// Cloud backup (#1121) is described only when its server module is part of this build, so the policy never claims
// storage that isn't deployed and never omits storage that is.
const CLOUD_BACKUP = fs.existsSync(path.join(__dirname, "cloud-backup-store.js"));
const LEGAL = Object.freeze({
  provider: "Robert Richards",
  app: "BeyondRep",
  state: "Georgia",
  effective: "December 22, 2026",
});
const contactEmail = (env = process.env) => {
  const e = String(env.RW_SUPPORT_EMAIL || "").trim();
  return /^[^\s@<>"]+@[^\s@<>"]+\.[A-Za-z]{2,}$/.test(e) ? e : "";
};
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", "\"":"&quot;", "'":"&#39;"})[c]);
const contact = email => email ? `<a href="mailto:${esc(email)}">${esc(email)}</a>` : "More → Help &amp; status → <b>Report a problem</b> in the app";

function shell(title, body, email) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · ${LEGAL.app}</title><meta name="color-scheme" content="dark light"><link rel="stylesheet" href="/legal.css"></head>
<body><header><a class="brand" href="/">${LEGAL.app}</a><nav aria-label="Legal"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/support">Support</a></nav></header>
<main>${body}</main>
<footer><p>${LEGAL.app} is provided by ${esc(LEGAL.provider)}. Contact: ${contact(email)}</p></footer></body></html>`;
}

function privacy(email) {
  return shell("Privacy Policy", `<h1>Privacy Policy</h1><p class="meta">Effective ${LEGAL.effective}</p>
<p>${LEGAL.app} is a fitness and nutrition app with an optional AI Coach, provided by ${esc(LEGAL.provider)} ("we", "us"). This policy explains what the app keeps on your phone, what leaves it, why, and the choices you have.</p>

<h2>The short version</h2>
<ul>
<li>Your workouts, plans, nutrition log, body measurements, progress photos and settings are stored on your device.</li>
<li>Data leaves your device only when you use a feature that needs it, such as the AI Coach, a meal-photo estimate, a barcode lookup, a Coach account${CLOUD_BACKUP ? ", cloud backup" : ""} or a problem report.</li>
<li>We don't sell your data, show ads, or track you across other companies' apps or websites.</li>
<li>Apple Health data is never used for advertising, never sold, and is shared with an AI provider only when you ask Coach to use it.</li>
</ul>

<h2>Information stored on your device</h2>
<p>Workout history, training plans, sets and reps, nutrition entries, hydration, body measurements, progress photos, readiness check-ins, Coach chat on this device, and your settings are stored locally in the app. Backups you make with <b>Save backup to Files</b> go where you choose to save them. Progress-photo backups are encrypted with a password you set.</p>

<h2>Information that leaves your device</h2>
<h3>AI Coach and AI features (optional)</h3>
<p>AI features work only after you allow them in Settings. When you use them, your request goes to our server and then to our AI provider, <b>OpenAI</b> (in some configurations, <b>Anthropic</b>), to produce a reply. Depending on the feature, a request can include what you typed or said, the workout, plan, profile and nutrition details needed to answer, Health-derived details if you allow them, and, for meal or progress-photo estimates, the photo you chose.</p>
<p>Workout context can include recent sessions, selected exercise results from the last 90 days, and records retrieved to answer questions about your history, including estimated strength records. These summaries can include weights, reps, duration, distance, effort, heart rate and a warning flag derived on your device. General workout summaries omit the written workout, exercise and set notes.</p>
<p><b>Talk to Coach</b> streams your microphone audio to OpenAI only while a call is open. Spoken check-ins during a guided workout on iPhone use Apple's on-device speech recognition and aren't sent to us. On Apple Watch, what you say to Coach is recorded on the watch and sent to our server, which has OpenAI turn it into text; we don't keep the recording. The words are then handled like a typed Coach request.</p>
<p>AI providers process these requests under their own API terms and privacy policies (<a href="https://openai.com/policies/privacy-policy">OpenAI</a>, <a href="https://www.anthropic.com/legal/privacy">Anthropic</a>), which may include keeping requests for a limited time for safety and abuse monitoring.</p>

<h3>Coach account and memory (optional)</h3>
<p>If you create a Coach account, we store your email address, display name and a salted hash of your password and a hash of your recovery code (never the password or code themselves), plus Coach memories and Coach conversations, so Coach can remember you across sessions and devices. Each conversation keeps at most its latest 400 messages. Sign-in sessions last up to 90 days.</p>
<p>If you use <b>Sign in with Apple</b>, Apple gives us a private identifier for your Apple ID and, if you choose to share it, your email address (which may be an Apple private relay address) and name; we never see your Apple ID password. Signing in also turns on the AI Coach for your account: each phone you sign in on gets its own private access key, stored on our server only as a hash, and AI use counts against your account's allowance. Signing out or deleting your account turns that access off.</p>

${CLOUD_BACKUP ? `<h3>Cloud backup (optional)</h3>
<p>If you sign in and turn on <b>Cloud backup</b> in Settings → Your data, a copy of your backup (workouts, plans, nutrition log, measurements and settings) is stored on our server in your account after each finished workout. We keep your newest 5 copies plus the copy with the most workouts. Copies are compressed and kept on our server's storage, protected by the account separation described below; the app does not add its own encryption to them. You can delete them in Settings, and they are deleted with your account.</p>

` : ""}<h3>AI access approval</h3>
<p>To protect AI costs, a device asks for AI access. We store an access record with a random device identifier and your browser or app's user-agent so access can be approved or revoked.</p>
<h3>Tester invites</h3>
<p>If you join a test version with an invite code, we store the name the invite was made for, when you joined and last used AI features, and a scrambled (hashed) copy of the access key your phone keeps, never the key itself. The owner can see this list and remove access at any time.</p>

<h3>Food lookups and research references</h3>
<p>Barcode scans send only the barcode number, through our server, to <a href="https://world.openfoodfacts.org">Open Food Facts</a>. Training-research references send search terms (not your personal data) to the U.S. National Library of Medicine's PubMed service.</p>

<h3>Diagnostics and problem reports</h3>
<p>If you turn on <b>Share anonymous diagnostics</b>, the app sends technical facts about failures, such as which feature failed and the app version. Diagnostics never include your workouts, weights, food, Health values, photos or what you say to Coach. They are kept for up to 90 days. When you use <b>Report a problem</b>, we receive what you write and the technical details shown before you send it.</p>

<h3>Purchases</h3>
<p>Payments are handled entirely by Apple; we never see your card details. To confirm what you've bought, our server receives the signed transaction information Apple provides and records which plan your account is entitled to.</p>

<h3>Apple Health</h3>
<p>With your permission, the app can read workouts and heart rate from Apple Health and save finished workouts to it. Health data stays on your device unless you ask Coach to use it, in which case only the details needed for that answer are included in the AI request described above. We don't use Health data for advertising or marketing and don't share it with data brokers.</p>

<h3>Location, camera and microphone</h3>
<p>Outdoor distance tracking uses your location on the device to measure distance; your location isn't sent to us. The camera form coach analyses video on your device. The app asks for the microphone, camera, location, Health and notifications only when you use a feature that needs them, and you can turn each off in iPhone Settings.</p>

<h2>Hosting and security</h2>
<p>Our server runs on Railway in the United States. Connections use HTTPS, passwords are stored only as salted hashes, and each account's data is kept separate from every other account's.</p>

<h2>How long we keep information</h2>
<ul>
<li>On your device: until you delete it, delete the app, or use <b>Delete all data</b>.</li>
<li>Coach account, memories and conversations${CLOUD_BACKUP ? ", and cloud backup copies (newest 5 plus your largest)" : ""}: until you delete your account${CLOUD_BACKUP ? " or the copies" : ""}.</li>
<li>Diagnostics: up to 90 days.</li>
<li>Problem reports: as long as needed to fix the problem.</li>
</ul>

<h2>Your choices</h2>
<ul>
<li><b>Delete your account and data:</b> More → Subscription &amp; account deletion → <b>Delete account &amp; all data</b>. This deletes your Coach account, memories and conversations from our server and your data on this device.</li>
<li><b>Export:</b> Settings → Your data → <b>Save backup to Files</b>.</li>
<li><b>Turn off AI features, diagnostics or Health access</b> at any time in Settings or iPhone Settings.</li>
<li>You can also contact us to access, correct or delete information we hold about you. We'll respond within 30 days.</li>
</ul>

<h2>Children</h2>
<p>${LEGAL.app} isn't directed to children under 13, and we don't knowingly collect their information. If you believe a child has used a Coach account, contact us and we'll delete it.</p>

<h2>Changes</h2>
<p>If we change this policy, we'll update the effective date above and, for significant changes, tell you in the app.</p>

<h2>Contact</h2>
<p>${esc(LEGAL.provider)} · ${contact(email)}</p>`, email);
}

function terms(email) {
  return shell("Terms of Use", `<h1>Terms of Use</h1><p class="meta">Effective ${LEGAL.effective}</p>
<p>These terms are an agreement between you and ${esc(LEGAL.provider)} for your use of ${LEGAL.app}. By using the app you agree to them. If you download it from the App Store, Apple's Licensed Application End User License Agreement also applies.</p>

<h2>Not medical advice</h2>
<p>${LEGAL.app}, including its AI Coach, provides general fitness and nutrition information. It isn't a doctor, physical therapist or dietitian and doesn't diagnose, treat or prevent any condition. Talk to a qualified professional before starting a new exercise or nutrition program, especially if you have an injury, a health condition or are pregnant. Stop exercising and seek help if you feel pain, dizziness, chest discomfort or shortness of breath. You are responsible for exercising safely, using equipment correctly and choosing loads you can handle.</p>

<h2>AI Coach</h2>
<p>AI replies can be wrong or incomplete. Coach shows changes to your workouts and plans for your review before they're saved; check them before you accept. Don't rely on AI replies for medical decisions.</p>

<h2>Your account and content</h2>
<p>You're responsible for keeping your account password safe and for what you enter in the app. You keep ownership of your content. You give us permission to process it only to run the features you use, as described in the <a href="/privacy">Privacy Policy</a>.</p>

<h2>Beta versions</h2>
<p>TestFlight and other pre-release versions may contain bugs, change without notice, or lose data. Keep a backup using Settings → Your data → <b>Save backup to Files</b>.</p>

<h2>Subscriptions</h2>
<p>Some features may require a paid subscription purchased through Apple. Prices and terms are shown before you buy. Subscriptions renew automatically unless you cancel at least 24 hours before the end of the current period, in your Apple account's subscription settings. Refunds are handled by Apple under its policies.</p>

<h2>Acceptable use</h2>
<p>Don't misuse the app: no attempts to break its security, overload its servers, reverse-engineer it beyond what the law allows, use the AI Coach to create harmful content, or access other people's data.</p>

<h2>Availability and changes</h2>
<p>We may change, suspend or stop features, and may update these terms. We'll update the effective date and, for significant changes, tell you in the app. Continuing to use the app means you accept the updated terms.</p>

<h2>Disclaimers and limits</h2>
<p>The app is provided "as is" and "as available", without warranties of any kind to the extent the law allows. To the extent the law allows, we aren't liable for indirect, incidental or consequential damages, injuries from exercise, or lost data, and our total liability is limited to the amount you paid for the app in the 12 months before the claim. Some places don't allow these limits, so they may not apply to you.</p>

<h2>Governing law</h2>
<p>These terms are governed by the laws of the State of ${LEGAL.state}, USA, without regard to conflict-of-law rules, except where the law of your place of residence requires otherwise.</p>

<h2>Contact</h2>
<p>${esc(LEGAL.provider)} · ${contact(email)}</p>`, email);
}

function support(email) {
  return shell("Support", `<h1>BeyondRep Support</h1>
<p>Need help? Here are the quickest ways to get it.</p>
<h2>In the app</h2>
<ul>
<li><b>More → Learning Center</b>: step-by-step guides, tutorials and a hands-free practice workout.</li>
<li><b>More → Help &amp; status</b>: connection checks, microphone and speaker tests, and <b>Report a problem</b>, which sends the details we need to fix it.</li>
<li>Ask Coach: "How do I…?"</li>
</ul>
<h2>Contact</h2>
<p>${contact(email)}. Tell us your iPhone model, iOS version and the BeyondRep version shown in More → What's in this release.</p>
<h2>Before deleting the app</h2>
<p>Your workouts are stored on your phone. Save a backup first: Settings → Your data → <b>Save backup to Files</b>.</p>
<h2>Delete your account</h2>
<p>More → Subscription &amp; account deletion → <b>Delete account &amp; all data</b>, or contact us.</p>
<p><a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Use</a></p>`, email);
}

const PAGES = {"/privacy":privacy, "/terms":terms, "/support":support};
function page(pathname, env = process.env) {
  const fn = PAGES[String(pathname).replace(/\/+$/, "").replace(/\.html$/, "")];
  return fn ? fn(contactEmail(env)) : null;
}
module.exports = {LEGAL, contactEmail, page, PATHS:Object.keys(PAGES), CLOUD_BACKUP};
