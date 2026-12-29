/* BeyondRep Learning Center, spotlight tutorials, contextual help and hands-free practice (onboarding directive).
 * app.js installs it with its helpers (same pattern as premium.js): RWLearnCenter.install({VIEWS, $, $$, esc, ic,
 * sheet, closeSheet, toast, route, routeArg, render, state}). Guides come from learn-kb.js; the practice engine from
 * learn-practice.js.
 * Stored state: one kv record, "learnProgress" — which tutorials were finished, skipped or left part-way, which
 * guides were read and which practice goals were met. Nothing here writes workouts, plans, records or food. */
window.RWLearnCenter = {install(api) {
  "use strict";
  const K = window.RWLearnKB, P = window.RWLearnPractice, RWDB = window.RWDB;
  if (!K || !api?.VIEWS) return null;
  const {VIEWS, $, esc, ic, sheet, closeSheet, toast, route, routeArg, render} = api;
  const app = () => api.state();
  const KEY = "learnProgress";
  const blank = () => ({v:1, tours:{}, read:{}, kbSeen:null, practice:{missions:{}, done:false}, newDismissed:null});
  let LP = blank(), lpLoaded = false, lpStored = false;
  const lpReady = (async () => {
    try {
      const v = await RWDB.get("kv", KEY);
      if (v && typeof v === "object") { LP = {...blank(), ...v, tours:{...(v.tours || {})}, read:{...(v.read || {})}, practice:{missions:{...(v.practice?.missions || {})}, done:!!v.practice?.done}}; lpStored = true; }
    } catch {}
    lpLoaded = true;
  })();
  const save = () => { lpStored = true; return RWDB.put("kv", KEY, LP).catch(() => {}); };
  const reduced = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
  const hasAppData = () => { const {SESS, PROGS} = app(); return (Array.isArray(SESS) && SESS.length > 0) || Object.keys(PROGS || {}).length > 0; };

  /* ---------------- tutorial progress ---------------- */
  function tourStatus(id) {
    const t = K.TOURS[id], r = LP.tours[id];
    if (!t) return {state:"missing"};
    if (!r) return {state:"new", step:0, total:t.steps.length};
    // A tutorial rewritten since it was finished counts as new again ("introduce new features after updates").
    if (r.state === "done" && (r.version || 1) < (t.version || 1)) return {state:"updated", step:0, total:t.steps.length};
    return {state:r.state, step:Math.min(r.step || 0, t.steps.length - 1), total:t.steps.length};
  }
  function setTour(id, state, step) {
    LP.tours[id] = {state, step, version:K.TOURS[id]?.version || 1, at:Date.now()};
    void save();
  }

  /* ---------------- spotlight engine ---------------- */
  let spot = null;
  const visible = el => {
    if (!el || !el.isConnected || el.closest("[hidden]")) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none";
  };
  // A control inside a folded section is shown by opening the section first.
  function unfold(step) {
    if (!step.sel) return;
    const el = document.querySelector(step.sel);
    for (let d = el?.closest("details:not([open])"); d; d = d.parentElement?.closest("details:not([open])")) d.open = true;
  }
  function findTarget(step) {
    unfold(step);
    if (app().ACTIVE && step.activeSel) { const el = [...document.querySelectorAll(step.activeSel)].find(visible); if (el) return {el, text:step.activeText}; }
    if (step.sel) { const el = [...document.querySelectorAll(step.sel)].find(visible); if (el) return {el}; }
    if (step.label) {
      const want = step.label.toLowerCase();
      const nodes = [...document.querySelectorAll("#view button, #view a, #view summary, #view h2, #view h3, #view b, #view label")].filter(visible);
      const exact = nodes.find(n => n.textContent.trim().toLowerCase() === want);
      const loose = exact || nodes.find(n => n.textContent.trim().toLowerCase().startsWith(want));
      if (loose) return {el:loose.closest("button, a, label, summary") || loose};
    }
    return null;
  }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  async function waitFor(fn, ms) { const end = Date.now() + ms; let v; while (!(v = fn()) && Date.now() < end) await wait(60); return v; }
  async function goTo(r) {
    if (!r) return;
    const want = "#" + r;
    if (location.hash !== want) { closeSheet(); if (spot) spot.navigating = true; location.hash = want; }
    await waitFor(() => route() === r.split("/")[0] && $("#view") && !/Loading BeyondRep/.test($("#view").textContent), 2000);
    await wait(80);
    if (spot) spot.navigating = false;
  }
  function endTour(state) {
    if (!spot) return;
    const {id, i} = spot;
    if (state) setTour(id, state, state === "done" ? 0 : i);
    removeEventListener("resize", place); removeEventListener("scroll", place, true);
    spot.root.remove(); const back = spot.returnFocus; spot = null;
    try { back?.focus?.({preventScroll:true}); } catch {}
  }
  function place() {
    if (!spot) return;
    const {root, target} = spot, hole = root.querySelector(".learn-hole"), card = root.querySelector(".learn-card");
    if (!target || !target.isConnected) { hole.hidden = true; card.dataset.pos = "center"; return; }
    const r = target.getBoundingClientRect(), pad = 6;
    hole.hidden = false;
    Object.assign(hole.style, {top:`${Math.max(4, r.top - pad)}px`, left:`${Math.max(4, r.left - pad)}px`, width:`${Math.min(innerWidth - 8, r.width + pad * 2)}px`, height:`${r.height + pad * 2}px`});
    card.dataset.pos = r.top + r.height / 2 < innerHeight / 2 ? "bottom" : "top";
  }
  async function showStep(i) {
    if (!spot) return;
    const t = K.TOURS[spot.id], step = t.steps[i];
    spot.i = i; setTour(spot.id, "active", i);
    if (step.route) await goTo(step.route);
    if (!spot || spot.i !== i) return;
    const hit = findTarget(step) || (step.route ? await waitFor(() => findTarget(step), 1200) : null);
    if (!spot || spot.i !== i) return;
    spot.target = hit?.el || null;
    if (spot.target) { spot.target.scrollIntoView({block:"center", behavior:reduced() ? "auto" : "smooth"}); await wait(reduced() ? 30 : 260); }
    const text = hit ? (hit.text || step.text) : (step.missing || step.text);
    const last = i === t.steps.length - 1;
    spot.root.querySelector(".learn-card").innerHTML = `${step.icon ? `<span class="fp-coach-av" aria-hidden="true">${ic(step.icon, 22)}</span>` : ""}<span class="fp-kicker">STEP ${i + 1} OF ${t.steps.length}</span>
      <h3 id="learnSpotTitle">${esc(step.title)}</h3><p id="learnSpotText">${esc(text)}</p>
      <div class="fp-row">${i ? '<button type="button" class="fp-btn sm" id="tourBack">Back</button>' : ""}<button type="button" class="fp-btn pri sm" id="tourNext">${last ? "Done" : "Next"}</button><button type="button" class="fp-btn sm ghost" id="tourSkip">Skip tour</button></div>`;
    const card = spot.root.querySelector(".learn-card");
    // One transition at a time: a second quick tap must not skip a step.
    const lock = fn => () => { card.querySelectorAll("button").forEach(b => { b.disabled = true; }); fn(); };
    card.querySelector("#tourNext").onclick = lock(() => last ? endTour("done") : void showStep(i + 1));
    card.querySelector("#tourSkip").onclick = lock(() => { endTour("skipped"); toast("Tutorial skipped. Resume it any time in More → Learning Center."); });
    const back = card.querySelector("#tourBack"); if (back) back.onclick = lock(() => void showStep(i - 1));
    place();
    card.querySelector("#tourNext").focus({preventScroll:true});
  }
  async function startTour(id, {from} = {}) {
    const t = K.TOURS[id];
    if (!t) return;
    if (t.needs === "nutrition" && !app().S.settings.nutritionOn) { toast("Turn on Show nutrition in Settings → Features to take this tutorial."); return; }
    endTour(null); closeSheet();
    await lpReady;
    const st = tourStatus(id), i = Number.isInteger(from) ? from : st.state === "active" || st.state === "skipped" ? st.step : 0;
    const root = document.createElement("div");
    root.id = "learnSpot"; root.className = "learn-spot";
    root.innerHTML = `<div class="learn-hole" hidden></div><div class="learn-card fp-tour" role="dialog" aria-modal="true" aria-labelledby="learnSpotTitle" aria-describedby="learnSpotText" data-pos="center"></div>`;
    root.addEventListener("keydown", e => {
      if (e.key === "Escape") { e.preventDefault(); endTour("skipped"); return; }
      if (e.key !== "Tab") return;
      const f = [...root.querySelectorAll("button")]; if (!f.length) return;
      const k = f.indexOf(document.activeElement), n = e.shiftKey ? (k <= 0 ? f.length - 1 : k - 1) : (k + 1) % f.length;
      e.preventDefault(); f[n].focus();
    });
    document.body.appendChild(root);
    spot = {id, i, root, target:null, returnFocus:document.activeElement};
    addEventListener("resize", place); addEventListener("scroll", place, true);
    await showStep(Math.max(0, Math.min(i, t.steps.length - 1)));
  }

  /* ---------------- shared markup ---------------- */
  const statusTag = a => `<span class="tag ${a.status === "available" ? "" : a.status === "partial" ? "gold" : "warn"}">${esc(K.STATUS_TEXT[a.status])}</span>${a.needs ? `<span class="small mute learn-needs">${esc(K.NEEDS_TEXT[a.needs] || "")}</span>` : ""}`;
  const routeHref = r => "#" + r;
  function tourLabel(st) {
    return st.state === "done" ? "Finished" : st.state === "skipped" ? `Skipped at step ${st.step + 1}` : st.state === "active" ? `Step ${st.step + 1} of ${st.total}` : st.state === "updated" ? "Updated" : "New";
  }
  function tourButtons(id) {
    const st = tourStatus(id), title = K.TOURS[id].title;
    const main = st.state === "active" || st.state === "skipped" ? "Resume" : st.state === "done" ? "Repeat" : "Start";
    return `<button type="button" class="btn sm ${main === "Resume" ? "pri" : ""}" data-learn-tour="${id}" ${main === "Repeat" ? 'data-learn-from="0"' : ""} aria-label="${main} tutorial: ${esc(title)}">${main}</button>
      ${st.state === "active" || st.state === "skipped" ? `<button type="button" class="btn sm ghost" data-learn-tour="${id}" data-learn-from="0" aria-label="Start over: ${esc(title)}">Start over</button>` : ""}
      ${st.state !== "new" ? `<button type="button" class="btn sm ghost" data-learn-reset="${id}" aria-label="Reset tutorial: ${esc(title)}">Reset</button>` : ""}`;
  }
  function articleRow(a) {
    return `<a class="li" href="#learn/${a.id}" data-learn-search="${esc(K.norm([a.title, a.summary, ...a.keywords].join(" ")))}"><span class="grow"><b>${esc(a.title)}</b><span class="small mute">${esc(a.summary)}</span></span>${a.status !== "available" ? `<span class="tag ${a.status === "partial" ? "gold" : "warn"}">${a.status === "partial" ? "Partly" : "Not yet"}</span>` : ""}${LP.read[a.id] ? '<span class="small mute" aria-label="Read">✓</span>' : ""}${ic("chev", 15)}</a>`;
  }

  /* ---------------- Learning Center views ---------------- */
  function indexView() {
    const pr = practiceProgress(), firstRun = tourStatus("first-run");
    const fresh = K.newSince(LP.kbSeen);
    return `<div class="stack learn-page">
      <header class="card learn-hero"><span class="fp-kicker">BEYONDREP GUIDE</span><h1>Learning Center</h1>
        <p class="mute">Step-by-step guides, tutorials that point at the real buttons, and a practice workout for hands-free Coach.</p>
        <label class="f">Search guides<input id="learnSearch" type="search" placeholder="Try “scan barcode” or “wake phrase”" autocomplete="off"></label>
        <p class="small mute" id="learnMatches" role="status" hidden></p></header>
      <div id="learnResults" class="card list" hidden></div>
      <section class="learn-start" aria-label="Start here">
        <div class="card stack learn-feature"><div class="row between"><h2>${ic("mic", 20)} Hands-free practice workout</h2><span class="tag ${pr.done === pr.total ? "" : "gold"}">${pr.done} of ${pr.total}</span></div>
          <p class="small mute">Learn to log sets, run rest timers and change your workout by talking — in a pretend workout that never touches your history, records, plan or nutrition.</p>
          <div class="row"><a class="btn pri" href="#learn/practice">${pr.done ? "Continue practice" : "Start practice"}</a><a class="btn ghost" href="#learn/hands-free">Read the guide</a></div></div>
        <div class="card stack"><div class="row between"><h2>${ic("spark", 20)} Quick tour</h2><span class="tag">${esc(tourLabel(firstRun))}</span></div>
          <p class="small mute">Thirty seconds on where everything is.</p><div class="row">${tourButtons("first-run")}</div></div>
      </section>
      ${fresh.length && LP.kbSeen !== null ? `<section class="card stack" aria-label="New guides"><h2>New in this version</h2><div class="list">${fresh.map(articleRow).join("")}</div></section>` : ""}
      <section class="card stack" aria-labelledby="learnToursTitle"><h2 id="learnToursTitle">Tutorials</h2>
        <p class="small mute">Each one highlights the actual controls. Skip whenever you like; BeyondRep remembers where you stopped.</p>
        <div class="list">${Object.entries(K.TOURS).filter(([id]) => id !== "first-run").map(([id, t]) => {
          const st = tourStatus(id);
          return `<div class="li learn-tour"><span class="grow"><b>${esc(t.title)}</b><span class="small mute">${esc(tourLabel(st))}${t.needs === "nutrition" && !app().S.settings.nutritionOn ? " · turn on Show nutrition first" : ""}</span></span><span class="row learn-tour-actions">${tourButtons(id)}</span></div>`;
        }).join("")}</div></section>
      <section class="stack" aria-label="Guides by topic">${K.CATEGORIES.map(c => {
        const list = K.ARTICLES.filter(a => a.cat === c.id);
        return list.length ? `<details class="card learn-topic" data-learn-topic><summary><h2>${ic(c.icon, 20)}<span>${esc(c.label)}</span><span class="small mute">${list.length}</span>${ic("chev", 18)}</h2></summary><div class="list">${list.map(articleRow).join("")}</div></details>` : "";
      }).join("")}</section>
      <footer class="card stack learn-foot"><p class="small mute" style="margin:0">Guides version ${esc(K.KB_VERSION)}. They describe only what this version of BeyondRep does; anything that needs the iPhone app, AI or a later update says so.</p>
        <div class="row"><button type="button" class="btn sm" data-learn-reset-all>Reset all tutorials</button><button type="button" class="btn sm ghost" data-act="reportProblem" data-screen="learn">Report a wrong guide</button></div></footer>
    </div>`;
  }
  function articleView(a) {
    const related = K.ARTICLES.filter(x => x.cat === a.cat && x.id !== a.id).slice(0, 4);
    const nutritionOff = a.needs === "nutrition" && !app().S.settings.nutritionOn;
    return `<div class="stack learn-page learn-article"><a class="btn sm ghost learn-back" href="#learn">${ic("chev", 14)} Learning Center</a>
      <article class="card stack"><div class="row wrap learn-status">${statusTag(a)}</div><h1>${esc(a.title)}</h1><p class="learn-summary">${esc(a.summary)}</p>
        ${nutritionOff ? `<p class="small" role="note">Nutrition is hidden right now. Turn on Show nutrition in Settings → Features first.</p>` : ""}
        <ol class="learn-steps">${a.steps.map(s => `<li>${esc(s)}</li>`).join("")}</ol>
        ${a.tips.length ? `<div class="learn-tips"><b>Tips</b><ul>${a.tips.map(t => `<li>${esc(t)}</li>`).join("")}</ul></div>` : ""}
        ${a.limits ? `<div class="learn-limits" role="note"><b>Good to know</b><p>${esc(a.limits)}</p></div>` : ""}
        <div class="row wrap learn-actions">${a.tour && K.TOURS[a.tour] ? `<button type="button" class="btn pri" data-learn-tour="${a.tour}" data-learn-from="0">Show me</button>` : ""}
          ${a.practice ? `<a class="btn ${a.tour ? "" : "pri"}" href="#learn/practice">Practice it</a>` : ""}
          ${a.route && a.route !== "learn" ? `<a class="btn" href="${routeHref(a.route)}">${esc(a.routeLabel || "Open")}</a>` : ""}</div>
      </article>
      ${related.length ? `<section class="card stack"><h2>Related guides</h2><div class="list">${related.map(articleRow).join("")}</div></section>` : ""}
      <p class="small mute">Something here doesn't match the app? <button type="button" class="linkish" data-act="reportProblem" data-screen="learn">Report it</button>.</p></div>`;
  }

  /* ---------------- hands-free practice ---------------- */
  let practice = null, practiceDraft = "", orb = "idle", orbNote = "", speakReplies = false, recognizer = null, restTick = null;
  const practiceDeps = () => ({guided:window.RWGuided, intent:window.RWCoachIntent});
  const practiceProgress = () => ({done:P ? P.MISSIONS.filter(m => LP.practice.missions[m.id]).length : 0, total:P ? P.MISSIONS.length : 0});
  const speechRec = () => window.SpeechRecognition || window.webkitSpeechRecognition || null;
  function readiness() {
    const h = app().SERVER.health, muted = !!app().S.settings.coachMicMuted, n = window.RW_NATIVE || {};
    const rows = [
      [n.guidedCoach ? true : speechRec() ? true : false, "Voice check-ins", n.guidedCoach ? "This iPhone app uses on-device dictation for check-ins." : speechRec() ? "This browser has speech recognition. Your browser may process audio remotely." : "Not available here. Type check-ins work everywhere; voice needs the iPhone app or a browser with speech recognition."],
      [!muted, "Coach microphone", muted ? "Muted in Settings → Coach settings. Unmute it to use your voice." : "Not muted."],
      [null, "Microphone permission", "Checking…", "learnMicPerm"],
      ["speechSynthesis" in window ? true : false, "Phone voice", "speechSynthesis" in window ? "Your phone can read replies aloud without a connection." : "Not available in this browser."],
      [h ? !!(h.ai && !h.aiPaused) : null, "AI Coach and AI voices", h ? (h.ai && !h.aiPaused ? "Available. Questions Coach can't answer on the phone go to AI." : "Not available right now. Logging, timers and on-phone commands still work.") : "Not checked yet. Open Help & status to check."],
      [n.coachWake === true && app().S.settings.coachWakeEnabled === true ? true : null, "Wake phrase", n.coachWake === true ? (app().S.settings.coachWakeEnabled === true ? "On. Say your wake phrase while BeyondRep is open." : "Off. Turn on Hands-free wake phrase in Coach settings.") : "Needs the installed iPhone app (or browser speech recognition). Tap Voice check-in instead."],
      [null, "Headphones", "BeyondRep can't tell whether headphones are connected. Use ones with a microphone in a loud gym."],
    ];
    return `<div class="list learn-ready">${rows.map(([ok, label, detail, id]) => `<div class="li"><span class="tag ${ok === true ? "" : ok === false ? "warn" : "gold"}" ${id ? `id="${id}Tag"` : ""}>${ok === true ? "OK" : ok === false ? "Off" : "?"}</span><span class="grow"><b>${esc(label)}</b><span class="small mute" ${id ? `id="${id}"` : ""}>${esc(detail)}</span></span></div>`).join("")}</div>`;
  }
  const ORB = {idle:"Ready", listening:"Listening", thinking:"Thinking", speaking:"Speaking", unavailable:"Unavailable"};
  const orbHtml = (state, id = "") => `<div class="fp-voice learn-orb" data-state="${state}" ${id ? `id="${id}"` : ""} aria-hidden="true"><span class="fp-orb"><i></i><i></i><i></i><i></i><i></i></span><b class="fp-voice-state">${ORB[state]}</b></div>`;
  function setOrb(state, note = "") {
    orb = state; orbNote = note;
    const el = $("#practiceOrb"); if (el) { el.dataset.state = state; el.querySelector(".fp-voice-state").textContent = ORB[state]; }
    const st = $("#practiceStatus"); if (st) st.textContent = note || ({idle:"Coach is ready. Say or type what you did.", listening:"Listening… speak now.", thinking:"Working out what you said…", speaking:"Coach is answering.", unavailable:"Voice isn't available. Type instead."})[state];
  }
  function workoutPanel(s) {
    const n = P.nextOpen(s), left = P.restLeft(s, Date.now());
    return `<div class="learn-sim" id="practiceSim">
      ${s.finished ? `<p><b>Practice workout finished.</b></p>` : n ? `<p class="learn-now"><span class="fp-kicker">NOW</span> <b>${esc(n.e.name)}</b> · set ${n.si + 1} of ${n.e.sets.length} · ${n.e.sets[n.si].r} reps at ${n.e.sets[n.si].w} ${s.units}${n.e.each ? " each" : ""}</p>` : "<p><b>Every set is logged.</b> Say “I'm done for today”.</p>"}
      <p class="small" id="practiceRest" role="timer" aria-live="off">${s.onBreak ? "Paused" : left ? `Rest: ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}${s.rest?.paused != null ? " (on hold)" : ""}` : "No rest running"}${s.warmup === "running" ? " · warm-up running" : ""}</p>
      <ul class="learn-sets">${s.exercises.map(e => `<li class="${e.skipped ? "skipped" : ""}"><b>${esc(e.name)}</b> ${e.skipped ? '<span class="small mute">skipped</span>' : e.sets.map(z => `<span class="learn-set ${z.done ? "done" : ""}" title="${z.done ? "Logged" : "Planned"}">${z.r}×${z.w}</span>`).join("")}</li>`).join("")}</ul></div>`;
  }
  function practiceView() {
    if (!P) return `<div class="card empty">The practice workout couldn't load. Reload BeyondRep.</div>`;
    if (!practice) practice = P.create({units:app().S.settings.units});
    const pr = practiceProgress(), listen = !!speechRec() && !app().S.settings.coachMicMuted;
    return `<div class="stack learn-page learn-practice"><a class="btn sm ghost learn-back" href="#learn">${ic("chev", 14)} Learning Center</a>
      <header class="card stack"><span class="fp-kicker">PRACTICE ONLY</span><h1>Hands-free practice workout</h1>
        <p class="small mute">Nothing here is saved to your workouts, history, records, progression, plan or nutrition. Coach understands this practice the same way it understands a real workout.</p></header>
      <section class="card stack" aria-labelledby="practiceReadyTitle"><h2 id="practiceReadyTitle">1. Get ready</h2>${readiness()}
        <div class="row wrap"><button type="button" class="btn sm" data-learn-tour="voice-check" data-learn-from="0">Test microphone and speaker</button><a class="btn sm ghost" href="#settings/coach">Coach settings</a></div></section>
      <section class="card stack" aria-labelledby="practiceLegendTitle"><h2 id="practiceLegendTitle">2. Know what Coach is doing</h2>
        <div class="learn-legend">${Object.keys(ORB).map(k => `<div>${orbHtml(k)}<span class="small mute">${esc({idle:"Waiting for you", listening:"Microphone is open", thinking:"Understanding you", speaking:"Coach is talking", unavailable:"Muted, offline or no permission"}[k])}</span></div>`).join("")}</div>
        <p class="small mute">In a real workout the Guided Coach panel on Train shows the same thing in words, like “Listening for one command…”.</p></section>
      <section class="card stack learn-console" aria-labelledby="practiceRunTitle"><div class="row between"><h2 id="practiceRunTitle">3. Practice</h2><button type="button" class="btn sm ghost" data-learn-practice-reset>New practice workout</button></div>
        ${orbHtml(orb, "practiceOrb")}<p id="practiceStatus" class="small" role="status">${esc(orbNote || "Coach is ready. Say or type what you did.")}</p>
        ${workoutPanel(practice)}
        <div class="learn-log" id="practiceLog" aria-label="Practice conversation" tabindex="0">${practice.log.length ? practice.log.slice(-8).map(x => `<div class="msg u">${esc(x.said)}</div><div class="msg a">${esc(x.reply)}</div>`).join("") : '<p class="small mute">Try “I did eight at one thirty-five”, then “confirm”.</p>'}</div>
        <form id="practiceForm" class="row composer"><input id="practiceIn" type="text" autocomplete="off" aria-label="Say or type to Coach" placeholder="Say it your way…" value="${esc(practiceDraft)}"><button class="btn pri">Send</button>${listen ? `<button type="button" class="btn" id="practiceMic" aria-label="Speak to Coach">${ic("mic", 18)}</button>` : ""}</form>
        <label class="switch"><input type="checkbox" id="practiceSpeak" ${speakReplies ? "checked" : ""} ${"speechSynthesis" in window ? "" : "disabled"}> Read Coach's replies aloud (phone voice)</label>
        ${!listen ? `<p class="small mute">${app().S.settings.coachMicMuted ? "The Coach microphone is muted, so type here." : window.RW_NATIVE?.guidedCoach ? "On iPhone, try your voice with Help & status → Device voice check → Practice a spoken set, then type here." : "Voice isn't available in this browser, so type here."}</p>` : ""}
      </section>
      <section class="card stack" aria-labelledby="practiceGoalsTitle"><div class="row between"><h2 id="practiceGoalsTitle">Practice goals</h2><span class="tag ${pr.done === pr.total ? "" : "gold"}" id="practiceCount">${pr.done} of ${pr.total}</span></div>
        <p class="small mute">Say each one in your own words. The examples are only ideas.</p>
        <ul class="learn-missions">${P.MISSIONS.map(m => `<li class="${LP.practice.missions[m.id] ? "done" : ""}" data-mission="${m.id}"><span class="learn-check" aria-hidden="true">${LP.practice.missions[m.id] ? "✓" : ""}</span><span><b>${esc(m.label)}</b><span class="small mute"> ${esc(m.example)}</span></span><span class="sr-only">${LP.practice.missions[m.id] ? "Done" : "Not done yet"}</span></li>`).join("")}</ul>
        ${pr.done === pr.total ? `<div class="learn-done" role="status"><b>You're ready for a real hands-free workout.</b><p class="small mute">Start a workout, open Workout options, tap Guided Coach, then Start guided workout.</p><a class="btn pri" href="#train">Go to Train</a></div>` : ""}
      </section></div>`;
  }
  function speak(text) {
    if (!speakReplies || !("speechSynthesis" in window) || !text) { setOrb("idle"); return; }
    try {
      speechSynthesis.cancel();
      // Same phone voice, personality and rate as a real guided workout.
      const u = window.RWPersonalities?.deviceCue?.(text.replace(/[“”]/g, ""), app().S.voiceStyle || "motivational", app().S.settings.coachIntensity, window);
      if (!u) { setOrb("idle"); return; }
      u.onend = u.onerror = () => { if (orb === "speaking") setOrb("idle"); };
      setOrb("speaking"); speechSynthesis.speak(u);
    } catch { setOrb("idle"); }
  }
  async function practiceTurn(text) {
    if (!practice || !text.trim()) return;
    setOrb("thinking");
    const r = P.handle(practice, text, practiceDeps());
    practice = r.state; practiceDraft = "";
    let gained = false;
    if (r.mission && !LP.practice.missions[r.mission]) { LP.practice.missions[r.mission] = true; gained = true; }
    if (gained) { LP.practice.done = practiceProgress().done === practiceProgress().total; await save(); }
    if (route() === "learn" && routeArg() === "practice") {
      render();
      $("#practiceIn")?.focus({preventScroll:true});
      const log = $("#practiceLog"); if (log) log.scrollTop = log.scrollHeight;
      if (gained) toast(`Practice goal done: ${P.MISSIONS.find(m => m.id === r.mission).label}.`);
    }
    speak(r.reply);
  }
  function listenOnce() {
    const SR = speechRec();
    if (!SR || app().S.settings.coachMicMuted) { setOrb("unavailable", app().S.settings.coachMicMuted ? "The Coach microphone is muted in Settings." : "Voice isn't available here. Type instead."); return; }
    try { recognizer?.abort?.(); } catch {}
    const rec = new SR(); recognizer = rec;
    rec.lang = navigator.language || "en-US"; rec.interimResults = false; rec.maxAlternatives = 1;
    let heard = false;
    rec.onresult = e => { heard = true; const t = e.results?.[0]?.[0]?.transcript || ""; recognizer = null; void practiceTurn(t); };
    rec.onerror = e => { recognizer = null; setOrb("unavailable", e.error === "not-allowed" || e.error === "service-not-allowed" ? "Microphone access was blocked. Allow it for BeyondRep, or type instead." : e.error === "no-speech" ? "I didn't hear anything. Tap the microphone and try again." : "Voice stopped. Tap the microphone to try again, or type."); };
    rec.onend = () => { if (!heard && orb === "listening") setOrb("idle", "I didn't catch that. Tap the microphone and try again."); };
    setOrb("listening");
    try { rec.start(); } catch { setOrb("unavailable"); }
  }
  async function micPermission() {
    const el = $("#learnMicPerm"), tag = $("#learnMicPermTag");
    if (!el) return;
    let state = null;
    try { state = (await navigator.permissions?.query?.({name:"microphone"}))?.state || null; } catch {}
    const text = state === "granted" ? "Allowed." : state === "denied" ? "Blocked. Allow the microphone for BeyondRep in your phone or browser settings." : state === "prompt" ? "Not asked yet. You'll be asked the first time you use your voice." : "This device doesn't report it. If voice fails, check iPhone Settings → BeyondRep → Microphone.";
    el.textContent = text;
    if (tag) { tag.textContent = state === "granted" ? "OK" : state === "denied" ? "Off" : "?"; tag.className = `tag ${state === "granted" ? "" : state === "denied" ? "warn" : "gold"}`; }
  }

  VIEWS.learn = () => {
    const arg = routeArg();
    if (arg === "practice") return practiceView();
    const a = arg ? K.get(arg) : null;
    return a ? articleView(a) : indexView();
  };
  VIEWS.learn.after = () => {
    clearInterval(restTick); restTick = null;
    const arg = routeArg(), a = arg ? K.get(arg) : null;
    if (a && !LP.read[a.id]) { LP.read[a.id] = Date.now(); void save(); }
    if (arg === "practice") {
      void micPermission();
      const form = $("#practiceForm"), input = $("#practiceIn");
      input.oninput = () => { practiceDraft = input.value; };
      form.onsubmit = e => { e.preventDefault(); const v = input.value.trim(); input.value = ""; if (v) void practiceTurn(v); };
      const mic = $("#practiceMic"); if (mic) mic.onclick = listenOnce;
      const sp = $("#practiceSpeak"); if (sp) sp.onchange = () => { speakReplies = sp.checked; if (!sp.checked) try { speechSynthesis.cancel(); } catch {} };
      const log = $("#practiceLog"); if (log) log.scrollTop = log.scrollHeight;
      restTick = setInterval(() => {
        if (route() !== "learn" || routeArg() !== "practice") { clearInterval(restTick); restTick = null; return; }
        const el = $("#practiceRest"); if (!el || !practice) return;
        const left = P.restLeft(practice, Date.now());
        if (!practice.onBreak && practice.rest?.paused == null) el.textContent = left ? `Rest: ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "No rest running";
      }, 1000);
      return;
    }
    const field = $("#learnSearch");
    if (!field) return;
    field.oninput = () => {
      const q = field.value.trim(), box = $("#learnResults"), status = $("#learnMatches");
      if (!q) { box.hidden = true; status.hidden = true; return; }
      const hits = K.search(q);
      box.innerHTML = hits.length ? hits.map(articleRow).join("") : `<p class="small mute" style="margin:8px">No guide matches. Try fewer words, or ask Coach “how do I …?”.</p>`;
      box.hidden = false; status.hidden = false;
      status.textContent = hits.length ? `${hits.length} guide${hits.length === 1 ? "" : "s"} found` : "No guides match your search.";
    };
  };

  /* ---------------- contextual help and notices ---------------- */
  function helpSheet(id) {
    const a = K.get(id); if (!a) return;
    const box = sheet(`<div class="stack learn-sheet"><div class="row wrap">${statusTag(a)}</div><h3>${esc(a.title)}</h3><p>${esc(a.summary)}</p>
      <ol class="learn-steps">${a.steps.map(s => `<li>${esc(s)}</li>`).join("")}</ol>${a.limits ? `<p class="small mute"><b>Good to know:</b> ${esc(a.limits)}</p>` : ""}
      <div class="row wrap">${a.tour && K.TOURS[a.tour] ? `<button type="button" class="btn pri" data-learn-tour="${a.tour}" data-learn-from="0">Show me</button>` : ""}<a class="btn" href="#learn/${a.id}">Open full guide</a><button type="button" class="btn ghost" data-act="close">Close</button></div></div>`);
    LP.read[a.id] = LP.read[a.id] || Date.now(); void save();
    return box;
  }
  function decorate(r) {
    // No help buttons on a running workout: nothing should compete with logging.
    if (r === "train" && app().ACTIVE) return;
    // The first-run Today card is deliberately calm and capped at ten choices.
    if (r === "today" && !app().S.welcomeDismissed && !Object.keys(app().PROGS).length) return;
    const id = K.SCREEN_HELP[r], h = $("#view h1");
    if (id && h && !$("#view .learn-help")) {
      const a = K.get(id), b = document.createElement("button");
      b.type = "button"; b.className = "learn-help"; b.dataset.learnHelp = id;
      b.setAttribute("aria-label", `Help: ${a.title}`); b.textContent = "?";
      // Beside the heading: in a row layout, right after it; in a stacked (grid or column) layout, the heading and the
      // button share one line so the button doesn't open a gap between the heading and its subtitle.
      const parent = h.parentElement, cs = parent && getComputedStyle(parent);
      const row = cs && /flex/.test(cs.display) && !/column/.test(cs.flexDirection);
      if (row) h.after(b);
      else if (cs && /flex|grid/.test(cs.display)) {
        const line = document.createElement("div");
        line.className = "learn-title";
        h.before(line); line.append(h, b);
      } else { b.classList.add("float"); h.before(b); }
    }
    if (r === "more") void lpReady.then(moreNotice);
  }
  function moreNotice() {
    // Before stored data loads, an existing install looks brand new: wait for the app.
    if (route() !== "more" || $("#learnNew") || !app().loaded) return;
    // Brand-new installs get the welcome instead; installs that existed before the Learning Center get one notice.
    if (LP.kbSeen === null) { if (!lpStored && !hasAppData()) { LP.kbSeen = K.KB_VERSION; void save(); return; } }
    if (LP.newDismissed === K.KB_VERSION) return;
    const fresh = K.newSince(LP.kbSeen);
    if (!fresh.length) return;
    const head = $("#view .more-heading"); if (!head) return;
    head.insertAdjacentHTML("afterend", `<section class="card learn-new" id="learnNew" aria-label="New guides"><div class="row between"><b>${ic("spark", 18)} ${LP.kbSeen === null ? "New: the Learning Center" : `${fresh.length} new guide${fresh.length === 1 ? "" : "s"}`}</b><button type="button" class="btn sm ghost" data-learn-new-dismiss aria-label="Dismiss new guides notice">Dismiss</button></div>
      <p class="small mute" style="margin:4px 0 8px">${LP.kbSeen === null ? "Guides for every feature, tutorials that point at the real buttons, and a hands-free practice workout." : esc(fresh.slice(0, 3).map(a => a.title).join(", "))}</p><a class="btn sm pri" href="#learn">Open Learning Center</a></section>`);
  }
  function chatLinks(learn) {
    const a = learn && K.get(learn.id); if (!a) return "";
    return `<div class="row wrap learn-chat-links"><a class="fp-link" href="#learn/${a.id}">Open the guide</a>${a.route && a.route !== "learn" ? `<a class="fp-link" href="${routeHref(a.route)}">${esc(a.routeLabel || "Take me there")}</a>` : ""}${a.tour && K.TOURS[a.tour] ? `<button type="button" class="linkish" data-learn-tour="${a.tour}" data-learn-from="0">Show me</button>` : ""}</div>`;
  }
  // Coach's on-device answer to "how do I…" questions about the app. Null when it isn't one.
  function coachAnswer(q) {
    const hit = K.answer(q);
    if (!hit) return null;
    const a = hit.article;
    LP.read[a.id] = LP.read[a.id] || Date.now(); void save();
    const lead = a.status === "not-available" ? "" : a.needs === "nutrition" && !app().S.settings.nutritionOn ? "Nutrition is hidden right now (Settings → Features → Show nutrition). " : "";
    return {text:`${lead}${K.chatText(a)}`, learn:{id:a.id}};
  }

  document.addEventListener("click", e => {
    const t = e.target.closest?.("[data-learn-tour],[data-learn-reset],[data-learn-reset-all],[data-learn-help],[data-learn-practice-reset],[data-learn-new-dismiss]");
    if (!t) return;
    e.preventDefault();
    if (t.dataset.learnTour) { const from = t.dataset.learnFrom; void startTour(t.dataset.learnTour, from != null ? {from:Number(from)} : {}); return; }
    if (t.dataset.learnReset) { delete LP.tours[t.dataset.learnReset]; void save().then(() => { if (route() === "learn") render(); toast("Tutorial reset."); }); return; }
    if (t.hasAttribute("data-learn-reset-all")) { LP.tours = {}; void save().then(() => { if (route() === "learn") render(); toast("All tutorials reset."); }); return; }
    if (t.dataset.learnHelp) { helpSheet(t.dataset.learnHelp); return; }
    if (t.hasAttribute("data-learn-practice-reset")) { practice = P.create({units:app().S.settings.units}); setOrb("idle"); render(); return; }
    if (t.hasAttribute("data-learn-new-dismiss")) { LP.newDismissed = K.KB_VERSION; LP.kbSeen = K.KB_VERSION; void save(); $("#learnNew")?.remove(); }
  });
  addEventListener("hashchange", () => {
    // The screen changed under a tutorial (a link, a notification, Back): close it; it resumes from this step later.
    if (spot && !spot.navigating) endTour(null);
    try { recognizer?.abort?.(); } catch {}
    if (!(route() === "learn" && routeArg() === "practice")) try { if (speakReplies) speechSynthesis.cancel(); } catch {}
  });

  const learnApi = {startTour, endTour, tourStatus, decorate, chatLinks, coachAnswer, helpSheet, ready:lpReady,
    progress:() => JSON.parse(JSON.stringify(LP)), get loaded() { return lpLoaded; }};
  window.RWLearn = learnApi;
  return learnApi;
}};
