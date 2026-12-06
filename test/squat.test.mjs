import {createSquatAnalyzer, frameStatus} from "../public/squat.mjs";
// Synthetic side-view squatter. Knee angle theta -> landmark positions (normalized, 720x1280 portrait).
const W = 720, H = 1280;
function pose(theta, {feetOut = false, side = true} = {}) {
  const ankle = {x:.5, y:.86}, shin = .22, thigh = .22;
  const shinAng = (90 - (180 - theta) / 2) * Math.PI / 180; // shin leans forward as knee bends
  const knee = {x:ankle.x + Math.cos(shinAng) * shin * H / W * 0 + (180 - theta) / 180 * .12, y:ankle.y - Math.sin(shinAng) * shin};
  // place hip so that angle hip-knee-ankle == theta
  const v = [(ankle.x - knee.x) * W, (ankle.y - knee.y) * H]; const a0 = Math.atan2(v[1], v[0]); const a1 = a0 - theta * Math.PI / 180;
  const hip = {x:knee.x + Math.cos(a1) * thigh * H / W, y:knee.y + Math.sin(a1) * thigh};
  const sh = {x:hip.x + .02, y:hip.y - .25};
  const off = side ? 0.01 : 0.12;
  const lm = Array.from({length:33}, () => ({x:.5, y:.3, visibility:.9}));
  const set = (i, p, dx) => lm[i] = {x:p.x + dx, y:p.y, visibility:.95};
  set(11, sh, -off); set(12, sh, off); set(23, hip, -off); set(24, hip, off); set(25, knee, 0); set(26, knee, .005);
  const ank = feetOut ? {x:ankle.x, y:1.05} : ankle;
  set(27, ank, 0); set(28, ank, .005); set(29, {x:ank.x - .02, y:ank.y + .01}, 0); set(30, {x:ank.x - .02, y:ank.y + .01}, 0); set(31, {x:ank.x + .05, y:ank.y + .01}, 0); set(32, {x:ank.x + .05, y:ank.y + .01}, 0);
  lm[28].visibility = .5; lm[26].visibility = .5; lm[24].visibility = .5;
  return lm;
}
function runSet(reps, opts = {}) {
  const fps = 30; let t = 0; const cues = []; const A = createSquatAnalyzer({onCue:c => cues.push(c)}); const stat = [];
  const hold = (theta, sec, o = {}) => { for (let i = 0; i < sec * fps; i++) { const r = A.push({t, lm:pose(theta, {...opts, ...o}), w:W, h:H}); if (!r.status.ok) stat.push(r.status.msg); t += 1 / fps; } };
  hold(175, 1);
  reps.forEach((r, i) => {
    const o = r.feetOut ? {feetOut:true} : {};
    const n1 = Math.round(r.down * fps); for (let k = 0; k < n1; k++) { A.push({t, lm:pose(175 - (175 - r.depth) * k / n1, {...opts, ...o}), w:W, h:H}); t += 1 / fps; }
    hold(r.depth, r.pause || .2, o);
    const n2 = Math.round(.9 * fps); for (let k = 0; k < n2; k++) { A.push({t, lm:pose(r.depth + (175 - r.depth) * k / n2, {...opts, ...o}), w:W, h:H}); t += 1 / fps; }
    hold(175, .5);
  });
  return {s:A.summary(), cues, stat:[...new Set(stat)]};
}
const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) process.exitCode = 1; };
// sanity: angle reconstruction
const st = frameStatus(pose(100), W, H); ok(Math.abs(st.angle - 100) < 2 && st.view === "side", `angle reconstruct ${st.angle?.toFixed(1)} view ${st.view}`);
// 1 normal set
let r = runSet(Array(5).fill({down:1.4, depth:90}));
ok(r.s.reps.length === 5, `normal set counts 5 reps (got ${r.s.reps.length})`);
ok(r.cues.length === 0, `normal set gives no live cues (got ${r.cues.length})`);
ok(/consistent/.test(r.s.pointers.join()), "normal set pointer: " + r.s.pointers.join(" | "));
// 2 faster set: reps 4-6 rushed
r = runSet([...Array(3).fill({down:1.5, depth:90}), ...Array(3).fill({down:.4, depth:90})]);
ok(r.s.reps.length === 6, `fast set counts 6 (got ${r.s.reps.length})`);
ok(r.cues.some(c => c.key === "fast"), "fast set triggers 'slower descent' cue: " + r.cues.map(c => c.rep + ":" + c.text).join(" | "));
ok(r.cues.length <= 2, "no repeated cue spam (" + r.cues.length + ")");
ok(/came down faster/.test(r.s.pointers.join()), "fast set pointer: " + r.s.pointers.join(" | "));
// 3 shallow later reps
r = runSet([...Array(3).fill({down:1.4, depth:85}), {down:1.4, depth:115}, {down:1.4, depth:118}]);
ok(/shallower/.test(r.s.pointers.join()), "shallow pointer: " + r.s.pointers.join(" | "));
// 4 out of frame: feet leave frame during reps 3-4
r = runSet([{down:1.4, depth:90}, {down:1.4, depth:90}, {down:1.4, depth:90, feetOut:true}, {down:1.4, depth:90, feetOut:true}]);
ok(r.stat.includes("Move the camera back so your feet are visible."), "reframe message: " + r.stat.join(" | "));
ok(r.s.reps.length === 2, `only visible reps counted (got ${r.s.reps.length})`);
// 5 front view: counts but withholds depth/speed pointers
r = runSet(Array(4).fill({down:1.4, depth:90}), {side:false});
ok(r.s.view === "front" && /front/.test(r.s.pointers.join()), "front view handled: " + r.s.view + " | " + r.s.pointers.join(" | "));
// 6 partial range not counted
r = runSet([{down:1, depth:145}, {down:1, depth:90}]);
ok(r.s.reps.length === 1 && r.s.partials === 1, `partial movement not counted (reps ${r.s.reps.length}, partials ${r.s.partials})`);
