// Squat analysis from pose landmarks (MediaPipe BlazePose indices). Pure logic — no camera, no DOM — so it can be tested.
// Measures only observable things: rep count, lowering time, bottom pause, rise time, depth (knee angle) and consistency.
const L = {sh:[11,12], hip:[23,24], knee:[25,26], ankle:[27,28], heel:[29,30], toe:[31,32], nose:0};
const TOP = 155, LEAVE = 150, COUNT_MAX_ANGLE = 135, VIS = 0.55;

function ang(a, b, c, w, h) {
  const v1 = [(a.x - b.x) * w, (a.y - b.y) * h], v2 = [(c.x - b.x) * w, (c.y - b.y) * h];
  const d = Math.hypot(...v1) * Math.hypot(...v2); if (!d) return null;
  return Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / d))) * 180 / Math.PI;
}
const median = a => { const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
const inFrame = p => p && p.x > 0.01 && p.x < 0.99 && p.y > 0.01 && p.y < 0.99;
const vis = p => p && (p.visibility ?? 1) >= VIS;

export function frameStatus(lm, w, h) {
  if (!lm || !lm.length) return {ok:false, msg:"I can't see you yet — step into the frame.", code:"none"};
  const sideScore = i => [L.hip, L.knee, L.ankle].reduce((s, k) => s + (lm[k[i]].visibility ?? 1), 0);
  const i = sideScore(0) >= sideScore(1) ? 0 : 1;
  const sh = lm[L.sh[i]], hip = lm[L.hip[i]], knee = lm[L.knee[i]], ankle = lm[L.ankle[i]], heel = lm[L.heel[i]];
  // which view? In a side view the two shoulders (and hips) nearly overlap horizontally.
  const torso = Math.abs((sh.y - hip.y) * h) || 1;
  const shSpread = Math.abs((lm[11].x - lm[12].x) * w) / torso, hipSpread = Math.abs((lm[23].x - lm[24].x) * w) / torso;
  const view = (shSpread + hipSpread) / 2 < 0.42 ? "side" : "front";
  if (!vis(ankle) || !inFrame(ankle) || (heel && heel.y > 0.99)) return {ok:false, side:i, view, msg:"Move the camera back so your feet are visible.", code:"feet"};
  if (!vis(hip) || !inFrame(hip)) return {ok:false, side:i, view, msg:"I lost track of your hips.", code:"hips"};
  if (!vis(knee) || !inFrame(knee)) return {ok:false, side:i, view, msg:"I lost track of your knees — turn so your side faces the camera.", code:"knees"};
  if (!vis(sh) || sh.y < 0.01) return {ok:false, side:i, view, msg:"Move the camera back so your shoulders are in frame.", code:"top"};
  return {ok:true, side:i, view, angle:ang(hip, knee, ankle, w, h)};
}

export function createSquatAnalyzer({onCue = () => {}, cuesEnabled = true} = {}) {
  let state = "top", smooth = null, lastTopT = null, cur = null, lostSince = null, standSince = null;
  const reps = [], partials = [], cueLog = []; let frames = 0, okFrames = 0, views = {side:0, front:0};
  let lastCueRep = -99, lastCueKey = null;
  function maybeCue() {
    if (!cuesEnabled || reps.length < 3) return null;
    const n = reps.length, last2 = reps.slice(-2);
    if (last2.some(r => r.lowConf || r.view !== "side")) return null;
    if (n - lastCueRep < 3 || cueLog.length >= 3) return null;
    const base = reps.slice(0, Math.min(3, n - 2)).filter(r => !r.lowConf);
    if (base.length < 1) return null;
    const bDesc = median(base.map(r => r.descent)), bDepth = median(base.map(r => r.minAngle));
    let key = null, text = null;
    if (last2.every(r => r.descent < bDesc * 0.6 && r.descent < 1.0)) { key = "fast"; text = "Try a slower descent on the next rep."; }
    else if (last2.every(r => r.minAngle > bDepth + 12)) { key = "depth"; text = "Your last two reps were shallower than your first ones."; }
    if (!key || (key === lastCueKey && n - lastCueRep < 6)) return null;
    lastCueRep = n; lastCueKey = key; const c = {rep:n, key, text}; cueLog.push(c); onCue(c); return c;
  }
  function push({t, lm, w, h}) {
    frames++;
    const st = frameStatus(lm, w, h);
    if (!st.ok) { lostSince = lostSince ?? t; if (cur) cur.lowConf = true; return {status:st, lost:t - lostSince}; }
    lostSince = null; okFrames++; views[st.view]++;
    const a = st.angle; if (a == null) return {status:st};
    smooth = smooth == null ? a : smooth * 0.5 + a * 0.5;
    const A = smooth; let event = null;
    if (state === "top") {
      if (A >= TOP) { lastTopT = t; standSince = standSince ?? t; }
      if (A < LEAVE) { state = "down"; standSince = null; cur = {start:lastTopT ?? t, minAngle:A, minT:t, trace:[], view:st.view, lowConf:false}; }
    } else {
      standSince = null;
      if (A < cur.minAngle) { cur.minAngle = A; cur.minT = t; }
      cur.trace.push([t, A]);
      if (A > LEAVE && t - cur.minT > 0.15) {
        const zone = cur.trace.filter(([, v]) => v <= cur.minAngle + 8).map(([x]) => x);
        const bottomStart = zone.length ? zone[0] : cur.minT, bottomEnd = zone.length ? zone[zone.length - 1] : cur.minT;
        const rep = {n:0, t0:cur.start, tBottom:bottomStart, tUp:t, descent:+(bottomStart - cur.start).toFixed(2), pause:+(bottomEnd - bottomStart).toFixed(2), ascent:+(t - bottomEnd).toFixed(2), minAngle:Math.round(cur.minAngle), view:cur.view, lowConf:cur.lowConf};
        if (cur.minAngle <= COUNT_MAX_ANGLE) { rep.n = reps.length + 1; reps.push(rep); event = {type:"rep", rep, cue:maybeCue()}; }
        else partials.push(rep);
        state = "top"; cur = null; lastTopT = t;
      }
    }
    return {status:st, angle:A, event, standing:standSince != null ? t - standSince : 0};
  }
  function summary() {
    const good = reps.filter(r => !r.lowConf);
    const view = views.side >= views.front ? "side" : "front";
    const pointers = [];
    let focus = null;
    if (reps.length < 2) pointers.push(reps.length ? "Only 1 rep was tracked, so there's nothing to compare yet." : "No complete reps were tracked.");
    else if (view !== "side") pointers.push("This was filmed from the front. From this angle I can count reps, but depth and lowering speed need a side view.");
    else {
      const k = Math.ceil(good.length / 2), early = good.slice(0, k), late = good.slice(k);
      if (late.length && early.length) {
        const e = median(early.map(r => r.minAngle)), l2 = late.filter(r => r.minAngle > e + 10);
        if (l2.length >= Math.max(1, Math.ceil(late.length / 2))) {
          focus = {rep:l2[0].n, cue:"Keep your depth consistent with your first reps, within your comfortable range."};
          pointers.push(`Rep${l2.length > 1 ? "s" : ""} ${l2.map(r => r.n).join(", ")} ${l2.length > 1 ? "were" : "was"} shallower than reps ${early.map(r => r.n).join(", ")} (about ${Math.round(median(l2.map(r => r.minAngle)) - e)}° less knee bend).`);
        }
      }
      if (good.length >= 3) {
        const md = median(good.slice(0, Math.ceil(good.length / 2)).map(r => r.descent)); const fast = good.filter(r => r.descent < md * 0.6 && r.descent < 1.0);
        if (fast.length) {
          focus ||= {rep:fast[0].n, cue:"Match the controlled lowering pace of your earlier reps."};
          pointers.push(`Rep${fast.length > 1 ? "s" : ""} ${fast.map(r => r.n).join(", ")} came down faster (${fast.map(r => r.descent.toFixed(1) + " s").join(", ")}) than your usual ${md.toFixed(1)} s.`);
        }
      }
      if (!pointers.length && good.length >= 2) pointers.push(`Depth and lowering speed were consistent across all ${good.length} tracked reps.`);
    }
    const low = reps.filter(r => r.lowConf).map(r => r.n);
    return {reps, partials:partials.length, view, pointers:pointers.slice(0, 2), lowConfReps:low, cues:cueLog, focus, trackedPct:frames ? Math.round(okFrames / frames * 100) : 0};
  }
  return {push, summary, get count() { return reps.length; }};
}
