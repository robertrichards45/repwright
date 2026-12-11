// Camera coach UI. Pose tracking and camera footage stay on-device; optional AI voice only receives cue text.
import {createSquatAnalyzer, frameStatus} from "./squat.mjs";
import {createPushupAnalyzer, pushupFrame} from "./pushup.mjs";
import {createPlankAnalyzer, plankFrame} from "./plank.mjs";
import {createBarbellAnalyzer, benchFrame, deadliftFrame} from "./barbell-form.mjs";
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let landmarker = null, stream = null, raf = 0, rec = null, recChunks = [], recStart = 0, wakeLock = null, stopCue;
let countdownAudio = null;

const SUPPORT = `<table class="reptable"><thead><tr><th>Exercise · angle</th><th>Status</th></tr></thead><tbody>
<tr><td>Bodyweight squat · side view</td><td><span class="tag ok">Rep count, lowering time, bottom pause, depth consistency</span></td></tr>
<tr><td>Bodyweight squat · front view</td><td><span class="tag warn">Rep count only</span></td></tr>
<tr><td>Push-up · side view</td><td><span class="tag">Beta · rep count and elbow angle</span></td></tr>
<tr><td>Plank · side view</td><td><span class="tag">Beta · hold time and hip position</span></td></tr>
<tr><td>Barbell bench press · side view</td><td><span class="tag">Beta · rep count and bottom elbow angle</span></td></tr>
<tr><td>Conventional deadlift · side view</td><td><span class="tag">Beta · rep count and starting torso angle</span></td></tr></tbody></table>`;
const exerciseNames = {"bodyweight-squat":"Bodyweight squat","push-up":"Push-up","plank":"Plank","barbell-bench-press":"Barbell bench press","conventional-deadlift":"Conventional deadlift"};
const GUIDE = `<svg class="guide-fig" viewBox="0 0 420 150" role="img" aria-label="Camera placement: phone at hip height, 6 to 10 feet away, pointing at your side">
<rect x="0" y="128" width="420" height="4" fill="var(--line)"/>
<g fill="none" stroke="var(--ink)" stroke-width="5" stroke-linecap="round"><circle cx="330" cy="30" r="11" fill="var(--ink)"/><path d="M330 42v40M330 82l-6 44M330 82l8 44M330 52l-16 18"/></g>
<rect x="40" y="70" width="16" height="28" rx="3" fill="var(--acc)"/><path d="M48 98v30M40 128h16" stroke="var(--mute)" stroke-width="3"/>
<path d="M60 84 L312 84" stroke="var(--acc)" stroke-dasharray="6 6" stroke-width="2"/>
<text x="186" y="76" text-anchor="middle" font-size="13" fill="var(--ink)" font-weight="700">6–10 ft · side view</text>
<text x="48" y="146" text-anchor="middle" font-size="11" fill="var(--mute)">hip height</text></svg>`;

const framingTips = {
  "bodyweight-squat":"Place the phone at hip height and keep your full side in frame.",
  "push-up":"Place the phone close to floor level. Keep your shoulders, elbows and feet visible from the side.",
  "plank":"Use a floor-level side view that shows your shoulders, hips and feet.",
  "barbell-bench-press":"Film from bench height with your near arm and torso visible. Keep the phone clear of the lifter and equipment.",
  "conventional-deadlift":"Film from the side. Keep your shoulders, hips, knees and ankles visible from setup through lockout."
};

async function loadModel(status) {
  if (landmarker) return landmarker;
  status("Loading the on-device pose model (first time only, about 6 MB)…");
  const {FilesetResolver, PoseLandmarker} = await import("/vendor/mediapipe/vision_bundle.mjs");
  const fs = await FilesetResolver.forVisionTasks("/vendor/mediapipe/wasm");
  const make = delegate => PoseLandmarker.createFromOptions(fs, {baseOptions:{modelAssetPath:"/vendor/pose_landmarker_lite.task", delegate}, runningMode:"VIDEO", numPoses:1, minPoseDetectionConfidence:.5, minPosePresenceConfidence:.5, minTrackingConfidence:.5});
  try { landmarker = await make("GPU"); } catch { landmarker = await make("CPU"); }
  return landmarker;
}
function stopCountdownAudio() {
  countdownAudio?.abort();
  countdownAudio = null;
}
function stop() {
  stopCountdownAudio();
  cancelAnimationFrame(raf); raf = 0;
  if (rec && rec.state !== "inactive") try { rec.stop(); } catch {}
  if (stream) stream.getTracks().forEach(t => t.stop()); stream = null;
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  stopCue?.();
}
window.addEventListener("hashchange", () => {
  if (!location.hash.startsWith("#camera")) stop();
  else stopCountdownAudio();
});

