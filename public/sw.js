// Repwright service worker: the app opens and logs workouts with no connection.
const V = "rw-v567-coach-voice-routing";
const SLOW_MS = 3500;
const SHELL = ["./", "index.html", "fonts/fonts.css", "fonts/barlow-condensed-latin-500-normal.woff2", "fonts/barlow-condensed-latin-600-normal.woff2", "fonts/barlow-condensed-latin-700-normal.woff2", "fonts/exo-2-latin-600-normal.woff2", "fonts/exo-2-latin-700-italic.woff2", "fonts/exo-2-latin-700-normal.woff2", "fonts/inter-latin-400-normal.woff2", "fonts/inter-latin-500-normal.woff2", "fonts/inter-latin-600-normal.woff2", "fonts/inter-latin-700-normal.woff2", "brand/emblem-96.webp", "brand/emblem-320.webp", "brand/wordmark.webp", "brand/wordmark-slogan.webp", "brand/banner.webp", "brand/fp/metal-tile-512.webp", "brand/fp/metal.webp", "brand/fp/mountains-1400.webp", "brand/fp/mountains-800.webp", "brand/fp/mountains-light-1400.webp", "brand/fp/mountains-light-800.webp", "brand/fp/shield-144.webp", "brand/fp/shield-216.webp", "brand/fp/shield-72.webp", "brand/fp/wordmark-480.webp", "brand/fp/wordmark-900.webp", "brand/fp/wordmark-light-480.webp", "brand/fp/wordmark-light-900.webp", "brand/fp/wordmark-light-slogan-1350.webp", "brand/fp/wordmark-light-slogan-900.webp", "brand/fp/wordmark-slogan-1350.webp", "brand/fp/wordmark-slogan-900.webp", "brand/fp/workout-cardio-1200.webp", "brand/fp/workout-cardio-720.webp", "brand/fp/workout-full-body-1200.webp", "brand/fp/workout-full-body-720.webp", "brand/fp/workout-lower-body-1200.webp", "brand/fp/workout-lower-body-720.webp", "brand/fp/workout-recovery-1200.webp", "brand/fp/workout-recovery-720.webp", "brand/fp/workout-upper-body-1200.webp", "brand/fp/workout-upper-body-720.webp", "favicon.ico", "db.js", "data.js", "program.js", "guides.js", "exercise-reference.js", "coach-personalities.js", "live-coach.js", "guided-coach.js", "session-adjust.js", "event-prep.js", "device-checks.js", "health-import.js", "coach-actions.js", "incidents.js", "coach-memory.js", "problem-report.js", "guided-session.js", "premium.js", "workout-screenshot.js", "app.js", "pose.js", "squat.mjs", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-180.png"];
SHELL.push("plan-import.js", "plan-workbook.js", "plan-pdf.js", "plan-image.js", "plan-liftosaur.js", "gym-profiles.js", "backup-integrity.js", "body-measurements.js", "workout-reminders.js", "workout-targets.js", "measurement-session.js", "nutrition-review.js", "workout-phases.js", "gym-equipment-ideas.js", "fitness-test-scoring.js", "fitness-source-directory.js", "fitness-test-intake-core.js", "fitness-tests.js", "progression.js", "program-evidence.js", "program-studio.js", "records.js", "coach-longitudinal.js", "pushup.mjs", "plank.mjs", "barbell-form.mjs");
// Keep the local silent launch effect and owner preview available offline.
SHELL.push("app-update.js", "nutrition-core.js", "meal-plan-builder.js", "my-workouts.js", "hydration.js", "fasting.js", "restaurants.js");
SHELL.push("coach-intent.js", "coach-capabilities.js", "training-load.js", "exercise-art.js", "diagnostics.js", "workout-intent.js", "builder-quality.js", "builder-history.js", "design-premium.css", "design-forged.css", "compat.js", "native-audio.js", "boot-guard.js", "forged-launch.js", "forged-intro.html", "brand/fp/impact-concrete.webp");
// "no-cache" revalidates with the server (ETag): files the page just downloaded come back as 304s instead of a
// second full download competing with the first launch. Updated files still arrive in full.
// The server adds RW_AUTO_SHELL (every app file in public/) and names the cache after the web build, so nobody
// edits V or this list by hand for a release. The hand-written SHELL stays for fonts and artwork.
// SHELL must all arrive (atomic, as before); extra auto-listed files are cached best-effort so one odd file can
// never stop an update from installing.
const EXTRA = (Array.isArray(self.RW_AUTO_SHELL) ? self.RW_AUTO_SHELL : []).filter(url => !SHELL.includes(url));
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(url => new Request(url, {cache:"no-cache"})))
  .then(() => Promise.all(EXTRA.map(url => c.add(new Request(url, {cache:"no-cache"})).catch(() => {}))))).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== "rw-vendor" && k !== "rw-exercise-art-repdb").map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  if (u.pathname.startsWith("/vendor/")) { // big, versioned files: cache first, keep forever
    e.respondWith(caches.open("rw-vendor").then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  // Artwork and fonts: cache first. Each new service worker version re-validates every one of them
  // at install, so a changed asset arrives with the release that changed it; a missing entry falls through to the network.
  if (u.pathname.startsWith("/exercise-art/")) { // exercise illustrations: cache first, fetched when first shown
    e.respondWith(caches.open("rw-exercise-art-repdb").then(async c => {
      const cached = await c.match(e.request);
      if (cached) return cached;
      try {
        const response = await fetch(e.request);
        if (response.ok) await c.put(e.request, response.clone()).catch(() => {});
        return response;
      } catch (error) {
        if (!/^\/exercise-art\/[a-z0-9-]+\/[123]\.webp$/.test(u.pathname)) throw error;
        // Never cache the placeholder: an unseen frame can load when connectivity returns.
        return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>', {
          headers: {"Content-Type": "image/svg+xml", "Cache-Control": "no-store", "X-Exercise-Art": "unavailable"}
        });
      }
    }));
    return;
  }
  if (u.pathname.startsWith("/brand/") || u.pathname.startsWith("/fonts/")) {
    e.respondWith(caches.open(V).then(async c => (await c.match(e.request, {ignoreSearch:true})) ||
      fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  // App files: network first (so updates arrive), falling back to the cache offline. On a connection that is up but
  // not answering, a cached copy is used after SLOW_MS instead of leaving start-up waiting; the network copy still
  // lands in the cache for next time.
  // Revalidate past the browser's HTTP cache so a changed stylesheet or script is never served stale.
  const fresh = fetch(e.request.mode === "navigate" ? e.request : new Request(e.request, {cache: "no-cache"})).then(r => { if (r.ok) { const cp = r.clone(); return caches.open(V).then(c => c.put(e.request, cp)).then(() => r, () => r); } return r; });
  e.waitUntil(fresh.catch(() => {}));
  const cached = () => caches.match(e.request).then(m => m || (e.request.mode === "navigate" ? caches.match("index.html") : null));
  e.respondWith(new Promise(resolve => {
    let done = false;
    const answer = r => { if (!done && r) { done = true; resolve(r); } };
    const slow = setTimeout(() => cached().then(answer, () => {}), SLOW_MS);
    fresh.then(r => { clearTimeout(slow); answer(r); },
      () => { clearTimeout(slow); cached().then(m => answer(m || Response.error()), () => answer(Response.error())); });
  }));
});
