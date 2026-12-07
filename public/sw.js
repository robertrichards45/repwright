// Repwright service worker: the app opens and logs workouts with no connection.
const V = "rw-v43";
const SHELL = ["./", "index.html", "brand/emblem-96.webp", "brand/emblem-320.webp", "brand/wordmark.webp", "brand/wordmark-slogan.webp", "brand/banner.webp", "brand/fp/emblem-120.webp", "brand/fp/emblem-240.webp", "brand/fp/emblem-360.webp", "brand/fp/wordmark-480.webp", "brand/fp/wordmark-900.webp", "brand/fp/wordmark-slogan-900.webp", "brand/fp/wordmark-slogan-1350.webp", "brand/fp/header-bg.webp", "brand/fp/metal.webp", "favicon.ico", "db.js", "data.js", "program.js", "guides.js", "exercise-reference.js", "coach-personalities.js", "live-coach.js", "guided-coach.js", "session-adjust.js", "coach-memory.js", "problem-report.js", "guided-session.js", "premium.js", "workout-screenshot.js", "app.js", "pose.js", "squat.mjs", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-180.png"];
SHELL.push("progression.js", "pushup.mjs", "plank.mjs", "barbell-form.mjs");
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(url => new Request(url, {cache:"reload"})))).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== "rw-vendor").map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  if (u.pathname.startsWith("/vendor/")) { // big, versioned files: cache first, keep forever
    e.respondWith(caches.open("rw-vendor").then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  // app files: network first (so updates arrive), fall back to cache offline
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const cp = r.clone(); caches.open(V).then(c => c.put(e.request, cp)); } return r; })
    .catch(() => caches.match(e.request).then(m => m || (e.request.mode === "navigate" ? caches.match("index.html") : Response.error()))));
});