export function mountCoach(root, ctx) {
  stopCue = ctx.stopCue;
  const say = (text, enabled) => { if (enabled) void ctx.speakCue?.(text); };
  const opt = {facing:"user", voice:ctx.settings.voiceCues !== false, record:false};
  opt.exercise = Object.hasOwn(exerciseNames,ctx.exercise) ? ctx.exercise : "bodyweight-squat";
  const isPushup = () => opt.exercise === "push-up";
  const isPlank = () => opt.exercise === "plank";
  const isBench = () => opt.exercise === "barbell-bench-press";
  const isDeadlift = () => opt.exercise === "conventional-deadlift";
  intro();
  function intro() {
    stop();
    root.innerHTML = `<header class="card camera-coach-hero"><h1>Camera coach</h1>
      <span class="tag ok">Video stays on this phone</span>
    </header>
    <section class="card stack camera-setup" aria-labelledby="cameraSetupTitle">
      <h2 id="cameraSetupTitle">Prepare your set</h2>
      <label class="f">Exercise<select id="camExercise">${Object.entries(exerciseNames).map(([id,name])=>`<option value="${id}" ${opt.exercise === id ? "selected" : ""}>${name}</option>`).join("")}</select></label>
      <p class="camera-framing" id="cameraFraming"></p>
      <fieldset class="fs camera-lens"><legend>Camera</legend>
        <label class="radio"><input type="radio" name="fc" value="user" ${opt.facing === "user" ? "checked" : ""}> Front</label>
        <label class="radio"><input type="radio" name="fc" value="environment" ${opt.facing === "environment" ? "checked" : ""}> Rear</label>
      </fieldset>
      <button class="btn pri big" id="go">Open camera</button>
      <label class="switch"><input type="checkbox" id="optVoice" ${opt.voice ? "checked" : ""}> Voice countdown and short cues</label>
      <label class="switch"><input type="checkbox" id="optRec"> Save a clip on this phone</label>
      <p class="small mute">Camera footage and analysis stay on this device. If you allow OpenAI voice, BeyondRep sends the short cue text, not footage or clips.</p>
    </section>
    <details class="card stack camera-details"><summary>Camera placement and supported lifts</summary>
      ${GUIDE}<p class="small mute">Leave room around your full body and use even light. For bench press, push-ups and planks, use the height shown in the exercise tip above.</p>
      <div class="camera-table">${SUPPORT}</div>
    </details>
    <div id="clips"></div>`;
    root.querySelector("#go").onclick = () => { opt.exercise = root.querySelector("#camExercise").value; opt.facing = root.querySelector("input[name=fc]:checked").value; opt.voice = root.querySelector("#optVoice").checked; opt.record = root.querySelector("#optRec").checked; say("Camera coach ready.", opt.voice); openCam(); };
    const exercisePicker = root.querySelector("#camExercise");
    const clipOption = root.querySelector("#optRec");
    const refreshOptions = () => {
      root.querySelector("#cameraFraming").textContent = framingTips[exercisePicker.value];
      clipOption.disabled = exercisePicker.value === "plank";
      if (clipOption.disabled) clipOption.checked = false;
    };
    exercisePicker.onchange = refreshOptions;
    refreshOptions();
    listClips();
  }
  async function openCam() {
    stop();
    root.innerHTML = `<header class="camera-live-heading"><h1>Camera coach</h1><span class="tag">${exerciseNames[opt.exercise]}</span></header><div class="cam-stage" id="stage"><video id="vid" playsinline muted autoplay class="${opt.facing === "user" ? "mirror" : ""}"></video><canvas id="cv" class="${opt.facing === "user" ? "mirror" : ""}"></canvas><div class="cam-hud"><span class="cam-pill" id="viewPill">Checking…</span><span class="cam-pill" id="repPill" hidden>0 reps</span></div><div class="cam-msg" id="msg">Starting camera…</div><div class="cam-big" id="big" hidden></div></div>
    <div class="row camera-live-actions"><button class="btn pri big" id="startSet" disabled>Start set (5 s countdown)</button><button class="btn" id="flip">Switch camera</button><button class="btn ghost" id="cancel">Close</button></div>
    <p class="small mute" id="hint">The set ends by itself after you stand still for 6 seconds, or tap End set.</p>`;
    const msg = t => { const m = root.querySelector("#msg"); if (m) m.textContent = t; };
    if (isPlank()) root.querySelector("#hint").textContent = "Use a floor-level side view. Tap End set when you finish the hold.";
    if (isBench()) root.querySelector("#hint").textContent = "Film from bench height, with the near arm and torso visible. Keep the phone clear of the equipment and lifter.";
    if (isDeadlift()) root.querySelector("#hint").textContent = "Film from the side with shoulders, hips, knees and ankles visible. Start from the normal setup. Only complete rises from a visible starting position count.";
    root.querySelector("#cancel").onclick = intro;
    root.querySelector("#flip").onclick = () => { opt.facing = opt.facing === "user" ? "environment" : "user"; openCam(); };
    try {
      stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:opt.facing, width:{ideal:720}, height:{ideal:1280}}, audio:false});
    } catch (e) {
      root.innerHTML = `<header class="card camera-coach-hero"><h1>Camera coach</h1></header><div class="card stack"><h2>${e && e.name === "NotAllowedError" ? "Camera access wasn't allowed." : "The camera couldn't start."}</h2><p class="small" style="margin:0">That's fine — your workout log works without it. To use the coach later on iPhone: Settings → Safari (or the BeyondRep home-screen app) → Camera → Allow.</p><div class="row"><a class="btn pri" href="#train">Back to my workout</a><button class="btn" id="retry">Try again</button></div></div>`;
      root.querySelector("#retry").onclick = intro; return;
    }
    const vid = root.querySelector("#vid"); vid.srcObject = stream; await vid.play().catch(() => {});
    try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
    try { await loadModel(msg); } catch (e) { msg("The pose model couldn't load (" + e.message + "). Check your connection the first time you use the coach."); return; }
    msg("Step into the frame, side-on to the camera.");
    framing(vid);
  }
  function drawSkeleton(cv, vid, lm, ok) {
    const w = cv.width = vid.videoWidth, h = cv.height = vid.videoHeight; const g = cv.getContext("2d"); g.clearRect(0, 0, w, h);
    if (!lm) return;
    g.strokeStyle = ok ? "#2fbf86" : "#f0954a"; g.lineWidth = Math.max(3, w / 160); g.lineCap = "round";
    [[11,12],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,29],[27,31],[28,30],[28,32],[11,13],[13,15],[12,14],[14,16]].forEach(([a, b]) => { const p = lm[a], q = lm[b]; if ((p.visibility ?? 1) < .4 || (q.visibility ?? 1) < .4) return; g.beginPath(); g.moveTo(p.x * w, p.y * h); g.lineTo(q.x * w, q.y * h); g.stroke(); });
  }
  function framing(vid) {
    const cv = root.querySelector("#cv"), btn = root.querySelector("#startSet"); let goodFor = 0, last = 0;
    const loop = () => {
      if (!stream) return; raf = requestAnimationFrame(loop);
      const now = performance.now(); if (now - last < 66 || vid.readyState < 2) return; last = now;
      const r = landmarker.detectForVideo(vid, now); const lm = r.landmarks && r.landmarks[0];
      const st = (isBench() ? benchFrame : isDeadlift() ? deadliftFrame : isPlank() ? plankFrame : isPushup() ? pushupFrame : frameStatus)(lm, vid.videoWidth, vid.videoHeight);
      drawSkeleton(cv, vid, lm, st.ok);
      const pill = root.querySelector("#viewPill"), m = root.querySelector("#msg");
      if (st.ok) { goodFor++; pill.textContent = st.view === "side" ? "Side view ✓" : "Front view · counting only"; m.textContent = goodFor > 8 ? "Full body visible ✓  Tap Start set when ready." : "Hold still…"; }
      else { goodFor = 0; pill.textContent = "Adjust"; m.textContent = st.msg; }
      btn.disabled = goodFor < 8;
    };
    loop();
    btn.onclick = () => countdown(vid);
  }
  async function countdown(vid) {
    cancelAnimationFrame(raf);
    const button=root.querySelector("#startSet"), activeStream=stream;
    if(!button||button.disabled||!activeStream)return;
    stopCountdownAudio();
    const controller=countdownAudio=new AbortController(), path=location.hash;
    const stillOwned=()=>countdownAudio===controller&&root.isConnected&&vid.isConnected&&
      stream===activeStream&&vid.srcObject===activeStream&&location.hash===path;
    button.disabled=true;
    const big = root.querySelector("#big"); big.hidden = false;
    for (let i = 5; i >= 1; i--) {
      big.textContent = i;
      say(String(i), opt.voice);
      await new Promise(r => setTimeout(r, 1000));
      if (!stillOwned()) return;
    }
    // Browser playback may settle after Go. Stop, camera replacement
    // and navigation must retire the old stream's chime before then.
    void ctx.countdownChime?.(880,controller.signal,false,stillOwned);
    big.textContent = "Go"; say("Go", opt.voice); setTimeout(() => { big.hidden = true; }, 600);
    track(vid);
  }
  function track(vid) {
    const cv = root.querySelector("#cv"); const pill = root.querySelector("#repPill"); pill.hidden = false;
    const startBtn = root.querySelector("#startSet"); startBtn.disabled = false; startBtn.textContent = "End set";
    let ended = false, last = 0, lostSaid = 0; const t0 = performance.now();
    const A = isBench() || isDeadlift() ? createBarbellAnalyzer(opt.exercise) : isPlank() ? createPlankAnalyzer() : isPushup() ? createPushupAnalyzer() : createSquatAnalyzer({cuesEnabled:true, onCue:c => { say(c.text, opt.voice); root.querySelector("#msg").textContent = c.text; }});
    if (opt.record && !isPlank() && window.MediaRecorder) {
      try { const type = ["video/mp4", "video/webm;codecs=vp9", "video/webm"].find(t => MediaRecorder.isTypeSupported(t)); rec = new MediaRecorder(stream, type ? {mimeType:type} : undefined); recChunks = []; rec.ondataavailable = e => e.data.size && recChunks.push(e.data); rec.start(1000); recStart = performance.now(); } catch { rec = null; }
    }
    const end = () => {
      if (ended) return;
      ended = true; cancelAnimationFrame(raf);
      stopCountdownAudio();
      const summary = A.summary();
      if (isPlank()) {
        stop();
        root.innerHTML = `<h1>Plank review</h1><div class="card stack"><b>${summary.tracked.toFixed(1)} seconds clearly tracked</b>${summary.pointers.map(t=>`<p>${esc(t)}</p>`).join("")}</div><button class="btn" id="again">Check another set</button>`;
        root.querySelector("#again").onclick = intro;
        return;
      }
      finish(summary);
    };
    startBtn.onclick = end;
    const loop = () => {
      if (!stream || ended) return; raf = requestAnimationFrame(loop);
      const now = performance.now(); if (now - last < 40 || vid.readyState < 2) return; last = now;
      const r = landmarker.detectForVideo(vid, now); const lm = r.landmarks && r.landmarks[0];
      const out = A.push({t:(now - t0) / 1000, lm, w:vid.videoWidth, h:vid.videoHeight});
      drawSkeleton(cv, vid, lm, out.status.ok);
      const m = root.querySelector("#msg");
      if (!out.status.ok) { m.textContent = out.status.msg; if (out.lost > 1.5 && now - lostSaid > 6000) { say(out.status.msg, opt.voice); lostSaid = now; } }
      else if (out.event && out.event.type === "rep") { pill.textContent = `${A.count} rep${A.count === 1 ? "" : "s"}`; if (!out.event.cue) m.textContent = `Rep ${A.count}`; }
      if (isPlank()) pill.textContent = `${Math.floor(out.elapsed)} s elapsed`;
      else if (A.count > 0 && out.standing > 6) end();
    };
    loop();
  }
  async function finish(s) {
    let clipId = null;
    if (rec) {
      const recRef = rec; rec = null;
      await new Promise(r => { recRef.onstop = r; try { recRef.stop(); } catch { r(); } });
      if (recChunks.length) { clipId = "clip-" + Date.now(); const blob = new Blob(recChunks, {type:recChunks[0].type || "video/mp4"}); await RWDB.put("clips", clipId, {id:clipId, at:Date.now(), ex:exerciseNames[opt.exercise], reps:s.reps.map(r => ({n:r.n, t:r.t0})), blob, offset:0}); }
    }
    stop();
    say(`Set complete. ${s.reps.length} reps.`, opt.voice);
    const good = s.reps.filter(r => !r.lowConf);
    const reliable = s.view === "side" && s.trackedPct >= 85 && good.length >= 2;
    const slowing = reliable && !isPlank() && window.RWGuided?.cameraEvidence(s)?.slowing;
    const focus = reliable ? s.focus || (slowing ? {rep:good.at(-1).n, cue:"Reset before the next rep and aim for a repeatable pace."} : null) : null;
    const flagged = good.find(rep => rep.n === focus?.rep);
    const timeLabel = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2,"0")}`;
    root.innerHTML = `<header class="camera-live-heading"><h1>Set review</h1><span class="tag">${exerciseNames[opt.exercise]}</span></header>
    <div class="card camera-coach-hero"><div class="row between"><div class="kpi"><span class="cam-reps">${s.reps.length}</span><span class="l">reps counted${s.partials ? ` · ${s.partials} partial movement${s.partials > 1 ? "s" : ""} not counted` : ""}</span></div><span class="tag ${s.view === "side" ? "ok" : "warn"}">${s.view === "side" ? "Side view" : "Front view · count only"}</span></div></div>
    <div class="card ai stack"><b>${isPlank() ? "Hold review" : "Next-set feedback"}</b>
    ${flagged ? `<p style="margin:0"><b>${esc(focus.cue)}</b></p><span class="small mute">Rep ${flagged.n} · ${timeLabel(flagged.t0)} into the set</span>` : ""}
    ${!isPlank() && !reliable ? '<p class="small mute">The camera needs a clearer side view before it can give a form correction.</p>' : ""}
    ${(reliable || isPlank() ? s.pointers : []).map((p, i) => `<div class="row between" style="flex-wrap:nowrap;align-items:start"><p style="margin:0">${esc(p)}</p>${s.reps.length >= 2 && ctx.onSaveCue ? `<button class="btn sm" data-save="${i}">Save as reminder</button>` : ""}</div>`).join("")}${s.lowConfReps.length ? `<p class="small mute" style="margin:0">Rep ${s.lowConfReps.join(", ")} ${s.lowConfReps.length > 1 ? "were" : "was"} partly out of view, so I didn't use ${s.lowConfReps.length > 1 ? "them" : "it"} for pointers.</p>` : ""}${s.trackedPct < 70 ? `<p class="small" style="color:var(--warn);margin:0">I could only see you clearly ${s.trackedPct}% of the time. Move the camera back and keep your whole side in frame for better feedback.</p>` : ""}</div>
    ${s.reps.length ? `<div class="card"><h2>Rep by rep</h2><div class="camera-table"><table class="reptable"><thead><tr><th>Rep</th><th>Lowering</th><th>Pause</th><th>Rising</th><th>Knee angle at bottom</th></tr></thead><tbody>${s.reps.map(r => `<tr><td>${r.n}${r.lowConf ? " *" : ""}<br><span class="small mute">${timeLabel(r.t0)}</span></td><td>${r.descent.toFixed(1)} s</td><td>${r.pause.toFixed(1)} s</td><td>${r.ascent.toFixed(1)} s</td><td>${s.view === "side" ? r.minAngle + "°" : "—"}</td></tr>`).join("")}</tbody></table></div><p class="small mute">Times are measured from the camera at about 25 frames a second. Knee angle: smaller = deeper. These describe your movement; they can't tell whether a lift is safe for you.</p></div>` : ""}
    ${clipId ? `<div class="card stack" id="clipBox"></div>` : ""}
    <div class="row camera-live-actions"><button class="btn pri" id="useReps" ${s.reps.length ? "" : "disabled"}>${ctx.hasActive ? `Log ${s.reps.length} reps to my workout` : "Done"}</button><button class="btn" id="again">Another set</button></div>`;
    root.querySelector("#again").onclick = intro;
    if (isPushup() || isBench() || isDeadlift()) {
      const table = [...root.querySelectorAll("table")].find(t => t.querySelector("th"));
      if (table) {
        table.querySelector("th:last-child").textContent = isDeadlift() ? "Starting torso angle" : "Elbow angle at bottom";
        table.closest(".card").querySelector("p").textContent = "Compare only reps filmed from the same fixed side view. The camera does not track bar path or determine lift safety.";
        for (const row of table.rows) {
          row.deleteCell(2);
          if (isDeadlift()) row.deleteCell(1);
        }
      }
    }
    root.querySelectorAll("[data-save]").forEach(b => b.onclick = () => { ctx.onSaveCue(s.pointers[+b.dataset.save], opt.exercise); b.disabled = true; b.textContent = "Saved"; });
    root.querySelector("#useReps").onclick = () => ctx.hasActive ? ctx.onUseReps(s.reps.length, opt.exercise, s) : intro();
    if (clipId) showClip(clipId, root.querySelector("#clipBox"));
  }
  async function showClip(id, box) {
    const c = await RWDB.get("clips", id); if (!c) return;
    const url = URL.createObjectURL(c.blob);
    box.innerHTML = `<b>Your clip</b> <span class="small mute">(saved only on this phone)</span><video id="pv" src="${url}" playsinline controls style="width:100%;border-radius:12px;background:#000"></video><div class="seg" style="flex-wrap:wrap">${c.reps.map(r => `<button data-t="${r.t}">Rep ${r.n}</button>`).join("")}<button id="slow">Slow motion: off</button></div><button class="btn ghost" id="delClip" style="color:var(--acc)">Delete clip</button>`;
    const v = box.querySelector("#pv");
    box.querySelectorAll("[data-t]").forEach(b => b.onclick = () => { v.currentTime = Math.max(0, +b.dataset.t - 0.4); v.play(); });
    box.querySelector("#slow").onclick = e => { v.playbackRate = v.playbackRate === 1 ? 0.5 : 1; e.target.textContent = "Slow motion: " + (v.playbackRate === 1 ? "off" : "½×"); };
    box.querySelector("#delClip").onclick = async () => { await RWDB.del("clips", id); URL.revokeObjectURL(url); box.innerHTML = `<p class="small mute">Clip deleted from this phone.</p>`; };
  }
  async function listClips() {
    const all = (await RWDB.all("clips")).map(x => x[1]).sort((a, b) => b.at - a.at); const el = root.querySelector("#clips"); if (!el || !all.length) return;
    el.innerHTML = `<div class="card"><b>Saved clips (on this phone)</b><div class="list">${all.map(c => `<div class="li"><span class="grow"><b>${esc(c.ex)}</b><span class="small mute">${new Date(c.at).toLocaleString()} · ${c.reps.length} reps</span></span><button class="btn sm" data-view="${c.id}">Watch</button><button class="btn sm ghost" data-del="${c.id}" aria-label="Delete clip">✕</button></div>`).join("")}</div><div id="clipView"></div></div>`;
    el.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => { await RWDB.del("clips", b.dataset.del); listClips(); });
    el.querySelectorAll("[data-view]").forEach(b => b.onclick = () => showClip(b.dataset.view, el.querySelector("#clipView")));
  }
}
