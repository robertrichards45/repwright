/* BeyondRep exercise demonstrations.
   An original jointed 3D figure animated in code: no third-party models, motion files or video,
   so there is nothing to license and nothing to fetch. One movement definition is reused by every
   exercise that shares it. Every movement is marked "awaiting expert review" until a qualified
   reviewer signs it off in REVIEWED below. Exercises the figure cannot show faithfully get no
   animation (assign() returns null) rather than an approximate one. */
(function (root) {
  "use strict";

  /* ---------- vector helpers ---------- */
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const rad = d => d * Math.PI / 180;
  const lerp = (a, b, t) => a + (b - a) * t;

  /* Body proportions in metres (about a 1.78 m adult). */
  const B = {thigh: 0.44, shin: 0.44, ankle: 0.07, upper: 0.29, fore: 0.31, spine: 0.25, hip: 0.10, sh: 0.18, neck: 0.11, head: 0.105, foot: 0.17};

  /* Trunk frame: pitch tips the trunk forward (+) or back (-) about the side axis,
     yaw turns it about the vertical axis, roll leans it sideways. */
  function frame(pitch, yaw = 0, roll = 0) {
    const p = rad(pitch), y = rad(yaw), r = rad(roll);
    let up = [0, Math.cos(p), Math.sin(p)], fwd = [0, -Math.sin(p), Math.cos(p)], side = [1, 0, 0];
    if (r) { const c = Math.cos(r), s = Math.sin(r); const u2 = add(mul(up, c), mul(side, s)), s2 = add(mul(side, c), mul(up, -s)); up = u2; side = s2; }
    if (y) { const c = Math.cos(y), s = Math.sin(y); const rot = v => [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; up = rot(up); fwd = rot(fwd); side = rot(side); }
    return {up, fwd, side};
  }
  const local = (f, o, v) => add(o, add(mul(f.side, v[0]), add(mul(f.up, v[1]), mul(f.fwd, v[2]))));

  /* Two-bone inverse kinematics: joint between root and target, bent toward pole. */
  function ik(rootP, target, a, b, pole) {
    let d = sub(target, rootP); let dl = len(d);
    dl = Math.max(Math.abs(a - b) + 1e-3, Math.min(a + b - 1e-4, dl));
    const dir = norm(d);
    const cosA = (a * a + dl * dl - b * b) / (2 * a * dl), sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    let p = sub(pole, mul(dir, dot(pole, dir)));
    if (len(p) < 1e-6) p = Math.abs(dir[1]) < .9 ? [0, 1, 0] : [0, 0, 1];
    p = norm(p);
    const mid = add(rootP, add(mul(dir, a * cosA), mul(p, a * sinA)));
    return {mid, end: add(mid, mul(norm(sub(add(rootP, mul(dir, dl)), mid)), b))};
  }
  /* Limb from angles in the trunk frame: f = flexion forward, a = sideways, e = bend at the middle joint. */
  function angleLimb(f, rootP, spec, a, b, sign, legs) {
    const dirOf = (ang, abd) => {
      const s = add(mul(f.up, -Math.cos(rad(ang))), mul(f.fwd, Math.sin(rad(ang))));
      return norm(add(mul(s, Math.cos(rad(abd))), mul(f.side, Math.sin(rad(abd)) * sign)));
    };
    const first = dirOf(spec.f, spec.a || 0);
    const mid = add(rootP, mul(first, a));
    const bend = legs ? -spec.e : spec.e;
    const second = dirOf(spec.f + bend, spec.fa != null ? spec.fa : spec.a || 0);
    return {mid, end: add(mid, mul(second, b))};
  }

  /* ---------- solve a pose into joint positions ---------- */
  const DEF = {pel: [0, 0.95, 0], pitch: 0, flex: 0, yaw: 0, roll: 0, hd: 0,
    fL: {w: [-0.12, B.ankle, 0]}, fR: {w: [0.12, B.ankle, 0]},
    hL: {a: {f: 0, a: 8, e: 8}}, hR: {a: {f: 0, a: 8, e: 8}},
    kp: [0, 0.1, 1], ep: [0, -0.4, -1], kpo: 0.25, epo: 0.35};

  function point(spec, fr, org, side) {
    if (spec.w) return spec.w;
    if (spec.t) return local(fr, org, [spec.t[0], spec.t[1], spec.t[2]]);
    return null;
  }
  function solve(pose) {
    const P = Object.assign({}, DEF, pose);
    const low = frame(P.pitch, P.yaw * 0.35, P.roll), up = frame(P.pitch + P.flex, P.yaw, P.roll);
    const pel = P.pel, mid = add(pel, mul(low.up, B.spine));
    const chestO = add(mid, mul(up.up, -B.spine)); // origin of the upper-trunk frame, so trunk offsets read from the pelvis
    const neck = add(mid, mul(up.up, B.spine));
    const hf = frame(P.pitch + P.flex + P.hd, P.yaw, P.roll);
    const head = add(neck, mul(hf.up, B.neck + B.head * .8));
    const J = {pel, mid, neck, head, fr: low, frU: up, face: hf.fwd};
    for (const s of ["L", "R"]) {
      const sign = s === "L" ? -1 : 1;
      const hip = local(low, pel, [B.hip * sign, 0, 0]);
      const sh = local(up, chestO, [B.sh * sign, B.spine * 2 - 0.02, 0]);
      const fs = P["f" + s], hs = P["h" + s];
      const kp = P["kp" + s] || P.kp, ep = P["ep" + s] || P.ep;
      const kpole = norm(add(fs.tp ? mul(local(low, [0, 0, 0], fs.tp), 1) : kp, [sign * P.kpo, 0, 0]));
      let leg;
      if (fs.a) leg = angleLimb(low, hip, fs.a, B.thigh, B.shin, sign, true);
      else leg = ik(hip, point(fs, low, pel), B.thigh, B.shin, kpole);
      const epWorld = hs.tp ? local(up, [0, 0, 0], hs.tp) : ep;
      const epole = norm(add(epWorld, mul(up.side, sign * P.epo)));
      let arm;
      if (hs.a) arm = angleLimb(up, sh, hs.a, B.upper, B.fore, sign, false);
      else arm = ik(sh, point(hs, up, chestO), B.upper, B.fore, epole);
      // Foot: at right angles to the shin, toward the knee's front.
      const shinDir = norm(sub(leg.end, leg.mid));
      let fd = fs.toe ? norm(fs.toe) : null;
      if (!fd) { const kf = sub(kpole, mul(shinDir, dot(kpole, shinDir))); fd = norm(len(kf) > 1e-3 ? kf : low.fwd); }
      fd = norm(add(fd, mul(shinDir, 0.25)));
      Object.assign(J, {["hip" + s]: hip, ["knee" + s]: leg.mid, ["ank" + s]: leg.end, ["toe" + s]: add(leg.end, mul(fd, B.foot)),
        ["sh" + s]: sh, ["elb" + s]: arm.mid, ["hand" + s]: arm.end});
      if (J["toe" + s][1] < 0.008) J["toe" + s][1] = 0.008; // toes rest on the floor, never through it
    }
    return J;
  }

  /* ---------- interpolation ---------- */
  function mixSpec(a, b, t) {
    if (Array.isArray(a)) return a.map((v, i) => lerp(v, b[i], t));
    if (a && typeof a === "object") { const o = {}; for (const k of Object.keys(a)) o[k] = b && k in b ? mixSpec(a[k], b[k], t) : a[k]; return o; }
    return typeof a === "number" && typeof b === "number" ? lerp(a, b, t) : (t < .5 ? a : b);
  }
  // Interpolating joint positions keeps feet and hands on their equipment; mixed spec types fall back to positions.
  function mixJoints(A, Bj, t) {
    const o = {}; for (const k of Object.keys(A)) o[k] = Array.isArray(A[k]) && A[k].length === 3 ? A[k].map((v, i) => lerp(v, Bj[k][i], t)) : A[k];
    // Re-solve each limb so bone lengths stay exact while the end points blend.
    for (const s of ["L", "R"]) {
      const arm = ik(o["sh" + s], o["hand" + s], B.upper, B.fore, sub(o["elb" + s], o["sh" + s]));
      o["elb" + s] = arm.mid; o["hand" + s] = arm.end;
      const leg = ik(o["hip" + s], o["ank" + s], B.thigh, B.shin, sub(o["knee" + s], o["hip" + s]));
      o["knee" + s] = leg.mid; o["ank" + s] = leg.end;
    }
    return o;
  }
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  function sameShape(a, b) {
    for (const k of ["fL", "fR", "hL", "hR"]) { const x = a[k] || DEF[k], y = b[k] || DEF[k]; if (Object.keys(x)[0] !== Object.keys(y)[0]) return false; }
    return true;
  }

  /* ---------- motion library ---------- */
  const W = (x, y, z) => ({w: [x, y, z]}), T = (s, u, f, extra) => Object.assign({t: [s, u, f]}, extra || {}), A = (f, a, e, fa) => ({a: {f, a: a || 0, e: e || 0, fa}});
  const sym = (pose, key, spec) => { pose[key + "L"] = spec(-1); pose[key + "R"] = spec(1); return pose; };
  const feet = (w, z = 0.02, y = B.ankle) => ({fL: W(-w, y, z), fR: W(w, y, z)});
  const handsT = (s, u, f, tp) => ({hL: T(-s, u, f, tp && {tp}), hR: T(s, u, f, tp && {tp})});
  const handsW = (s, y, z) => ({hL: W(-s, y, z), hR: W(s, y, z)});
  const handsA = (f, a, e, fa) => ({hL: A(f, a, e, fa), hR: A(f, a, e, fa)});
  const P = (...parts) => Object.assign({}, ...parts);
  const LOWER = ["Lower with control", "in"], DRIVE = ["Drive up", "out"], PRESS = ["Press", "out"], PULL = ["Pull", "out"], RETURN = ["Return with control", "in"];
  // Two-position movements: k = [start, end], t = [to end, hold, back, hold] seconds.
  const two = (S, E, t, labels, extra) => Object.assign({keys: [
    {pose: S, d: t[0], hold: t[3], label: labels[0][0], breath: labels[0][1]},
    {pose: E, d: t[2], hold: t[1], label: labels[1][0], breath: labels[1][1]}]}, extra || {});

  const backBar = handsT(0.40, 0.49, -0.07, [0, -1, -0.4]);
  const frontRack = handsA(78, 16, 150, 4);
  const gobletH = handsT(0.06, 0.34, 0.22, [0, -1, 0.3]);
  const hang = handsA(0, 6, 4);
  const standF = feet(0.15);

  const M = {};
  M.squat_back = two(P({pel: [0, 0.93, 0], pitch: 8}, feet(0.17), backBar), P({pel: [0, 0.55, -0.19], pitch: 42}, feet(0.17), backBar),
    [2.2, 0.3, 1.3, 0.6], [LOWER, DRIVE], {props: ["barbell"], view: 35, ground: "feet"});
  M.squat_front = two(P({pel: [0, 0.93, 0], pitch: 4}, feet(0.17), frontRack), P({pel: [0, 0.50, -0.13], pitch: 22}, feet(0.17), frontRack),
    [2.2, 0.3, 1.3, 0.6], [LOWER, DRIVE], {props: ["barbell"], view: 35});
  M.squat_goblet = two(P({pel: [0, 0.93, 0], pitch: 4}, feet(0.18), gobletH), P({pel: [0, 0.48, -0.12], pitch: 24}, feet(0.18), gobletH),
    [2.2, 0.3, 1.3, 0.6], [LOWER, DRIVE], {props: ["goblet"], view: 35});
  M.squat_sides = two(P({pel: [0, 0.93, 0], pitch: 4}, feet(0.16), hang), P({pel: [0, 0.53, -0.17], pitch: 34}, feet(0.16), handsA(34, 10, 4)),
    [2.2, 0.3, 1.3, 0.6], [LOWER, DRIVE], {props: ["dumbbells"], view: 35});
  M.squat_bw = two(P({pel: [0, 0.94, 0], pitch: 3}, feet(0.17), handsA(12, 6, 10)), P({pel: [0, 0.50, -0.17], pitch: 34}, feet(0.17), handsA(110, 6, 0)),
    [2.0, 0.3, 1.2, 0.5], [LOWER, DRIVE], {view: 35});
  M.wall_sit = two(P({pel: [0, 0.52, -0.30], pitch: 0}, feet(0.16, 0.14), handsA(10, 12, 10)), P({pel: [0, 0.515, -0.30], pitch: 0}, feet(0.16, 0.14), handsA(10, 12, 10)),
    [3, 0, 3, 0], [["Hold — breathe steadily", "steady"], ["Hold — breathe steadily", "steady"]], {props: ["wall"], view: 70, hold: true});
  M.jump_squat = {keys: [
    {pose: P({pel: [0, 0.93, 0], pitch: 4}, feet(0.16), handsA(10, 8, 10)), d: 0.9, hold: 0.2, label: "Dip", breath: "in"},
    {pose: P({pel: [0, 0.62, -0.13], pitch: 30}, feet(0.16), handsA(-30, 8, 10)), d: 0.35, hold: 0, label: "Jump", breath: "out"},
    {pose: P({pel: [0, 1.17, 0.02], pitch: 0}, feet(0.16, 0.02, 0.30), handsA(150, 10, 10)), d: 0.4, hold: 0, label: "Land softly", breath: "in"},
    {pose: P({pel: [0, 0.70, -0.10], pitch: 22}, feet(0.16), handsA(20, 8, 10)), d: 0.8, hold: 0.3, label: "Absorb and reset", breath: "in"}], view: 35};
  M.legpress = two(P({pel: [0, 0.48, 0], pitch: -48}, sym({}, "f", s => W(0.16 * s, 1.0, 0.62)), handsW(0.30, 0.45, 0.05)),
    P({pel: [0, 0.48, 0], pitch: -48}, sym({}, "f", s => W(0.16 * s, 0.82, 0.30)), handsW(0.30, 0.45, 0.05)),
    [2.2, 0.3, 1.3, 0.5], [LOWER, ["Press the platform", "out"]], {props: ["legpress"], view: 75, kp: [0, 1, 0.2]});
  M.leg_ext = two(P({pel: [0, 0.55, 0], pitch: -8}, sym({}, "f", s => A(90, 4, 90)), handsW(0.24, 0.50, 0.10)),
    P({pel: [0, 0.55, 0], pitch: -8}, sym({}, "f", s => A(90, 4, 5)), handsW(0.24, 0.50, 0.10)),
    [1.2, 0.6, 2.0, 0.3], [["Straighten the knees", "out"], LOWER], {props: ["seat", "shinpad"], view: 80});
  M.leg_curl_seated = two(P({pel: [0, 0.55, 0], pitch: -8}, sym({}, "f", s => A(90, 4, 8)), handsW(0.24, 0.50, 0.10)),
    P({pel: [0, 0.55, 0], pitch: -8}, sym({}, "f", s => A(90, 4, 95)), handsW(0.24, 0.50, 0.10)),
    [1.2, 0.5, 2.0, 0.3], [["Curl the heels under", "out"], RETURN], {props: ["seat", "heelpad"], view: 80});
  M.leg_curl_lying = two(P({pel: [0, 0.62, 0], pitch: 90}, sym({}, "f", s => A(0, 3, 0)), handsT(0.25, 0.50, -0.10)),
    P({pel: [0, 0.62, 0], pitch: 90}, sym({}, "f", s => A(0, 3, 100)), handsT(0.25, 0.50, -0.10)),
    [1.2, 0.5, 2.0, 0.3], [["Curl the heels up", "out"], RETURN], {props: ["benchProne", "heelpadLying"], view: 85});
  M.nordic = two(P({pel: [0, 0.62, 0], pitch: 0}, sym({}, "f", s => W(0.12 * s, 0.10, -0.42)), handsA(50, 10, 70)),
    P({pel: [0, 0.40, 0.33], pitch: 65}, sym({}, "f", s => W(0.12 * s, 0.10, -0.42)), handsA(120, 10, 70)),
    [3.0, 0.2, 1.5, 0.6], [["Lower as slowly as you can", "in"], ["Catch and push back up", "out"]], {props: ["pad"], view: 85, kp: [0, -1, 0.1]});
  M.split_squat = two(P({pel: [0, 0.90, 0], pitch: 4}, {fL: W(-0.11, B.ankle, 0.34), fR: W(0.11, 0.10, -0.42), fRtoe: 1}, hang),
    P({pel: [0, 0.56, -0.02], pitch: 8}, {fL: W(-0.11, B.ankle, 0.34), fR: W(0.11, 0.10, -0.42)}, hang),
    [2.0, 0.3, 1.3, 0.4], [LOWER, DRIVE], {props: ["dumbbells"], view: 80, rearToe: "R"});
  M.bulgarian = two(P({pel: [0, 0.94, 0.02], pitch: 6}, {fL: W(-0.11, B.ankle, 0.40), fR: W(0.11, 0.46, -0.48)}, hang),
    P({pel: [0, 0.58, -0.02], pitch: 16}, {fL: W(-0.11, B.ankle, 0.40), fR: W(0.11, 0.46, -0.48)}, hang),
    [2.0, 0.3, 1.3, 0.4], [LOWER, DRIVE], {props: ["dumbbells", "benchRear"], view: 80, rearToe: "R"});
  M.reverse_lunge = {keys: [
    {pose: P({pel: [0, 0.94, 0.08], pitch: 3}, {fL: W(-0.11, B.ankle, 0.10), fR: W(0.11, B.ankle, 0.10)}, hang), d: 1.6, hold: 0.2, label: "Step back and lower", breath: "in"},
    {pose: P({pel: [0, 0.56, -0.02], pitch: 8}, {fL: W(-0.11, B.ankle, 0.36), fR: W(0.11, 0.10, -0.44)}, hang), d: 1.2, hold: 0.3, label: "Drive back to standing", breath: "out"}],
    props: ["dumbbells"], view: 80, rearToe: "R"};
  M.lateral_lunge = two(P({pel: [0, 0.92, 0], pitch: 4}, feet(0.42), handsA(0, 6, 4)),
    P({pel: [-0.28, 0.52, -0.10], pitch: 32}, {fL: W(-0.42, B.ankle, 0.02), fR: W(0.42, B.ankle, 0.02)}, handsA(40, 4, 10)),
    [2.0, 0.3, 1.3, 0.4], [["Sit back into one hip", "in"], ["Push back to the middle", "out"]], {view: 10, props: ["dumbbells"]});
  M.stepup = {keys: [
    {pose: P({pel: [0, 0.93, -0.12], pitch: 4}, {fL: W(-0.11, 0.48, 0.20), fR: W(0.11, B.ankle, -0.12)}, hang), d: 1.4, hold: 0.3, label: "Drive through the top foot", breath: "out"},
    {pose: P({pel: [0, 1.36, 0.18], pitch: 2}, {fL: W(-0.11, 0.48, 0.20), fR: W(0.11, 0.49, 0.16)}, hang), d: 1.8, hold: 0.2, label: "Step down with control", breath: "in"}],
    props: ["dumbbells", "box"], view: 80};
  M.deadlift = two(P({pel: [0, 0.62, -0.20], pitch: 58}, feet(0.13, 0.06), handsW(0.24, 0.25, 0.10)),
    P({pel: [0, 0.95, 0.01], pitch: 0}, feet(0.13, 0.06), handsW(0.24, 0.72, 0.10)),
    [1.4, 0.4, 2.0, 0.6], [["Push the floor away", "hold"], ["Hinge back down", "in"]], {props: ["barbellFloor"], view: 80, ep: [0, 0, -1]});
  M.sumo = two(P({pel: [0, 0.58, -0.10], pitch: 40}, feet(0.36, 0.04), handsW(0.16, 0.25, 0.10)),
    P({pel: [0, 0.93, 0.01], pitch: 0}, feet(0.36, 0.04), handsW(0.16, 0.73, 0.10)),
    [1.4, 0.4, 2.0, 0.6], [["Push the floor away", "hold"], ["Hinge back down", "in"]], {props: ["barbellFloor"], view: 30});
  M.trapbar = two(P({pel: [0, 0.58, -0.10], pitch: 40}, feet(0.13, 0.02), handsW(0.27, 0.30, 0.02)),
    P({pel: [0, 0.95, 0.0], pitch: 0}, feet(0.13, 0.02), handsW(0.27, 0.73, 0.02)),
    [1.4, 0.4, 2.0, 0.6], [["Push the floor away", "hold"], ["Hinge back down", "in"]], {props: ["trapbar"], view: 45});
  M.rack_pull = two(P({pel: [0, 0.82, -0.12], pitch: 40}, feet(0.13, 0.06), handsW(0.24, 0.50, 0.11)),
    P({pel: [0, 0.95, 0.01], pitch: 0}, feet(0.13, 0.06), handsW(0.24, 0.72, 0.10)),
    [1.2, 0.4, 1.8, 0.6], [["Drive the hips through", "hold"], ["Lower to the pins", "in"]], {props: ["barbell", "pins"], view: 80, ep: [0, 0, -1]});
  M.rdl = two(P({pel: [0, 0.94, 0.01], pitch: 0}, feet(0.12, 0.06), handsW(0.23, 0.72, 0.10)),
    P({pel: [0, 0.86, -0.20], pitch: 72}, feet(0.12, 0.06), handsW(0.23, 0.42, 0.13)),
    [2.2, 0.3, 1.4, 0.5], [["Push the hips back", "in"], ["Squeeze the glutes to stand", "out"]], {props: ["barbell"], view: 80, ep: [0, 0, -1]});
  M.good_morning = two(P({pel: [0, 0.94, 0], pitch: 2}, feet(0.15, 0.04), backBar), P({pel: [0, 0.88, -0.20], pitch: 75}, feet(0.15, 0.04), backBar),
    [2.2, 0.2, 1.4, 0.5], [["Push the hips back", "in"], ["Squeeze the glutes to stand", "out"]], {props: ["barbell"], view: 80});
  M.sl_rdl = two(P({pel: [0, 0.94, 0.0], pitch: 0}, {fL: W(-0.09, B.ankle, 0.0), fR: A(-6, 2, 12)}, handsA(0, 4, 4)),
    P({pel: [0, 0.88, -0.10], pitch: 80}, {fL: W(-0.09, B.ankle, 0.0), fR: A(0, 2, 4)}, handsA(80, 4, 4)),
    [2.2, 0.3, 1.5, 0.5], [["Reach the hips back on one leg", "in"], ["Stand tall", "out"]], {props: ["dumbbells"], view: 80});
  M.kb_swing = two(P({pel: [0, 0.80, -0.15], pitch: 62}, feet(0.20, 0.04), {hL: W(-0.03, 0.42, -0.10), hR: W(0.03, 0.42, -0.10)}),
    P({pel: [0, 0.95, 0.02], pitch: -2}, feet(0.20, 0.04), {hL: W(-0.03, 1.34, 0.62), hR: W(0.03, 1.34, 0.62)}),
    [0.55, 0.15, 0.55, 0.1], [["Snap the hips forward", "out"], ["Let it fall, hinge", "in"]], {props: ["kbBoth"], view: 80});
  M.back_ext = two(P({pel: [0, 1.00, 0], pitch: 125}, sym({}, "f", s => W(0.12 * s, 0.20, -0.55)), handsT(0.06, 0.44, 0.12, [0, 0, -1])),
    P({pel: [0, 1.00, 0], pitch: 45}, sym({}, "f", s => W(0.12 * s, 0.20, -0.55)), handsT(0.06, 0.44, 0.12, [0, 0, -1])),
    [1.3, 0.5, 2.0, 0.3], [["Lift to a straight line", "out"], ["Lower with control", "in"]], {props: ["hyper45"], view: 85, kp: [0, 1, 0]});
  M.hip_thrust = two(P({pel: [0, 0.30, 0.05], pitch: -45}, feet(0.16, 0.48), handsW(0.24, 0.36, 0.06)),
    P({pel: [0, 0.48, 0.10], pitch: -86}, feet(0.16, 0.48), handsW(0.24, 0.54, 0.10)),
    [1.2, 0.7, 1.8, 0.3], [["Drive the hips up", "out"], LOWER], {props: ["barbellHips", "benchBack"], view: 85});
  M.glute_bridge = two(P({pel: [0, 0.12, 0.0], pitch: -90}, feet(0.15, 0.40), handsW(0.24, 0.13, 0.03)),
    P({pel: [0, 0.34, 0.05], pitch: -60, flex: -20}, feet(0.15, 0.40), handsW(0.24, 0.32, 0.06)),
    [1.2, 0.7, 1.8, 0.3], [["Drive the hips up", "out"], LOWER], {props: ["barbellHips", "mat"], view: 85});
  M.calf_raise = two(P({pel: [0, 0.95, 0]}, feet(0.12, 0.0), handsA(0, 8, 6)), P({pel: [0, 1.06, 0]}, feet(0.12, 0.0, 0.18), handsA(0, 8, 6)),
    [1.0, 1.0, 2.0, 0.6], [["Rise onto the balls of the feet", "out"], ["Lower into a full stretch", "in"]], {view: 80, flatFoot: true, props: ["step"]});
  M.calf_seated = two(P({pel: [0, 0.48, 0], pitch: 0}, feet(0.12, 0.40, 0.11), handsW(0.16, 0.56, 0.38)), P({pel: [0, 0.48, 0], pitch: 0}, feet(0.12, 0.40, 0.21), handsW(0.16, 0.66, 0.38)),
    [1.0, 1.0, 2.0, 0.6], [["Rise onto the balls of the feet", "out"], ["Lower into a full stretch", "in"]], {view: 80, flatFoot: true, props: ["seat", "kneepad"]});
  const benchArms = (y) => sym({ep: [0, -1, 0]}, "h", s => W(0.27 * s, y, -0.32));
  M.bench = two(P({pel: [0, 0.52, 0.10], pitch: -90, flex: -6, hd: 0}, feet(0.26, 0.50), benchArms(1.15)), P({pel: [0, 0.52, 0.10], pitch: -90, flex: -6}, feet(0.26, 0.50), sym({ep: [0, -1, 0.3]}, "h", s => W(0.26 * s, 0.75, -0.20))),
    [2.0, 0.4, 1.2, 0.4], [["Lower to the lower chest", "in"], PRESS], {props: ["barbell", "bench"], view: 55, epo: 0.6});
  M.db_bench = two(P({pel: [0, 0.52, 0.10], pitch: -90, flex: -6}, feet(0.26, 0.50), sym({ep: [0, -1, 0]}, "h", s => W(0.20 * s, 1.15, -0.30))),
    P({pel: [0, 0.52, 0.10], pitch: -90, flex: -6}, feet(0.26, 0.50), sym({ep: [0, -1, 0.2]}, "h", s => W(0.30 * s, 0.80, -0.26))),
    [2.0, 0.3, 1.2, 0.4], [["Lower until the elbows are just below the bench", "in"], PRESS], {props: ["dumbbells", "bench"], view: 55, epo: 0.6});
  M.incline = two(P({pel: [0, 0.50, 0.12], pitch: -55}, feet(0.26, 0.48), sym({ep: [0, -1, 0]}, "h", s => W(0.27 * s, 1.50, -0.12))),
    P({pel: [0, 0.50, 0.12], pitch: -55}, feet(0.26, 0.48), sym({ep: [0, -1, 0.3]}, "h", s => W(0.26 * s, 1.14, -0.16))),
    [2.0, 0.4, 1.2, 0.4], [["Lower to the upper chest", "in"], PRESS], {props: ["barbell", "inclineBench"], view: 55, epo: 0.6});
  M.chest_press = two(P({pel: [0, 0.55, 0], pitch: -10}, feet(0.18, 0.40), sym({ep: [0, -1, -0.3]}, "h", s => T(0.24 * s, 0.38, 0.18))),
    P({pel: [0, 0.55, 0], pitch: -10}, feet(0.18, 0.40), sym({ep: [0, -1, -0.3]}, "h", s => T(0.20 * s, 0.38, 0.62))),
    [1.2, 0.3, 2.0, 0.3], [PRESS, ["Return with control", "in"]], {props: ["seatBack", "handles"], view: 60, epo: 0.6});
  M.pushup = two(P({pel: [0, 0.38, 0.0], pitch: 76}, feet(0.10, -0.85, 0.05), sym({ep: [0, 0.2, -1]}, "h", s => W(0.24 * s, 0.02, 0.62))),
    P({pel: [0, 0.25, 0.0], pitch: 84}, feet(0.10, -0.85, 0.05), sym({ep: [0, 0.2, -1]}, "h", s => W(0.24 * s, 0.02, 0.62))),
    [1.2, 0.4, 1.8, 0.3], [["Press the floor away", "out"], ["Lower the chest", "in"]], {view: 80, epo: 0.45, toeDown: true, kp: [0, -1, 0]});
  M.dip = two(P({pel: [0, 1.05, 0], pitch: 4}, sym({}, "f", s => A(10, 2, 60)), sym({ep: [0, 0, -1]}, "h", s => W(0.26 * s, 1.30, 0.06))),
    P({pel: [0, 0.78, 0.00], pitch: 22}, sym({}, "f", s => A(10, 2, 60)), sym({ep: [0, 0, -1]}, "h", s => W(0.26 * s, 1.30, 0.08))),
    [2.0, 0.3, 1.2, 0.4], [LOWER, PRESS], {props: ["dipbars"], view: 80, epo: 0.2});
  M.bench_dip = two(P({pel: [0, 0.44, 0.12], pitch: 2}, feet(0.12, 0.70), sym({ep: [0, 0, -1]}, "h", s => W(0.20 * s, 0.46, -0.10))),
    P({pel: [0, 0.22, 0.12], pitch: 8}, feet(0.12, 0.70), sym({ep: [0, 0, -1]}, "h", s => W(0.20 * s, 0.46, -0.10))),
    [2.0, 0.3, 1.2, 0.4], [LOWER, PRESS], {props: ["benchBehind"], view: 80, epo: 0.1});
  M.db_fly = two(P({pel: [0, 0.52, 0.10], pitch: -90, flex: -6}, feet(0.26, 0.50), handsA(90, 2, 12)),
    P({pel: [0, 0.52, 0.10], pitch: -90, flex: -6}, feet(0.26, 0.50), handsA(90, 80, 22, 70)),
    [2.0, 0.3, 1.4, 0.4], [["Open the arms in a wide arc", "in"], ["Hug the weights back together", "out"]], {props: ["dumbbellsH", "bench"], view: 15});
  M.cable_fly = two(P({pel: [0, 0.93, 0.05], pitch: 14}, {fL: W(-0.12, B.ankle, 0.25), fR: W(0.12, B.ankle, -0.15)}, handsA(60, 78, 18)),
    P({pel: [0, 0.93, 0.05], pitch: 14}, {fL: W(-0.12, B.ankle, 0.25), fR: W(0.12, B.ankle, -0.15)}, handsA(78, 6, 16)),
    [1.2, 0.5, 2.0, 0.3], [["Bring the hands together", "out"], ["Open into the stretch", "in"]], {props: ["cablesSide"], view: 25});
  M.pec_deck = two(P({pel: [0, 0.55, 0], pitch: -4}, feet(0.18, 0.40), handsA(85, 75, 80, 55)),
    P({pel: [0, 0.55, 0], pitch: -4}, feet(0.18, 0.40), handsA(85, 8, 80, 2)),
    [1.2, 0.5, 2.0, 0.3], [["Squeeze the pads together", "out"], ["Open into the stretch", "in"]], {props: ["seatBack"], view: 20});
  M.ohp = two(P({pel: [0, 0.95, 0], pitch: -2}, feet(0.15, 0.02), sym({ep: [0, -1, 0.8]}, "h", s => T(0.24 * s, 0.50, 0.16))),
    P({pel: [0, 0.95, 0], pitch: -3}, feet(0.15, 0.02), sym({ep: [0, 0.2, 1]}, "h", s => T(0.24 * s, 1.08, 0.02))),
    [1.3, 0.3, 2.0, 0.4], [PRESS, ["Lower to the collarbones", "in"]], {props: ["barbell"], view: 75, epo: 0.2});
  M.db_press = two(P({pel: [0, 0.55, 0], pitch: -6}, feet(0.18, 0.40), sym({ep: [0, -1, 0.2]}, "h", s => T(0.30 * s, 0.56, 0.06))),
    P({pel: [0, 0.55, 0], pitch: -6}, feet(0.18, 0.40), sym({ep: [0, 0.3, 0.6]}, "h", s => T(0.16 * s, 1.08, 0.04))),
    [1.3, 0.3, 2.0, 0.4], [PRESS, LOWER], {props: ["dumbbells", "seatBack"], view: 25, epo: 0.6});
  M.landmine_press = two(P({pel: [0, 0.95, 0], pitch: 8}, {fL: W(-0.13, B.ankle, 0.20), fR: W(0.13, B.ankle, -0.20)}, {hL: T(-0.06, 0.50, 0.16), hR: T(0.06, 0.50, 0.16)}),
    P({pel: [0, 0.95, 0], pitch: 12}, {fL: W(-0.13, B.ankle, 0.20), fR: W(0.13, B.ankle, -0.20)}, {hL: T(-0.04, 0.80, 0.56), hR: T(0.04, 0.80, 0.56)}),
    [1.2, 0.3, 2.0, 0.4], [PRESS, LOWER], {props: ["landmine"], view: 80});
  M.lateral_raise = two(P({pel: [0, 0.95, 0], pitch: 6}, standF, handsA(8, 10, 14)), P({pel: [0, 0.95, 0], pitch: 6}, standF, handsA(12, 86, 14)),
    [1.2, 0.4, 2.0, 0.3], [["Lift out to the sides", "out"], LOWER], {props: ["dumbbells"], view: 15});
  M.front_raise = two(P({pel: [0, 0.95, 0], pitch: 3}, standF, handsA(4, 8, 6)), P({pel: [0, 0.95, 0], pitch: 3}, standF, handsA(88, 8, 6)),
    [1.2, 0.4, 2.0, 0.3], [["Lift to shoulder height", "out"], LOWER], {props: ["dumbbells"], view: 75});
  M.upright_row = two(P({pel: [0, 0.95, 0], pitch: 3}, standF, sym({ep: [0, 1, 0]}, "h", s => T(0.12 * s, 0.10, 0.12))),
    P({pel: [0, 0.95, 0], pitch: 3}, standF, sym({ep: [0, 1, 0]}, "h", s => T(0.12 * s, 0.40, 0.14))),
    [1.2, 0.4, 2.0, 0.3], [["Lead with the elbows", "out"], LOWER], {props: ["barbell"], view: 25, epo: 1.2});
  M.rear_fly = two(P({pel: [0, 0.88, -0.14], pitch: 70}, feet(0.14, 0.04), handsA(85, 8, 14)), P({pel: [0, 0.88, -0.14], pitch: 70}, feet(0.14, 0.04), handsA(92, 82, 14)),
    [1.2, 0.5, 2.0, 0.3], [["Sweep the arms out wide", "out"], LOWER], {props: ["dumbbells"], view: 20});
  M.reverse_pec = two(P({pel: [0, 0.55, 0], pitch: 6}, feet(0.18, 0.40), handsA(88, 6, 4)), P({pel: [0, 0.55, 0], pitch: 6}, feet(0.18, 0.40), handsA(92, 84, 4)),
    [1.2, 0.5, 2.0, 0.3], [["Sweep the handles back", "out"], RETURN], {props: ["seat"], view: 20});
  M.pull_apart = two(P({pel: [0, 0.95, 0]}, standF, handsA(88, 10, 4)), P({pel: [0, 0.95, 0]}, standF, handsA(90, 84, 4)),
    [1.0, 0.5, 1.6, 0.3], [["Pull the band apart", "out"], RETURN], {props: ["bandHands"], view: 15});
  M.face_pull = two(P({pel: [0, 0.95, 0], pitch: -6}, {fL: W(-0.13, B.ankle, 0.08), fR: W(0.13, B.ankle, -0.10)}, handsA(88, 10, 4)),
    P({pel: [0, 0.95, 0], pitch: -6}, {fL: W(-0.13, B.ankle, 0.08), fR: W(0.13, B.ankle, -0.10)}, handsA(95, 80, 115, 10)),
    [1.2, 0.5, 2.0, 0.3], [["Pull toward the face, elbows high", "out"], RETURN], {props: ["cableFront"], view: 30, cableY: 1.6});
  M.bent_row = two(P({pel: [0, 0.82, -0.14], pitch: 60}, feet(0.13, 0.05), sym({ep: [0, 0, -1]}, "h", s => T(0.24 * s, 0.10, 0.38))),
    P({pel: [0, 0.82, -0.14], pitch: 60}, feet(0.13, 0.05), sym({ep: [0, 0, -1]}, "h", s => T(0.24 * s, 0.34, 0.20))),
    [1.0, 0.4, 2.0, 0.3], [["Row to the lower ribs", "out"], LOWER], {props: ["barbell"], view: 80, epo: 0.2});
  M.db_row = two(P({pel: [0, 0.84, -0.10], pitch: 78}, {fL: W(-0.12, 0.52, -0.05), fR: W(0.18, B.ankle, -0.05)}, {hL: W(-0.16, 0.50, 0.42), hR: T(0.20, 0.10, 0.42)}),
    P({pel: [0, 0.84, -0.10], pitch: 78}, {fL: W(-0.12, 0.52, -0.05), fR: W(0.18, B.ankle, -0.05)}, {hL: W(-0.16, 0.50, 0.42), hR: T(0.22, 0.30, 0.15)}),
    [1.0, 0.4, 2.0, 0.3], [["Row the elbow to the hip", "out"], LOWER], {props: ["dumbbellR", "benchUnder"], view: 60, ep: [0, 0, -1], epo: 0.1, kp: [0, -0.4, 1]});
  M.seal_row = two(P({pel: [0, 0.78, 0.0], pitch: 88}, sym({}, "f", s => A(0, 6, 10)), sym({ep: [0, 0, -1]}, "h", s => T(0.24 * s, 0.46, 0.56))),
    P({pel: [0, 0.78, 0.0], pitch: 88}, sym({}, "f", s => A(0, 6, 10)), sym({ep: [0, 0, -1]}, "h", s => T(0.24 * s, 0.28, 0.14))),
    [1.0, 0.4, 2.0, 0.3], [["Row the elbows back", "out"], LOWER], {props: ["barbell", "benchHigh"], view: 80, epo: 0.2});
  M.cable_row = two(P({pel: [0, 0.30, 0], pitch: 14}, feet(0.14, 0.70, 0.22), sym({ep: [0, -0.3, -1]}, "h", s => T(0.09 * s, 0.34, 0.66))),
    P({pel: [0, 0.30, 0], pitch: -4}, feet(0.14, 0.70, 0.22), sym({ep: [0, -0.3, -1]}, "h", s => T(0.10 * s, 0.26, 0.20))),
    [1.0, 0.5, 2.0, 0.3], [["Row to the belly", "out"], ["Reach forward", "in"]], {props: ["rowSeat", "cableRow"], view: 85, epo: 0.15, kp: [0, 1, 0.3]});
  M.pullup = two(P({pel: [0, 1.10, 0], pitch: -2}, sym({}, "f", s => A(10, 2, 30)), sym({ep: [0, -1, 0]}, "h", s => W(0.32 * s, 2.25, 0.04))),
    P({pel: [0, 1.52, -0.04], pitch: -12}, sym({}, "f", s => A(20, 2, 40)), sym({ep: [0, -1, 0]}, "h", s => W(0.32 * s, 2.25, 0.04))),
    [1.2, 0.4, 2.2, 0.3], [["Pull the chest to the bar", "out"], ["Lower to a full hang", "in"]], {props: ["pullbar"], view: 150, epo: 0.9});
  M.chinup = Object.assign({}, M.pullup, {keys: M.pullup.keys.map(k => ({...k, pose: {...k.pose, hL: W(-0.17, 2.25, 0.04), hR: W(0.17, 2.25, 0.04), ep: [0, -1, 0.6], epo: 0.2}}))});
  M.pulldown = two(P({pel: [0, 0.55, 0], pitch: -10}, feet(0.18, 0.40), sym({ep: [0, -1, 0]}, "h", s => W(0.34 * s, 1.86, 0.10))),
    P({pel: [0, 0.55, 0], pitch: -16}, feet(0.18, 0.40), sym({ep: [0, -1, 0]}, "h", s => W(0.30 * s, 1.28, 0.10))),
    [1.0, 0.4, 2.0, 0.3], [["Pull to the upper chest", "out"], ["Let the arms rise fully", "in"]], {props: ["seat", "kneepad", "latbar"], view: 150, epo: 0.9});
  M.straight_pulldown = two(P({pel: [0, 0.94, -0.06], pitch: 22}, feet(0.13, 0.02), handsA(112, 8, 10)), P({pel: [0, 0.94, -0.06], pitch: 22}, feet(0.13, 0.02), handsA(12, 8, 10)),
    [1.2, 0.5, 2.0, 0.3], [["Sweep the bar to the thighs", "out"], RETURN], {props: ["cableFrontHigh"], view: 80});
  M.pullover = two(P({pel: [0, 0.52, 0.10], pitch: -90, flex: -6}, feet(0.26, 0.50), handsA(90, 2, 18)), P({pel: [0, 0.52, 0.10], pitch: -90, flex: -6}, feet(0.26, 0.50), handsA(170, 2, 22)),
    [2.0, 0.4, 1.4, 0.3], [["Lower behind the head", "in"], ["Pull back over the chest", "out"]], {props: ["dbCenter", "bench"], view: 85});
  M.curl = two(P({pel: [0, 0.95, 0]}, standF, handsA(0, 6, 8)), P({pel: [0, 0.95, 0]}, standF, handsA(10, 6, 140)),
    [1.2, 0.4, 2.2, 0.3], [["Curl without swinging", "out"], LOWER], {props: ["dumbbells"], view: 70});
  M.curl_bar = two(P({pel: [0, 0.95, 0]}, standF, handsA(0, 10, 8, 4)), P({pel: [0, 0.95, 0]}, standF, handsA(10, 10, 140, 4)),
    [1.2, 0.4, 2.2, 0.3], [["Curl without swinging", "out"], LOWER], {props: ["barbell"], view: 70});
  M.preacher = two(P({pel: [0, 0.60, 0], pitch: 18}, feet(0.16, 0.30), handsA(50, 10, 10)), P({pel: [0, 0.60, 0], pitch: 18}, feet(0.16, 0.30), handsA(50, 10, 120)),
    [1.2, 0.4, 2.2, 0.3], [["Curl to the top", "out"], ["Lower almost straight", "in"]], {props: ["barbell", "preacherPad"], view: 80});
  M.incline_curl = two(P({pel: [0, 0.50, 0.12], pitch: -50}, feet(0.20, 0.46), handsA(-20, 8, 6)), P({pel: [0, 0.50, 0.12], pitch: -50}, feet(0.20, 0.46), handsA(-15, 8, 135)),
    [1.2, 0.4, 2.2, 0.3], [["Curl while the elbows stay back", "out"], LOWER], {props: ["dumbbells", "inclineBench"], view: 80});
  M.pressdown = two(P({pel: [0, 0.95, 0], pitch: 10}, feet(0.13, 0.04), handsA(15, 6, 110, 2)), P({pel: [0, 0.95, 0], pitch: 10}, feet(0.13, 0.04), handsA(12, 6, 8, 2)),
    [1.0, 0.5, 2.0, 0.3], [["Press down to straight arms", "out"], ["Let the hands rise", "in"]], {props: ["cableFrontHigh"], view: 80, cableBar: true});
  M.oh_ext = two(P({pel: [0, 0.55, 0], pitch: -4}, feet(0.18, 0.40), handsA(168, 6, 140)), P({pel: [0, 0.55, 0], pitch: -4}, feet(0.18, 0.40), handsA(168, 6, 6)),
    [1.2, 0.4, 2.2, 0.3], [["Straighten the elbows overhead", "out"], ["Lower behind the head", "in"]], {props: ["dbCenter", "seatBack"], view: 80});
  M.skull = two(P({pel: [0, 0.52, 0.10], pitch: -90, flex: -6}, feet(0.26, 0.50), handsA(100, 6, 6, 2)), P({pel: [0, 0.52, 0.10], pitch: -90, flex: -6}, feet(0.26, 0.50), handsA(105, 6, 125, 2)),
    [2.0, 0.3, 1.2, 0.3], [["Lower toward the forehead", "in"], ["Straighten the elbows", "out"]], {props: ["barbell", "bench"], view: 80});
  M.kickback = two(P({pel: [0, 0.84, -0.10], pitch: 78}, {fL: W(-0.12, 0.52, -0.05), fR: W(0.18, B.ankle, -0.05)}, {hL: W(-0.16, 0.50, 0.42), hR: A(-15, 4, 95)}),
    P({pel: [0, 0.84, -0.10], pitch: 78}, {fL: W(-0.12, 0.52, -0.05), fR: W(0.18, B.ankle, -0.05)}, {hL: W(-0.16, 0.50, 0.42), hR: A(-15, 4, 2)}),
    [1.0, 0.5, 2.0, 0.3], [["Straighten the elbow back", "out"], RETURN], {props: ["dumbbellR", "benchUnder"], view: 75, kp: [0, -0.4, 1]});
  M.shrug = two(P({pel: [0, 0.95, 0]}, standF, handsA(0, 10, 4)), P({pel: [0, 0.95, 0], shrug: 1}, standF, handsA(0, 10, 4)),
    [1.0, 1.0, 1.8, 0.3], [["Shrug straight up", "out"], LOWER], {props: ["dumbbells"], view: 20});
  M.carry = {keys: [
    {pose: P({pel: [0, 0.94, 0]}, {fL: W(-0.11, B.ankle, 0.22), fR: W(0.11, B.ankle, -0.18)}, hang), d: 0.55, hold: 0, label: "Walk tall, short steps", breath: "steady"},
    {pose: P({pel: [0, 0.96, 0]}, {fL: W(-0.11, 0.16, 0.0), fR: W(0.11, B.ankle, 0.0)}, hang), d: 0.55, hold: 0, label: "Walk tall, short steps", breath: "steady"},
    {pose: P({pel: [0, 0.94, 0]}, {fL: W(-0.11, B.ankle, -0.18), fR: W(0.11, B.ankle, 0.22)}, hang), d: 0.55, hold: 0, label: "Walk tall, short steps", breath: "steady"},
    {pose: P({pel: [0, 0.96, 0]}, {fL: W(-0.11, B.ankle, 0.0), fR: W(0.11, 0.16, 0.0)}, hang), d: 0.55, hold: 0, label: "Walk tall, short steps", breath: "steady"}], props: ["dumbbells"], view: 75};
  M.plank = two(P({pel: [0, 0.36, 0], pitch: 80}, feet(0.10, -0.86, 0.04), sym({ep: [0, -1, -0.2]}, "h", s => W(0.12 * s, 0.05, 0.80))),
    P({pel: [0, 0.365, 0], pitch: 80}, feet(0.10, -0.86, 0.04), sym({ep: [0, -1, -0.2]}, "h", s => W(0.12 * s, 0.05, 0.80))),
    [2.5, 0, 2.5, 0], [["Hold — brace and breathe", "steady"], ["Hold — brace and breathe", "steady"]], {view: 85, hold: true, forearms: true, toeDown: true, kp: [0, -1, 0], props: ["mat"]});
  M.dead_bug = two(P({pel: [0, 0.12, 0], pitch: -90}, sym({}, "f", s => A(90, 4, 90)), handsA(90, 6, 4)),
    P({pel: [0, 0.12, 0], pitch: -90}, {fL: A(90, 4, 90), fR: A(12, 4, 6)}, {hL: A(172, 6, 4), hR: A(90, 6, 4)}),
    [1.8, 0.3, 1.4, 0.3], [["Reach opposite arm and leg away", "out"], ["Return without arching", "in"]], {view: 70, props: ["mat"]});
  M.bird_dog = two(P({pel: [0, 0.62, 0], pitch: 90}, sym({}, "f", s => A(90, 2, 90)), handsA(90, 6, 2)),
    P({pel: [0, 0.62, 0], pitch: 90}, {fL: A(90, 2, 90), fR: A(0, 2, 2)}, {hL: A(178, 4, 2), hR: A(90, 6, 2)}),
    [1.6, 0.6, 1.6, 0.3], [["Reach opposite arm and leg long", "out"], ["Return with control", "in"]], {view: 75, kp: [0, -1, 0.2], props: ["mat"]});
  M.side_plank = two(P({pel: [0, 0.30, 0], pitch: 0, roll: 74}, {fL: W(-0.80, 0.10, 0.04), fR: W(-0.80, 0.16, -0.04)}, {hL: W(-0.03, 0.02, 0.10), hR: A(0, 6, 4)}),
    P({pel: [0, 0.31, 0], pitch: 0, roll: 74}, {fL: W(-0.80, 0.10, 0.04), fR: W(-0.80, 0.16, -0.04)}, {hL: W(-0.03, 0.02, 0.10), hR: A(0, 6, 4)}),
    [2.5, 0, 2.5, 0], [["Hold — hips high, breathe", "steady"], ["Hold — hips high, breathe", "steady"]], {view: 0, hold: true, forearms: true, props: ["mat"]});
  M.hollow = two(P({pel: [0, 0.12, 0], pitch: -90, flex: 18}, sym({}, "f", s => A(22, 2, 2)), handsA(170, 6, 2)),
    P({pel: [0, 0.12, 0], pitch: -90, flex: 19}, sym({}, "f", s => A(23, 2, 2)), handsA(170, 6, 2)),
    [2.5, 0, 2.5, 0], [["Hold — low back pressed down", "steady"], ["Hold — low back pressed down", "steady"]], {view: 85, hold: true, props: ["mat"]});
  M.crunch = two(P({pel: [0, 0.12, 0], pitch: -90}, feet(0.13, 0.36), handsT(0.10, 0.56, 0.06, [0, 0, 1])),
    P({pel: [0, 0.12, 0], pitch: -90, flex: 34}, feet(0.13, 0.36), handsT(0.10, 0.56, 0.06, [0, 0, 1])),
    [1.0, 0.5, 1.8, 0.3], [["Curl the ribs toward the hips", "out"], ["Lower slowly", "in"]], {view: 85, props: ["mat"]});
  M.situp = two(P({pel: [0, 0.12, 0], pitch: -90}, feet(0.13, 0.40), handsT(0.18, 0.40, 0.20)),
    P({pel: [0, 0.12, 0], pitch: -10, flex: 10}, feet(0.13, 0.40), handsT(0.18, 0.40, 0.20)),
    [1.4, 0.3, 2.0, 0.3], [["Sit all the way up", "out"], ["Lower with control", "in"]], {view: 85, props: ["mat"]});
  M.cable_crunch = two(P({pel: [0, 0.55, 0], pitch: 12}, sym({}, "f", s => A(12, 6, 92)), handsT(0.06, 0.60, 0.10, [0, -1, 0])),
    P({pel: [0, 0.55, 0], pitch: 30, flex: 40}, sym({}, "f", s => A(30, 6, 92)), handsT(0.06, 0.60, 0.10, [0, -1, 0])),
    [1.2, 0.5, 2.0, 0.3], [["Curl the ribs to the hips", "out"], ["Rise with control", "in"]], {view: 80, props: ["cableOverhead"], kneel: true});
  M.leg_raise = two(P({pel: [0, 1.10, 0], pitch: -2}, sym({}, "f", s => A(4, 2, 4)), handsW(0.30, 2.25, 0.04)),
    P({pel: [0, 1.15, 0.03], pitch: -14, flex: 10}, sym({}, "f", s => A(96, 2, 6)), handsW(0.30, 2.25, 0.04)),
    [1.3, 0.4, 2.2, 0.3], [["Raise the legs, curl the pelvis", "out"], ["Lower without swinging", "in"]], {view: 80, props: ["pullbar"], epo: 0.9});
  M.knee_raise = two(P({pel: [0, 1.10, 0], pitch: -2}, sym({}, "f", s => A(4, 2, 4)), handsW(0.30, 2.25, 0.04)),
    P({pel: [0, 1.14, 0.03], pitch: -12, flex: 10}, sym({}, "f", s => A(110, 2, 110)), handsW(0.30, 2.25, 0.04)),
    [1.2, 0.4, 2.0, 0.3], [["Bring the knees up", "out"], ["Lower without swinging", "in"]], {view: 80, props: ["pullbar"], epo: 0.9});
  M.russian_twist = two(P({pel: [0, 0.12, 0], pitch: -40, yaw: -35}, sym({}, "f", s => A(52, 8, 12)), handsT(0.04, 0.38, 0.30)),
    P({pel: [0, 0.12, 0], pitch: -40, yaw: 35}, sym({}, "f", s => A(52, 8, 12)), handsT(0.04, 0.38, 0.30)),
    [1.0, 0.2, 1.0, 0.2], [["Turn the ribs, not just the arms", "out"], ["Turn to the other side", "out"]], {view: 10, props: ["mat"]});
  M.pallof = two(P({pel: [0, 0.94, 0], pitch: 3}, feet(0.18, 0.02), handsT(0.03, 0.42, 0.16, [0, -1, -0.2])),
    P({pel: [0, 0.94, 0], pitch: 3}, feet(0.18, 0.02), handsT(0.03, 0.42, 0.58, [0, -1, -0.2])),
    [1.2, 1.2, 1.4, 0.3], [["Press out and resist the twist", "out"], ["Bring the hands back to the chest", "in"]], {view: 10, props: ["cableSide"], epo: 0.1});
  M.rollout = two(P({pel: [0, 0.55, -0.05], pitch: 35}, sym({}, "f", s => W(0.12 * s, 0.07, -0.42)), handsW(0.12, 0.10, 0.36)),
    P({pel: [0, 0.38, 0.30], pitch: 78}, sym({}, "f", s => W(0.12 * s, 0.07, -0.42)), handsW(0.12, 0.10, 1.05)),
    [2.0, 0.3, 1.5, 0.3], [["Roll out without the back sagging", "in"], ["Pull back with the abs", "out"]], {view: 85, props: ["wheel", "mat"], kneel: true});
  M.woodchop = two(P({pel: [0, 0.92, 0], pitch: 6, yaw: 40}, feet(0.22, 0.02), {hL: T(0.24, 0.80, 0.40), hR: T(0.24, 0.84, 0.36)}),
    P({pel: [0, 0.86, 0], pitch: 14, yaw: -45}, feet(0.22, 0.02), {hL: T(-0.30, 0.10, 0.36), hR: T(-0.26, 0.14, 0.32)}),
    [1.0, 0.3, 1.6, 0.3], [["Rotate through the trunk", "out"], RETURN], {view: 10, props: ["cableHighSide"]});
  M.ball_slam = two(P({pel: [0, 0.96, 0], pitch: -6}, feet(0.18, 0.02), handsA(170, 6, 10)), P({pel: [0, 0.62, -0.14], pitch: 52}, feet(0.18, 0.02), handsA(80, 6, 10)),
    [0.45, 0.3, 1.0, 0.3], [["Slam it down hard", "out"], ["Pick up and reach tall", "in"]], {view: 80, props: ["ballHands"]});
  M.box_jump = {keys: [
    {pose: P({pel: [0, 0.93, -0.30], pitch: 4}, feet(0.15, -0.30), handsA(10, 8, 10)), d: 0.7, hold: 0.1, label: "Swing the arms and dip", breath: "in"},
    {pose: P({pel: [0, 0.62, -0.42], pitch: 32}, feet(0.15, -0.30), handsA(-40, 8, 10)), d: 0.4, hold: 0, label: "Jump", breath: "out"},
    {pose: P({pel: [0, 1.30, 0.0], pitch: 10}, feet(0.15, 0.0, 0.62), handsA(110, 8, 10)), d: 0.35, hold: 0, label: "Land soft on the box", breath: "out"},
    {pose: P({pel: [0, 1.06, 0.14], pitch: 26}, feet(0.15, 0.22, 0.57), handsA(60, 8, 10)), d: 0.6, hold: 0.4, label: "Stand, then step down", breath: "in"},
    {pose: P({pel: [0, 1.39, 0.20], pitch: 2}, feet(0.15, 0.22, 0.57), handsA(6, 8, 8)), d: 1.0, hold: 0.4, label: "Step down", breath: "in"}], props: ["box"], view: 80, boxZ: 0.22};
  M.clean = {keys: [
    {pose: P({pel: [0, 0.62, -0.20], pitch: 50}, feet(0.13, 0.06), handsW(0.24, 0.25, 0.10)), d: 0.7, hold: 0.4, label: "First pull from the floor", breath: "hold"},
    {pose: P({pel: [0, 0.80, -0.10], pitch: 32}, feet(0.13, 0.06), handsW(0.24, 0.55, 0.10)), d: 0.25, hold: 0, label: "Extend hips and knees", breath: "hold"},
    {pose: P({pel: [0, 1.00, 0.03], pitch: -6}, feet(0.13, 0.06, 0.12), sym({ep: [0, 1, 0]}, "h", s => W(0.24 * s, 1.08, 0.12))), d: 0.3, hold: 0, label: "Pull under the bar", breath: "hold"},
    {pose: P({pel: [0, 0.60, -0.12], pitch: 20}, feet(0.17, 0.04), handsA(78, 16, 150, 4)), d: 0.9, hold: 0.3, label: "Catch in the front rack", breath: "hold"},
    {pose: P({pel: [0, 0.93, 0.0], pitch: 4}, feet(0.17, 0.04), handsA(78, 16, 150, 4)), d: 1.4, hold: 0.6, label: "Stand up, then reset", breath: "out"}], props: ["barbellFloor"], view: 75};
  M.thruster = two(P({pel: [0, 0.50, -0.13], pitch: 22}, feet(0.17), handsA(78, 16, 150, 4)),
    P({pel: [0, 0.95, 0.0], pitch: -2}, feet(0.17), handsA(176, 12, 4, 6)),
    [1.1, 0.3, 1.6, 0.2], [["Drive up and press overhead", "out"], ["Bar to shoulders, squat", "in"]], {props: ["barbell"], view: 35});
  M.bike = {keys: [0, 1, 2, 3].map(i => {
    const a = i * Math.PI / 2, ped = s => W(0.12 * s, 0.30 + 0.17 * Math.sin(a + (s > 0 ? Math.PI : 0)), 0.42 + 0.17 * Math.cos(a + (s > 0 ? Math.PI : 0)));
    return {pose: P({pel: [0, 0.98, 0], pitch: 38}, {fL: ped(-1), fR: ped(1)}, handsW(0.22, 1.12, 0.60)), d: 0.28, hold: 0, label: "Pedal at a steady effort", breath: "steady"};
  }), props: ["bike"], view: 85, cycle: true};
  M.row_erg = {keys: [
    {pose: P({pel: [0, 0.38, -0.20], pitch: 25}, feet(0.12, 0.46, 0.30), handsW(0.10, 0.62, 0.62)), d: 0.7, hold: 0, label: "Legs, then body, then arms", breath: "out"},
    {pose: P({pel: [0, 0.38, -0.62], pitch: -20}, feet(0.12, 0.46, 0.30), handsT(0.10, 0.30, 0.20)), d: 1.3, hold: 0.05, label: "Arms, body, then legs back", breath: "in"}], props: ["rower"], view: 85};
  M.run = {keys: [0, 1, 2, 3].map(i => {
    const L = [W(-0.11, 0.07, 0.30), W(-0.11, 0.34, -0.05), W(-0.11, 0.30, -0.45), W(-0.11, 0.22, 0.10)][i], R = [W(0.11, 0.30, -0.45), W(0.11, 0.22, 0.10), W(0.11, 0.07, 0.30), W(0.11, 0.34, -0.05)][i];
    return {pose: P({pel: [0, 0.98, 0], pitch: 8}, {fL: L, fR: R}, {hL: A([-30, 0, 45, 10][i], 6, 90), hR: A([45, 10, -30, 0][i], 6, 90)}), d: 0.19, hold: 0, label: "Relaxed, quick steps", breath: "steady"};
  }), props: ["treadmill"], view: 85, cycle: true};
  M.jump_rope = {keys: [
    {pose: P({pel: [0, 0.94, 0]}, feet(0.10, 0.02), sym({ep: [0, 0, -1]}, "h", s => T(0.30 * s, 0.10, 0.12))), d: 0.2, hold: 0, label: "Small hops on the balls of the feet", breath: "steady"},
    {pose: P({pel: [0, 1.02, 0]}, feet(0.10, 0.02, 0.13), sym({ep: [0, 0, -1]}, "h", s => T(0.30 * s, 0.12, 0.12))), d: 0.2, hold: 0, label: "Small hops on the balls of the feet", breath: "steady"}], view: 75, props: ["rope"], cycle: true};
  M.burpee = {keys: [
    {pose: P({pel: [0, 0.94, 0]}, feet(0.14, 0.02), handsA(4, 8, 8)), d: 0.6, hold: 0, label: "Squat down, hands to the floor", breath: "in"},
    {pose: P({pel: [0, 0.48, -0.18], pitch: 60}, feet(0.14, 0.02), handsW(0.22, 0.02, 0.38)), d: 0.4, hold: 0, label: "Jump the feet back", breath: "in"},
    {pose: P({pel: [0, 0.38, 0.0], pitch: 76}, feet(0.10, -0.85, 0.05), sym({ep: [0, 0.2, -1]}, "h", s => W(0.24 * s, 0.02, 0.62))), d: 0.5, hold: 0.1, label: "Plank", breath: "out", toeDown: true},
    {pose: P({pel: [0, 0.48, -0.18], pitch: 60}, feet(0.14, 0.02), handsW(0.22, 0.02, 0.38)), d: 0.6, hold: 0, label: "Jump the feet in, stand and jump", breath: "out"},
    {pose: P({pel: [0, 1.12, 0.0]}, feet(0.14, 0.02, 0.24), handsA(170, 8, 6)), d: 0.4, hold: 0, label: "Land softly", breath: "in"}], view: 80, kp: [0, -0.2, 1]};
  M.elliptical = {keys: [0, 1, 2, 3].map(i => {
    const a = i * Math.PI / 2, ped = s => W(0.12 * s, 0.36 + 0.07 * Math.sin(a + (s > 0 ? Math.PI : 0)), 0.10 + 0.24 * Math.cos(a + (s > 0 ? Math.PI : 0)));
    return {pose: P({pel: [0, 1.22, -0.10], pitch: 6}, {fL: ped(-1), fR: ped(1)}, {hL: W(-0.22, 1.30, 0.30 + 0.12 * Math.cos(a + Math.PI)), hR: W(0.22, 1.30, 0.30 + 0.12 * Math.cos(a))}), d: 0.32, hold: 0, label: "Smooth, steady strides", breath: "steady"};
  }), props: ["ellipticalBase"], view: 85, cycle: true};
  M.stair = {keys: [
    {pose: P({pel: [0, 1.20, 0.05], pitch: 10}, {fL: W(-0.11, 0.42, 0.20), fR: W(0.11, 0.26, -0.02)}, handsA(30, 8, 60)), d: 0.55, hold: 0, label: "Step with the whole foot", breath: "steady"},
    {pose: P({pel: [0, 1.20, 0.05], pitch: 10}, {fL: W(-0.11, 0.26, -0.02), fR: W(0.11, 0.42, 0.20)}, handsA(30, 8, 60)), d: 0.55, hold: 0, label: "Step with the whole foot", breath: "steady"}], props: ["stairs"], view: 85, cycle: true};
  M.hip_flexor = two(P({pel: [0, 0.60, -0.05], pitch: -2}, {fL: W(-0.11, B.ankle, 0.42), fR: W(0.11, 0.10, -0.46)}, handsT(0.0, 0.20, 0.10)),
    P({pel: [0, 0.58, 0.06], pitch: -6}, {fL: W(-0.11, B.ankle, 0.42), fR: W(0.11, 0.10, -0.46)}, handsT(0.0, 0.20, 0.10)),
    [2.5, 1.5, 2.0, 0.5], [["Tuck the pelvis, shift forward", "out"], ["Ease back", "in"]], {view: 85, kp: [0, -0.3, 1], props: ["mat"], hold: true});


  M.hip_abd_machine = two(P({pel: [0, 0.55, 0], pitch: -6}, sym({}, "f", s => A(90, 4, 90)), handsW(0.26, 0.50, 0.05)), P({pel: [0, 0.55, 0], pitch: -6}, sym({}, "f", s => A(90, 32, 90)), handsW(0.26, 0.50, 0.05)),
    [1.0, 0.6, 2.0, 0.3], [["Push the knees apart", "out"], RETURN], {props: ["seatBack"], view: 0});
  M.hip_add_machine = two(P({pel: [0, 0.55, 0], pitch: -6}, sym({}, "f", s => A(90, 32, 90)), handsW(0.26, 0.50, 0.05)), P({pel: [0, 0.55, 0], pitch: -6}, sym({}, "f", s => A(90, 4, 90)), handsW(0.26, 0.50, 0.05)),
    [1.0, 0.6, 2.0, 0.3], [["Squeeze the knees together", "out"], RETURN], {props: ["seatBack"], view: 0});
  M.cable_abd = two(P({pel: [0, 0.94, 0], pitch: 2}, {fL: W(-0.10, B.ankle, 0), fR: A(0, 4, 2)}, {hL: W(-0.45, 1.05, 0), hR: A(0, 10, 10)}),
    P({pel: [0, 0.94, 0], pitch: 2, roll: -4}, {fL: W(-0.10, B.ankle, 0), fR: A(0, 34, 2)}, {hL: W(-0.45, 1.05, 0), hR: A(0, 10, 10)}),
    [1.0, 0.5, 1.8, 0.3], [["Lift the leg out to the side", "out"], RETURN], {view: 0, props: ["ankleCable"]});
  M.cable_add = two(P({pel: [0, 0.94, 0], pitch: 2, roll: 4}, {fL: W(-0.10, B.ankle, 0), fR: A(0, 30, 2)}, {hL: W(-0.45, 1.05, 0), hR: A(0, 10, 10)}),
    P({pel: [0, 0.94, 0], pitch: 2}, {fL: W(-0.10, B.ankle, 0), fR: A(0, -8, 2)}, {hL: W(-0.45, 1.05, 0), hR: A(0, 10, 10)}),
    [1.0, 0.5, 1.8, 0.3], [["Sweep the leg across the body", "out"], RETURN], {view: 0, props: ["ankleCable"]});
  M.standing_leg_curl = two(P({pel: [0, 0.94, 0], pitch: 10}, {fL: W(-0.10, B.ankle, 0), fR: A(-4, 2, 4)}, handsW(0.22, 1.10, 0.42)),
    P({pel: [0, 0.94, 0], pitch: 10}, {fL: W(-0.10, B.ankle, 0), fR: A(-4, 2, 105)}, handsW(0.22, 1.10, 0.42)),
    [1.0, 0.5, 2.0, 0.3], [["Curl the heel up", "out"], RETURN], {view: 80, props: ["ankleCable"]});
  M.lateral_walk = {keys: [
    {pose: P({pel: [0, 0.82, -0.06], pitch: 18}, {fL: W(-0.14, B.ankle, 0), fR: W(0.14, B.ankle, 0)}, handsA(30, 8, 50)), d: 0.6, hold: 0.1, label: "Step out to the side", breath: "steady"},
    {pose: P({pel: [-0.12, 0.80, -0.06], pitch: 18}, {fL: W(-0.38, B.ankle, 0), fR: W(0.14, B.ankle, 0)}, handsA(30, 8, 50)), d: 0.6, hold: 0.1, label: "Bring the other foot in, band stays tight", breath: "steady"},
    {pose: P({pel: [-0.24, 0.82, -0.06], pitch: 18}, {fL: W(-0.38, B.ankle, 0), fR: W(-0.10, B.ankle, 0)}, handsA(30, 8, 50)), d: 0.6, hold: 0.1, label: "Step back the other way", breath: "steady"},
    {pose: P({pel: [-0.12, 0.80, -0.06], pitch: 18}, {fL: W(-0.38, B.ankle, 0), fR: W(0.14, B.ankle, 0)}, handsA(30, 8, 50)), d: 0.6, hold: 0.1, label: "Keep the knees pushed out", breath: "steady"}], view: 15, props: ["kneeBand"]};
  M.inverted_row = two(P({pel: [0, 0.37, 0.37], pitch: -70}, sym({}, "f", s => W(0.12 * s, B.ankle, 1.20)), sym({ep: [0, -1, 0]}, "h", s => W(0.30 * s, 1.09, 0.10))),
    P({pel: [0, 0.57, 0.48], pitch: -55}, sym({}, "f", s => W(0.12 * s, B.ankle, 1.20)), sym({ep: [0, -1, 0]}, "h", s => W(0.30 * s, 1.09, 0.10))),
    [1.0, 0.4, 2.0, 0.3], [["Pull the chest to the bar", "out"], ["Lower to straight arms", "in"]], {view: 85, props: ["lowbar"], epo: 0.6, kp: [0, 1, 0]});
  M.dead_hang = two(P({pel: [0, 1.10, 0], pitch: -2}, sym({}, "f", s => A(4, 2, 6)), sym({ep: [0, -1, 0]}, "h", s => W(0.30 * s, 2.25, 0.04))),
    P({pel: [0, 1.105, 0], pitch: -2}, sym({}, "f", s => A(4, 2, 6)), sym({ep: [0, -1, 0]}, "h", s => W(0.30 * s, 2.25, 0.04))),
    [2.5, 0, 2.5, 0], [["Hang — relaxed shoulders, steady breathing", "steady"], ["Hang — relaxed shoulders, steady breathing", "steady"]], {view: 20, props: ["pullbar"], hold: true, epo: 0.9});
  M.v_up = two(P({pel: [0, 0.12, 0], pitch: -90}, sym({}, "f", s => A(0, 3, 2)), handsA(178, 8, 4)), P({pel: [0, 0.12, 0], pitch: -35, flex: 12}, sym({}, "f", s => A(100, 3, 2)), handsA(104, 8, 4)),
    [1.0, 0.3, 1.6, 0.3], [["Lift arms and legs to meet", "out"], ["Lower with control", "in"]], {view: 85, props: ["mat"]});
  M.battle_ropes = two(P({pel: [0, 0.80, -0.08], pitch: 18}, feet(0.20, 0.04), {hL: A(60, 10, 40), hR: A(15, 10, 40)}), P({pel: [0, 0.80, -0.08], pitch: 18}, feet(0.20, 0.04), {hL: A(15, 10, 40), hR: A(60, 10, 40)}),
    [0.28, 0, 0.28, 0], [["Fast alternating waves", "steady"], ["Fast alternating waves", "steady"]], {view: 60, props: ["ropes"], cycle: true});
  M.ski_erg = two(P({pel: [0, 0.95, 0], pitch: 0}, feet(0.16, 0.04), handsA(165, 10, 6)), P({pel: [0, 0.80, -0.10], pitch: 48}, feet(0.16, 0.04), handsA(-10, 10, 6)),
    [0.7, 0.1, 1.0, 0.1], [["Pull down and hinge", "out"], ["Rise and reach up", "in"]], {view: 80, props: ["skiCable"]});
  M.cat_cow = two(P({pel: [0, 0.52, 0], pitch: 82, flex: 22, hd: 25}, sym({}, "f", s => A(98, 2, 90)), sym({ep: [0, 0, -1]}, "h", s => W(0.18 * s, 0.03, 0.47))),
    P({pel: [0, 0.52, 0], pitch: 98, flex: -20, hd: -30}, sym({}, "f", s => A(82, 2, 90)), sym({ep: [0, 0, -1]}, "h", s => W(0.18 * s, 0.03, 0.47))),
    [2.5, 0.8, 2.5, 0.8], [["Cow: lift the chest, breathe in", "in"], ["Cat: round the back, breathe out", "out"]], {view: 85, props: ["mat"], kp: [0, -1, 0.3], epo: 0.1});

  /* Muscle groups the figure can highlight. */
  const MUSCLE_PARTS = {
    quads: ["thighF"], hamstrings: ["thighB"], glutes: ["glute"], adductors: ["thighI"], abductors: ["glute"], calves: ["shinB"], legs: ["thighF", "thighB", "shinB"],
    chest: ["chest"], back: ["lats", "upperBack"], lats: ["lats"], "upper back": ["upperBack"], "lower back": ["lowBack"], traps: ["traps"],
    shoulders: ["delt"], "rear delts": ["delt"], "rotator cuff": ["delt"], triceps: ["armB"], biceps: ["armF"], forearms: ["fore"], grip: ["fore"],
    core: ["abs"], obliques: ["abs"], "hip flexors": ["thighF"], "full body": ["thighF", "glute", "abs", "upperBack", "delt"], cardio: [], mobility: []};
  function partsFor(primary, secondary) {
    const pr = new Set(), se = new Set();
    for (const m of primary) (MUSCLE_PARTS[m] || []).forEach(p => pr.add(p));
    for (const m of secondary) (MUSCLE_PARTS[m] || []).forEach(p => { if (!pr.has(p)) se.add(p); });
    return {pr, se};
  }

  /* ---------- exercise → movement ---------- */
  /* Rules run in order; the first rule whose test matches the name picks the movement.
     Exercises with no rule get no animation instead of a near miss. */
  const has = (n, ...w) => w.some(x => n.includes(x));
  const RULES = [
    [n => has(n, "child's pose", "open book", "90/90", "world's greatest", "doorway", "hamstring floss", "sled", "swimming", "outdoor cycling", "battle rope", "ski erg", "air bike", "body saw", "stir the pot", "copenhagen", "plate pinch", "wrist curl", "external rotation", "spanish squat", "pendulum", "sissy", "kickback (cable", "glute kickback", "bayesian", "cross-body", "meadows", "chest pass", "broad jump", "depth jump", "snatch", "jerk", "kettlebell clean", "landmine anti", "landmine squat", "landmine romanian", "landmine t-bar", "reverse hyper", "pull-through", "glute-ham", "frog pump", "tibialis", "handstand", "pike", "slider", "stability ball", "arnold", "drag curl", "jm press", "y-raise", "bicycle", "mcgill", "anti-rotation", "captain", "circuit", "lean-away", "curtsy", "cossack", "walking lunge", "landmine reverse", "t-bar", "kroc", "single-arm cable", "single-arm lat", "half-kneeling single", "single-leg leg press", "single-leg leg ext", "leg curl attachment", "machine pullover", "machine triceps", "machine crunch"), null],
    [n => has(n, "cat-cow"), "cat_cow"],
    [n => has(n, "hip abduction machine"), "hip_abd_machine"],
    [n => has(n, "hip adduction machine"), "hip_add_machine"],
    [n => has(n, "cable hip abduction"), "cable_abd"],
    [n => has(n, "cable hip adduction"), "cable_add"],
    [n => has(n, "standing cable leg curl"), "standing_leg_curl"],
    [n => has(n, "lateral walk"), "lateral_walk"],
    [n => has(n, "inverted row"), "inverted_row"],
    [n => has(n, "dead hang"), "dead_hang"],
    [n => has(n, "v-up"), "v_up"],
    [n => has(n, "seal row"), "seal_row"],
    [n => has(n, "battle rope"), "battle_ropes"],
    [n => has(n, "ski erg"), "ski_erg"],
    [n => has(n, "horizontal leg press"), "legpress"],
    [n => has(n, "machine lateral raise"), "lateral_raise"],
    [n => has(n, "machine curl"), "preacher"],
    [n => has(n, "box squat"), "squat_back", ["box"]],
    [n => has(n, "front squat"), "squat_front"],
    [n => has(n, "goblet"), "squat_goblet"],
    [n => has(n, "dumbbell squat"), "squat_sides"],
    [n => has(n, "wall sit"), "wall_sit"],
    [n => has(n, "jump squat"), "jump_squat"],
    [n => has(n, "bodyweight squat"), "squat_bw"],
    [n => has(n, "band squat"), "squat_bw", ["band"]],
    [n => has(n, "back squat", "safety bar squat", "pause squat", "smith machine squat", "hack squat", "belt squat"), "squat_back"],
    [n => has(n, "calf raise on the leg press"), null],
    [n => has(n, "leg press"), "legpress"],
    [n => has(n, "leg extension"), "leg_ext"],
    [n => has(n, "seated leg curl"), "leg_curl_seated"],
    [n => has(n, "lying leg curl"), "leg_curl_lying"],
    [n => has(n, "nordic"), "nordic"],
    [n => has(n, "rear-foot-elevated", "bulgarian"), "bulgarian"],
    [n => has(n, "reverse lunge"), "reverse_lunge"],
    [n => has(n, "split squat"), "split_squat"],
    [n => has(n, "bodyweight lunge"), "reverse_lunge", ["bodyweight"]],
    [n => has(n, "lateral lunge"), "lateral_lunge"],
    [n => has(n, "step-up"), "stepup"],
    [n => has(n, "sumo deadlift"), "sumo"],
    [n => has(n, "trap bar deadlift"), "trapbar"],
    [n => has(n, "rack pull"), "rack_pull"],
    [n => has(n, "single-leg romanian"), "sl_rdl"],
    [n => has(n, "romanian", "stiff-leg"), "rdl"],
    [n => has(n, "deadlift"), "deadlift"],
    [n => has(n, "good morning"), "good_morning"],
    [n => has(n, "band hip hinge"), "rdl", ["band"]],
    [n => has(n, "kettlebell swing"), "kb_swing"],
    [n => has(n, "back extension"), "back_ext"],
    [n => has(n, "hip thrust"), "hip_thrust"],
    [n => has(n, "glute bridge"), "glute_bridge"],
    [n => has(n, "seated calf", "seated dumbbell calf"), "calf_seated"],
    [n => has(n, "calf raise"), "calf_raise"],
    [n => has(n, "floor press"), "bench", ["floor"]],
    [n => has(n, "incline barbell", "incline smith", "incline machine press", "low-incline", "incline dumbbell press"), "incline"],
    [n => has(n, "decline dumbbell", "dumbbell bench", "neutral-grip dumbbell press"), "db_bench"],
    [n => has(n, "bench press"), "bench"],
    [n => has(n, "machine chest press", "cable chest press", "band chest press", "low-to-high cable press"), "chest_press"],
    [n => has(n, "push-up"), "pushup"],
    [n => has(n, "bench dip"), "bench_dip"],
    [n => has(n, "dip"), "dip"],
    [n => has(n, "dumbbell fly"), "db_fly"],
    [n => has(n, "pec deck"), n2 => (n2.includes("reverse") ? "reverse_pec" : "pec_deck")],
    [n => has(n, "cable fly"), "cable_fly"],
    [n => has(n, "push press"), "ohp"],
    [n => has(n, "overhead press"), "ohp"],
    [n => has(n, "landmine press"), "landmine_press"],
    [n => has(n, "shoulder press"), "db_press"],
    [n => has(n, "front raise"), "front_raise"],
    [n => has(n, "lateral raise"), "lateral_raise"],
    [n => has(n, "upright row"), "upright_row"],
    [n => has(n, "face pull"), "face_pull"],
    [n => has(n, "pull-apart"), "pull_apart"],
    [n => has(n, "rear-delt", "reverse pec"), n2 => (n2.includes("pec") ? "reverse_pec" : "rear_fly")],
    [n => has(n, "single-arm dumbbell row"), "db_row"],
    [n => has(n, "bent-over row", "pendlay"), "bent_row"],
    [n => has(n, "chest-supported dumbbell row"), "seal_row"],
    [n => has(n, "seated cable row", "wide-grip seated", "band seated row", "machine row"), "cable_row"],
    [n => has(n, "chin-up"), "chinup"],
    [n => has(n, "pull-up"), "pullup"],
    [n => has(n, "pulldown") && !has(n, "straight-arm"), "pulldown"],
    [n => has(n, "straight-arm"), "straight_pulldown"],
    [n => has(n, "pullover"), "pullover"],
    [n => has(n, "preacher", "spider"), "preacher"],
    [n => has(n, "incline dumbbell curl"), "incline_curl"],
    [n => has(n, "barbell curl", "ez-bar curl", "reverse curl", "cable curl"), "curl_bar"],
    [n => has(n, "curl"), "curl"],
    [n => has(n, "pressdown"), "pressdown"],
    [n => has(n, "overhead") && has(n, "triceps"), "oh_ext"],
    [n => has(n, "skull", "lying dumbbell triceps"), "skull"],
    [n => has(n, "dumbbell kickback"), "kickback"],
    [n => has(n, "diamond push-up"), "pushup"],
    [n => has(n, "shrug"), "shrug"],
    [n => has(n, "farmer", "suitcase", "front-rack kettlebell carry", "overhead carry", "trap bar carry"), "carry"],
    [n => has(n, "dead bug"), "dead_bug"],
    [n => has(n, "bird dog"), "bird_dog"],
    [n => has(n, "side plank"), "side_plank"],
    [n => has(n, "plank"), "plank"],
    [n => has(n, "hollow"), "hollow"],
    [n => has(n, "pallof"), "pallof"],
    [n => has(n, "ab wheel"), "rollout"],
    [n => has(n, "cable crunch"), "cable_crunch"],
    [n => has(n, "decline sit-up", "sit-up"), "situp"],
    [n => has(n, "crunch"), "crunch"],
    [n => has(n, "hanging leg raise"), "leg_raise"],
    [n => has(n, "hanging knee raise"), "knee_raise"],
    [n => has(n, "russian twist"), "russian_twist"],
    [n => has(n, "woodchop"), "woodchop"],
    [n => has(n, "ball slam"), "ball_slam"],
    [n => has(n, "box jump"), "box_jump"],
    [n => has(n, "jump squat"), "jump_squat"],
    [n => has(n, "power clean", "hang clean"), "clean"],
    [n => has(n, "thruster"), "thruster"],
    [n => has(n, "spin bike"), "bike"],
    [n => has(n, "rowing machine"), "row_erg"],
    [n => has(n, "treadmill run", "treadmill sprint", "outdoor run"), "run"],
    [n => has(n, "incline treadmill walk", "brisk walk"), "run", ["walk"]],
    [n => has(n, "elliptical"), "elliptical"],
    [n => has(n, "stair"), "stair"],
    [n => has(n, "jump rope"), "jump_rope"],
    [n => has(n, "burpee"), "burpee"],
    [n => has(n, "hip flexor stretch"), "hip_flexor"]];

  /* What to hold, derived from the exercise's name and the equipment codes it lists. */
  const CODE_GEAR = {bb: "barbell", sm: "smith", db: "dumbbell", kb: "kettlebell", cb: "cable", bd: "band", mc: "machine", lp: "machine", bs: "machine", ez: "ezbar", tb: "trapbar", lm: "landmine", mb: "ball", pb: "bodyweight", dp: "bodyweight", bn: "bodyweight", bw: "bodyweight"};
  function gearFor(name, equip) {
    const n = name.toLowerCase(), codes = String(equip || "").split(/[|+]/).filter(Boolean);
    const named = /kettlebell/.test(n) ? "kettlebell" : /\bband\b|banded/.test(n) ? "band" : /cable|\(rope\)|pulldown|pressdown|face pull/.test(n) ? "cable"
      : /smith/.test(n) ? "smith" : /machine|pec deck|hack squat|belt squat|leg press|leg extension \(machine|lying leg curl \(machine|seated leg curl/.test(n) && codes.some(c => /mc|lp|bs|cb/.test(c)) ? "machine"
      : /trap bar/.test(n) ? "trapbar" : /ez-bar|ez bar/.test(n) ? "ezbar" : /dumbbell|hammer|goblet|farmer|suitcase|concentration|kickback/.test(n) ? "dumbbell" : null;
    if (named) return named;
    // Otherwise the first listed equipment option decides; anything not handheld shows no handheld weight.
    for (const c of codes) if (CODE_GEAR[c] && CODE_GEAR[c] !== "bodyweight") return CODE_GEAR[c];
    return "bodyweight";
  }


  function assign(ex) {
    if (!ex || !ex.n) return null;
    const n = ex.n.toLowerCase();
    for (const [test, id, tags] of RULES) {
      if (!test(n)) continue;
      if (!id) return null;
      const key = typeof id === "function" ? id(n) : id;
      if (!M[key]) return null;
      return {motion: key, gear: gearFor(ex.n, ex.e), tags: tags || [], unilateral: /single|one |one-|split|lunge|step-up|suitcase|kickback|single-arm|single-leg/.test(n)};
    }
    return null;
  }

  /* ---------- timeline ---------- */
  function timeline(motion, speed = 1) {
    const segs = []; let t = 0;
    const k = motion.keys;
    for (let i = 0; i < k.length; i++) {
      const a = k[i], b = k[(i + 1) % k.length];
      if (a.hold) { segs.push({t0: t, t1: t + a.hold / speed, a, b: a, hold: true, label: a.label, breath: a.breath}); t += a.hold / speed; }
      segs.push({t0: t, t1: t + a.d / speed, a, b, label: a.label, breath: a.breath}); t += a.d / speed;
    }
    return {segs, total: t};
  }
  const jointCache = new WeakMap();
  function jointsOf(key) { if (!jointCache.has(key.pose)) jointCache.set(key.pose, solve(Object.assign({}, key.pose, key.toeDown ? {} : {}))); return jointCache.get(key.pose); }
  /* Joint positions at time t (seconds) — blends solved key poses, re-solving in between when the specs share a shape. */
  function sample(motion, t, speed = 1) {
    const tl = timeline(motion, speed); const tt = ((t % tl.total) + tl.total) % tl.total;
    const seg = tl.segs.find(s => tt >= s.t0 && tt < s.t1) || tl.segs[tl.segs.length - 1];
    const u = seg.hold ? 0 : ease(Math.min(1, (tt - seg.t0) / Math.max(1e-6, seg.t1 - seg.t0)));
    const base = {kp: motion.kp, ep: motion.ep, epo: motion.epo};
    const clean = o => { const c = {}; for (const k in o) if (o[k] !== undefined) c[k] = o[k]; return c; };
    let J;
    if (seg.hold || u === 0) J = solve(Object.assign(clean(base), seg.a.pose));
    else if (sameShape(seg.a.pose, seg.b.pose)) J = solve(mixSpec(Object.assign(clean(base), seg.a.pose), Object.assign(clean(base), seg.b.pose), u));
    else J = mixJoints(solve(Object.assign(clean(base), seg.a.pose)), solve(Object.assign(clean(base), seg.b.pose)), u);
    if (seg.a.pose.shrug || seg.b.pose.shrug) {
      const s = lerp(seg.a.pose.shrug ? 1 : 0, seg.b.pose.shrug ? 1 : 0, seg.hold ? 0 : u) * 0.045;
      for (const k of ["shL", "shR", "elbL", "elbR", "handL", "handR"]) J[k] = add(J[k], [0, s, 0]);
    }
    return {J, label: seg.label, breath: seg.breath, phase: tl.segs.indexOf(seg), progress: tt / tl.total, total: tl.total, time: tt};
  }

  /* ---------- drawing ---------- */
  function camera(yaw, elev, scale, cx, cy) {
    const cyaw = Math.cos(rad(yaw)), syaw = Math.sin(rad(yaw)), ce = Math.cos(rad(elev)), se = Math.sin(rad(elev));
    return p => {
      const x = p[0] * cyaw + p[2] * syaw, d0 = -p[0] * syaw + p[2] * cyaw;
      const y = p[1] * ce - d0 * se, d = d0 * ce + p[1] * se;
      return {x: cx + x * scale, y: cy - y * scale, d};
    };
  }
  const THEMES = {
    dark: {bg0: "#22252b", bg1: "#0c0d10", floor: "rgba(255,255,255,.06)", grid: "rgba(255,255,255,.05)", near: [206, 211, 219], far: [116, 122, 132], joint: "#e6e9ee", pr: "#ff2d48", se: "rgba(255,74,96,.55)", steel: "#8d939c", plate: "#2b2f36", plateRim: "#a3a9b2", pad: "#2b2e34", padEdge: "#454a53", cable: "rgba(200,205,214,.7)", shadow: "rgba(0,0,0,.45)"},
    light: {bg0: "#ffffff", bg1: "#e9ebef", floor: "rgba(20,24,30,.07)", grid: "rgba(20,24,30,.05)", near: [70, 76, 86], far: [150, 156, 166], joint: "#2a2e35", pr: "#c20d26", se: "rgba(194,13,38,.45)", steel: "#6d737c", plate: "#24272c", plateRim: "#7a8089", pad: "#3a3e45", padEdge: "#585d66", cable: "rgba(60,66,76,.7)", shadow: "rgba(0,0,0,.14)"}};

  function boxPrims(min, max, fill, edge) {
    const [x0, y0, z0] = min, [x1, y1, z1] = max;
    const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    return [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]].map(f => ({type: "poly", pts: f.map(i => v[i]), fill, edge}));
  }

  function propPrims(motion, J, gear, tags, C) {
    const out = [], props = new Set(motion.props || []);
    const seg = (a, b, w, color, extra) => out.push(Object.assign({type: "seg", a, b, w, color}, extra || {}));
    const disk = (c, axis, r, color, rim) => out.push({type: "disk", c, axis, r, color, rim});
    const box = (a, b, f) => boxPrims(a, b, f || C.pad, C.padEdge).forEach(p => out.push(p));
    const mid = (a, b) => mul(add(a, b), 0.5);
    const hands = mid(J.handL, J.handR);
    const barbellAt = (c, half = 1.05) => {
      const L = add(c, [-half, 0, 0]), R = add(c, [half, 0, 0]);
      seg(L, R, 0.028, C.steel);
      for (const s of [-1, 1]) { disk(add(c, [s * (half - 0.16), 0, 0]), [1, 0, 0], 0.225, C.plate, C.plateRim); disk(add(c, [s * (half - 0.21), 0, 0]), [1, 0, 0], 0.225, C.plate, C.plateRim); }
    };
    const dumbbell = (h, along) => {
      const ax = along || [1, 0, 0];
      seg(add(h, mul(ax, -0.11)), add(h, mul(ax, 0.11)), 0.028, C.steel);
      for (const s of [-1, 1]) disk(add(h, mul(ax, s * 0.09)), ax, 0.075, C.plate, C.plateRim);
    };
    const kettlebell = (h) => { out.push({type: "ball", p: add(h, [0, -0.13, 0]), r: 0.1, color: C.plate, rim: C.plateRim}); seg(add(h, [-0.05, 0, 0]), add(h, [0.05, 0, 0]), 0.022, C.steel); };
    const bench = (z0, z1, y = 0.45, w = 0.15) => { box([-w, y - 0.07, z0], [w, y, z1]); seg([0, 0, (z0 + z1) / 2 - 0.25], [0, y - 0.07, (z0 + z1) / 2 - 0.25], 0.05, C.padEdge); seg([0, 0, (z0 + z1) / 2 + 0.25], [0, y - 0.07, (z0 + z1) / 2 + 0.25], 0.05, C.padEdge); };
    const holding = gear === "dumbbell" || props.has("dumbbells") && gear !== "barbell" && gear !== "cable" && gear !== "machine" && gear !== "smith" && gear !== "kettlebell" && gear !== "band" && gear !== "bodyweight";
    const handGear = () => {
      if (gear === "kettlebell") { if (props.has("goblet")) kettlebell(hands); else [J.handL, J.handR].forEach(kettlebell); return; }
      if (gear === "band") { seg(J.handL, [J.handL[0], 0.02, J.handL[2] * 0.3], 0.012, C.pr); seg(J.handR, [J.handR[0], 0.02, J.handR[2] * 0.3], 0.012, C.pr); return; }
      if (gear === "cable") { seg(J.handL, J.handR, 0.022, C.steel); seg(hands, [0, motion.cableY || 1.9, (hands[2] + 0.55)], 0.01, C.cable); return; }
      if (gear === "dumbbell") { [J.handL, J.handR].forEach(h => dumbbell(h)); return; }
      if (gear === "bodyweight") return;
      barbellAt(hands);
    };
    if (props.has("bench")) bench(-0.85, 0.25);
    if (props.has("benchProne")) bench(-0.55, 0.65, 0.55);
    if (props.has("benchHigh")) bench(-0.45, 0.70, 0.70);
    if (props.has("benchUnder")) bench(-0.45, 0.55, 0.45, 0.13);
    if (props.has("benchRear")) bench(-0.95, -0.35, 0.40);
    if (props.has("benchBack")) box([-0.30, 0.0, -0.75], [0.30, 0.42, -0.35]);
    if (props.has("benchBehind")) box([-0.30, 0.0, -0.50], [0.30, 0.46, -0.04]);
    if (props.has("inclineBench")) { out.push({type: "poly", pts: [[-0.16, 0.45, 0.05], [0.16, 0.45, 0.05], [0.16, 1.15, -0.45], [-0.16, 1.15, -0.45]], fill: C.pad, edge: C.padEdge}); box([-0.16, 0.38, 0.0], [0.16, 0.45, 0.42]); seg([0, 0, 0.2], [0, 0.38, 0.2], 0.05, C.padEdge); }
    if (props.has("seat") || props.has("seatBack")) { box([-0.20, 0.40, -0.18], [0.20, 0.48, 0.30]); seg([0, 0, 0.05], [0, 0.40, 0.05], 0.06, C.padEdge); if (props.has("seatBack")) box([-0.20, 0.48, -0.26], [0.20, 1.20, -0.18]); }
    if (props.has("rowSeat")) box([-0.16, 0.12, -0.80], [0.16, 0.20, 0.20]);
    if (props.has("box")) box([-0.30, 0.0, (motion.boxZ || 0.20) - 0.25], [0.30, 0.48, (motion.boxZ || 0.20) + 0.25]);
    if (props.has("step")) box([-0.35, -0.0001, 0.0], [0.35, 0.0, 0.25]);
    if (props.has("mat")) out.push({type: "poly", pts: [[-0.32, 0.002, -0.95], [0.32, 0.002, -0.95], [0.32, 0.002, 0.95], [-0.32, 0.002, 0.95]], fill: C.floor, edge: C.floor, flat: true});
    if (props.has("legpress")) { const f = mid(J.ankL, J.ankR); out.push({type: "poly", pts: [[-0.34, f[1] - 0.25, f[2] + 0.05], [0.34, f[1] - 0.25, f[2] + 0.05], [0.34, f[1] + 0.25, f[2] + 0.05 - 0.17], [-0.34, f[1] + 0.25, f[2] + 0.05 - 0.17]], fill: C.steel, edge: C.padEdge}); out.push({type: "poly", pts: [[-0.22, 0.42, 0.25], [0.22, 0.42, 0.25], [0.22, 0.95, -0.38], [-0.22, 0.95, -0.38]], fill: C.pad, edge: C.padEdge}); box([-0.22, 0.30, -0.10], [0.22, 0.40, 0.30]); }
    if (props.has("shinpad")) seg(add(J.ankL, [-0.12, 0.05, 0.04]), add(J.ankR, [0.12, 0.05, 0.04]), 0.08, C.pad);
    if (props.has("heelpad")) seg(add(J.ankL, [-0.12, -0.02, -0.06]), add(J.ankR, [0.12, -0.02, -0.06]), 0.08, C.pad);
    if (props.has("heelpadLying")) seg(add(J.ankL, [-0.12, 0.05, 0]), add(J.ankR, [0.12, 0.05, 0]), 0.08, C.pad);
    if (props.has("kneepad")) seg(add(J.kneeL, [-0.14, 0.08, 0]), add(J.kneeR, [0.14, 0.08, 0]), 0.08, C.pad);
    if (props.has("pad")) box([-0.25, 0, -0.55], [0.25, 0.06, 0.05]);
    if (props.has("hyper45")) { out.push({type: "poly", pts: [[-0.2, 0.78, 0.10], [0.2, 0.78, 0.10], [0.2, 0.98, -0.10], [-0.2, 0.98, -0.10]], fill: C.pad, edge: C.padEdge}); seg([0, 0, -0.6], [0, 0.85, 0.0], 0.05, C.padEdge); }
    if (props.has("wall")) box([-0.6, 0, -0.50], [0.6, 1.9, -0.44], C.padEdge);
    if (props.has("pullbar")) { seg([-0.7, 2.25, 0.04], [0.7, 2.25, 0.04], 0.03, C.steel); seg([-0.7, 2.25, 0.04], [-0.7, 0, 0.04], 0.05, C.padEdge); seg([0.7, 2.25, 0.04], [0.7, 0, 0.04], 0.05, C.padEdge); }
    if (props.has("dipbars")) for (const s of [-1, 1]) { seg([0.26 * s, 1.30, -0.25], [0.26 * s, 1.30, 0.35], 0.04, C.steel); seg([0.26 * s, 1.30, 0.30], [0.26 * s, 0, 0.30], 0.05, C.padEdge); }
    if (props.has("latbar")) { seg(add(hands, [-0.55, 0, 0]), add(hands, [0.55, 0, 0]), 0.025, C.steel); seg(hands, [0, 2.3, hands[2]], 0.01, C.cable); }
    if (props.has("preacherPad")) out.push({type: "poly", pts: [[-0.22, 0.95, 0.20], [0.22, 0.95, 0.20], [0.22, 0.70, 0.45], [-0.22, 0.70, 0.45]], fill: C.pad, edge: C.padEdge});
    if (props.has("cablesSide")) for (const h of [J.handL, J.handR]) seg(h, [Math.sign(h[0]) * 0.95, 1.55, -0.30], 0.01, C.cable);
    if (props.has("cableFront") || props.has("cableFrontHigh")) seg(hands, [0, props.has("cableFrontHigh") ? 2.0 : (motion.cableY || 1.6), 0.9], 0.01, C.cable);
    if (props.has("cableSide")) seg(hands, [0.95, 1.20, hands[2]], 0.01, C.cable);
    if (props.has("cableHighSide")) seg(hands, [0.95, 1.9, 0.1], 0.01, C.cable);
    if (props.has("cableOverhead")) seg(hands, [0, 2.0, 0.5], 0.01, C.cable);
    if (props.has("cableRow")) seg(hands, [0, 0.45, 0.95], 0.01, C.cable);
    if (props.has("handles")) for (const h of [J.handL, J.handR]) seg(add(h, [0, -0.08, 0]), add(h, [0, 0.08, 0]), 0.03, C.steel);
    if (props.has("landmine")) { seg(hands, [0, 0.02, -1.6], 0.03, C.steel); disk(add(hands, mul(norm(sub(hands, [0, 0.02, -1.6])), 0.18)), norm(sub(hands, [0, 0.02, -1.6])), 0.18, C.plate, C.plateRim); }
    if (props.has("pins")) for (const s of [-1, 1]) seg([0.55 * s, 0.48, -0.2], [0.55 * s, 0.48, 0.4], 0.035, C.padEdge);
    if (props.has("wheel")) out.push({type: "disk", c: hands, axis: [1, 0, 0], r: 0.10, color: C.plate, rim: C.plateRim});
    if (props.has("ballHands")) out.push({type: "ball", p: add(hands, [0, 0, 0.05]), r: 0.13, color: C.plate, rim: C.plateRim});
    if (props.has("dbCenter")) dumbbell(add(hands, [0, 0.02, 0]), [0, 1, 0]);
    if (props.has("dumbbellR")) dumbbell(J.handR);
    if (props.has("dumbbellsH")) [J.handL, J.handR].forEach(h => dumbbell(h, [0, 0, 1]));
    if (props.has("bandHands")) seg(J.handL, J.handR, 0.012, C.pr);
    if (props.has("kbBoth")) kettlebell(hands);
    if (props.has("barbellHips")) { if (gear === "barbell" || gear === "smith") barbellAt(add(J.pel, [0, 0.13, 0.02]), 0.95); else if (gear === "dumbbell") dumbbell(add(J.pel, [0, 0.12, 0.02])); }
    if (props.has("barbellFloor") || props.has("barbell") && !props.has("barbellHips")) { if (gear === "dumbbell") [J.handL, J.handR].forEach(h => dumbbell(h)); else if (gear === "kettlebell") [J.handL, J.handR].forEach(kettlebell); else if (gear === "band") handGear(); else if (gear !== "bodyweight" && gear !== "cable" && gear !== "machine") barbellAt(hands); else if (gear === "cable") handGear(); else if (gear === "machine") seg(add(hands, [-0.3, 0, 0]), add(hands, [0.3, 0, 0]), 0.03, C.steel); }
    if (props.has("trapbar")) { const c = hands; out.push({type: "poly", pts: [[-0.31, c[1], c[2] - 0.32], [0.31, c[1], c[2] - 0.32], [0.31, c[1], c[2] + 0.32], [-0.31, c[1], c[2] + 0.32]], fill: "transparent", edge: C.steel}); for (const s of [-1, 1]) { seg(add(c, [s * 0.31, 0, 0]), add(c, [s * 0.75, 0, 0]), 0.028, C.steel); disk(add(c, [s * 0.58, 0, 0]), [1, 0, 0], 0.225, C.plate, C.plateRim); } }
    if (props.has("dumbbells") && !props.has("barbell")) { if (gear === "kettlebell") [J.handL, J.handR].forEach(kettlebell); else if (gear === "cable") handGear(); else if (gear === "band") handGear(); else if (gear === "barbell" || gear === "ezbar") barbellAt(hands, 0.7); else if (gear === "machine") {} else if (gear !== "bodyweight") [J.handL, J.handR].forEach(h => dumbbell(h)); }
    if (props.has("goblet")) { if (gear === "kettlebell") kettlebell(hands); else if (gear === "cable") handGear(); else dumbbell(add(hands, [0, -0.04, 0.02]), [0, 1, 0]); }
    if (props.has("bike")) { seg([0, 0.30, 0.42], [0, 0.92, 0.0], 0.05, C.padEdge); box([-0.12, 0.92, -0.10], [0.12, 0.97, 0.12]); seg([0, 0.30, 0.42], [0, 1.08, 0.62], 0.05, C.padEdge); seg([-0.24, 1.10, 0.60], [0.24, 1.10, 0.60], 0.035, C.steel); disk([0, 0.30, 0.42], [1, 0, 0], 0.17, "transparent", C.steel); box([-0.25, 0, -0.10], [0.25, 0.05, 0.85], C.padEdge); }
    if (props.has("rower")) { box([-0.10, 0.30, -1.00], [0.10, 0.34, 0.70], C.padEdge); box([-0.15, 0.34, mid(J.hipL, J.hipR)[2] - 0.15], [0.15, 0.38, mid(J.hipL, J.hipR)[2] + 0.12]); seg(hands, [0, 0.50, 0.95], 0.01, C.cable); seg(J.handL, J.handR, 0.03, C.steel); disk([0, 0.45, 1.00], [1, 0, 0], 0.2, C.pad, C.padEdge); }
    if (props.has("treadmill")) { box([-0.38, 0, -0.85], [0.38, 0.0, 0.85], C.pad); seg([-0.38, 0.0, 0.85], [-0.38, 1.1, 0.75], 0.04, C.padEdge); seg([0.38, 0.0, 0.85], [0.38, 1.1, 0.75], 0.04, C.padEdge); }
    if (props.has("ellipticalBase")) { box([-0.3, 0, -0.6], [0.3, 0.12, 0.7], C.padEdge); for (const f of [J.ankL, J.ankR]) box([f[0] - 0.07, f[1] - 0.08, f[2] - 0.12], [f[0] + 0.07, f[1] - 0.06, f[2] + 0.22], C.steel); for (const h of [J.handL, J.handR]) seg(h, [h[0], 0.12, 0.6], 0.03, C.steel); }
    if (props.has("stairs")) for (let i = 0; i < 4; i++) box([-0.35, 0.18 + i * 0.2 - 0.2, 0.3 - i * 0.25 - 0.25], [0.35, 0.18 + i * 0.2, 0.3 - i * 0.25], C.pad);
    if (props.has("rope")) { const a = [J.handL[0], 0.03, 0.10], b = [J.handR[0], 0.03, 0.10]; out.push({type: "curve", pts: [J.handL, add(a, [0, 0, -0.1]), b, J.handR], w: 0.01, color: C.cable}); }
    if (props.has("cableOverhead")) seg(J.handL, J.handR, 0.02, C.steel);
    if (props.has("ankleCable")) seg(J.ankR, [1.0, 0.15, 0.2], 0.01, C.cable);
    if (props.has("kneeBand")) seg(add(J.kneeL, [0, -0.04, 0]), add(J.kneeR, [0, -0.04, 0]), 0.016, C.pr);
    if (props.has("lowbar")) { seg([-0.7, 1.09, 0.10], [0.7, 1.09, 0.10], 0.03, C.steel); seg([-0.7, 1.09, 0.10], [-0.7, 0, 0.10], 0.05, C.padEdge); seg([0.7, 1.09, 0.10], [0.7, 0, 0.10], 0.05, C.padEdge); }
    if (props.has("ropes")) for (const h of [J.handL, J.handR]) out.push({type: "curve", pts: [h, add(h, [0, -0.3, 0.6]), [h[0] * 0.6, 0.25, 1.4], [h[0] * 0.3, 0.15, 2.4]], w: 0.03, color: C.steel});
    if (props.has("skiCable")) { seg(J.handL, [-0.12, 2.2, 0.45], 0.01, C.cable); seg(J.handR, [0.12, 2.2, 0.45], 0.01, C.cable); box([-0.25, 2.2, 0.35], [0.25, 2.4, 0.55], C.padEdge); }
    if (motion.cableBar) seg(add(J.handL, [-0.05, 0, 0]), add(J.handR, [0.05, 0, 0]), 0.025, C.steel);
    if (props.has("handles") && props.has("seatBack")) {}
    return out;
  }

  function bodyPrims(J, parts, C, opts) {
    const out = [];
    const L = (a, b, w, part, back) => out.push({type: "limb", a, b, w, part, back});
    const fr = J.frU, low = J.fr;
    const chestTop = add(J.neck, mul(fr.up, -0.06));
    // Trunk: two wide segments, shoulder and hip girdles.
    L(J.pel, J.mid, 0.26, "torsoLow"); L(J.mid, chestTop, 0.30, "torsoHigh");
    L(J.shL, J.shR, 0.12, "girdle"); L(J.hipL, J.hipR, 0.17, "pelvis");
    L(J.neck, add(J.neck, mul(fr.up, 0.05)), 0.09, "neck");
    out.push({type: "head", p: J.head, r: B.head, face: J.face});
    for (const s of ["L", "R"]) {
      L(J["hip" + s], J["knee" + s], 0.135, "thigh"); L(J["knee" + s], J["ank" + s], 0.10, "shin"); L(J["ank" + s], J["toe" + s], 0.07, "foot");
      L(J["sh" + s], J["elb" + s], 0.095, "upper"); L(J["elb" + s], J["hand" + s], 0.075, "fore");
      out.push({type: "joint", p: J["knee" + s], r: 0.05}, {type: "joint", p: J["elb" + s], r: 0.038}, {type: "joint", p: J["hand" + s], r: 0.04, hand: true});
    }
    // Muscle overlays sit just in front of / behind the segment they belong to.
    const over = (part, a, b, w, off) => { if (parts.pr.has(part) || parts.se.has(part)) out.push({type: "muscle", a: add(a, off), b: add(b, off), w, level: parts.pr.has(part) ? "pr" : "se"}); };
    for (const s of ["L", "R"]) {
      const hip = J["hip" + s], knee = J["knee" + s], ank = J["ank" + s];
      const kf = norm(sub(J["toe" + s], ank));
      const thigh = norm(sub(knee, hip)); let tf = sub(kf, mul(thigh, dot(kf, thigh))); tf = len(tf) > 1e-3 ? norm(tf) : low.fwd;
      over("thighF", add(hip, mul(thigh, 0.07)), add(knee, mul(thigh, -0.06)), 0.085, mul(tf, 0.035));
      over("thighB", add(hip, mul(thigh, 0.09)), add(knee, mul(thigh, -0.08)), 0.08, mul(tf, -0.035));
      over("thighI", add(hip, mul(thigh, 0.08)), add(knee, mul(thigh, -0.14)), 0.06, mul(low.side, s === "L" ? 0.035 : -0.035));
      const shin = norm(sub(ank, knee));
      over("shinB", add(knee, mul(shin, 0.06)), add(knee, mul(shin, 0.26)), 0.075, mul(tf, -0.035));
      const sh = J["sh" + s], el = J["elb" + s], hd = J["hand" + s];
      const ua = norm(sub(el, sh)); let af = sub(norm(sub(hd, el)), mul(ua, dot(norm(sub(hd, el)), ua))); af = len(af) > 1e-3 ? norm(af) : fr.fwd;
      over("armF", add(sh, mul(ua, 0.08)), add(el, mul(ua, -0.04)), 0.06, mul(af, 0.025));
      over("armB", add(sh, mul(ua, 0.06)), add(el, mul(ua, -0.03)), 0.06, mul(af, -0.025));
      over("fore", add(el, mul(norm(sub(hd, el)), 0.04)), add(el, mul(norm(sub(hd, el)), 0.18)), 0.06, [0, 0, 0]);
      if (parts.pr.has("delt") || parts.se.has("delt")) out.push({type: "muscleBall", p: add(sh, mul(ua, 0.03)), r: 0.06, level: parts.pr.has("delt") ? "pr" : "se"});
      if (parts.pr.has("glute") || parts.se.has("glute")) out.push({type: "muscleBall", p: add(hip, add(mul(low.fwd, -0.08), mul(low.up, -0.02))), r: 0.075, level: parts.pr.has("glute") ? "pr" : "se"});
      over("chest", add(J.mid, add(mul(fr.up, 0.15), mul(fr.side, (s === "L" ? -1 : 1) * 0.08))), add(J.mid, add(mul(fr.up, 0.20), mul(fr.side, (s === "L" ? -1 : 1) * 0.15))), 0.11, mul(fr.fwd, 0.10));
      over("lats", add(J.mid, add(mul(fr.up, -0.03), mul(fr.side, (s === "L" ? -1 : 1) * 0.08))), add(J.mid, add(mul(fr.up, 0.18), mul(fr.side, (s === "L" ? -1 : 1) * 0.14))), 0.10, mul(fr.fwd, -0.10));
    }
    over("abs", add(J.pel, mul(low.up, 0.05)), add(J.mid, mul(fr.up, 0.10)), 0.13, mul(low.fwd, 0.10));
    over("upperBack", add(J.mid, mul(fr.up, 0.10)), add(J.mid, mul(fr.up, 0.22)), 0.20, mul(fr.fwd, -0.11));
    over("lowBack", add(J.pel, mul(low.up, 0.05)), add(J.mid, mul(low.up, 0.02)), 0.13, mul(low.fwd, -0.10));
    over("traps", add(J.mid, mul(fr.up, 0.22)), J.neck, 0.12, mul(fr.fwd, -0.06));
    return out;
  }

  /* Draw one frame into a 2D canvas context: a lit stage, a sculpted figure with
     cylindrical shading, glowing target muscles, metallic equipment and a floor reflection. */
  const shadeRGB = (c, k) => `rgb(${c.map(v => Math.max(0, Math.min(255, Math.round(k >= 1 ? v + (255 - v) * (k - 1) : v * k)))).join(",")})`;
  function capsule(ctx, a, b, ra, rb) {
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1e-6, nx = -dy / l, ny = dx / l, ang = Math.atan2(dy, dx);
    ctx.beginPath();
    ctx.moveTo(a.x + nx * ra, a.y + ny * ra); ctx.lineTo(b.x + nx * rb, b.y + ny * rb);
    ctx.arc(b.x, b.y, rb, ang + Math.PI / 2, ang - Math.PI / 2, true);
    ctx.lineTo(a.x - nx * ra, a.y - ny * ra);
    ctx.arc(a.x, a.y, ra, ang - Math.PI / 2, ang + Math.PI / 2, true);
    ctx.closePath();
    return {nx, ny};
  }
  // Light comes from the upper left; the lit edge of each cylinder faces it.
  function cylGrad(ctx, a, b, r, n, stops) {
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, s = (n.nx * -0.55 + n.ny * -0.83) >= 0 ? 1 : -1;
    const g = ctx.createLinearGradient(mx + n.nx * r * s, my + n.ny * r * s, mx - n.nx * r * s, my - n.ny * r * s);
    stops.forEach(([o, c]) => g.addColorStop(o, c)); return g;
  }
  const TAPER = {thigh: [0.155, 0.105], shin: [0.105, 0.07], foot: [0.06, 0.045], upper: [0.105, 0.078], fore: [0.08, 0.055], torsoLow: [0.27, 0.30], torsoHigh: [0.31, 0.36], girdle: [0.12, 0.12], pelvis: [0.18, 0.18], neck: [0.09, 0.08]};
  function draw(ctx, w, h, motion, state, opts) {
    const C = THEMES.dark; // the stage is always a dark studio, in both app themes
    const yaw = opts.yaw != null ? opts.yaw : motion.view || 30, elev = opts.elev != null ? opts.elev : 8;
    ctx.save(); ctx.clearRect(0, 0, w, h);
    const J = state.J;
    const pts = Object.values(J).filter(v => Array.isArray(v) && v.length === 3);
    const raw = camera(yaw, elev, 1, 0, 0); const pr = pts.map(raw);
    const bx = opts.fit || {x0: Math.min(...pr.map(p => p.x)) - .35, x1: Math.max(...pr.map(p => p.x)) + .35, y0: Math.min(...pr.map(p => p.y)) - .25, y1: Math.max(...pr.map(p => p.y)) + .12};
    const scale = Math.min(w / (bx.x1 - bx.x0), h * 0.9 / (bx.y1 - bx.y0)) * (opts.zoom || 1);
    const cam = camera(yaw, elev, scale, w / 2 - (bx.x0 + bx.x1) / 2 * scale, h * 0.47 - (bx.y0 + bx.y1) / 2 * scale);
    const floorY = cam([0, 0, 0]).y;
    // Studio: deep backdrop, overhead spotlight cone, glossy floor with a pool of light.
    const bg = ctx.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, "#15171b"); bg.addColorStop(Math.min(.98, Math.max(.3, floorY / h)), "#0b0c0f"); bg.addColorStop(1, "#060709");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    const cx = cam([J.pel[0], 0, J.pel[2]]).x;
    const cone = ctx.createLinearGradient(0, 0, 0, floorY);
    cone.addColorStop(0, "rgba(255,255,255,.10)"); cone.addColorStop(1, "rgba(255,255,255,.015)");
    ctx.fillStyle = cone; ctx.beginPath(); ctx.moveTo(cx - w * .08, 0); ctx.lineTo(cx + w * .08, 0); ctx.lineTo(cx + w * .42, floorY); ctx.lineTo(cx - w * .42, floorY); ctx.closePath(); ctx.fill();
    const fl = ctx.createLinearGradient(0, floorY, 0, h); fl.addColorStop(0, "#1b1d22"); fl.addColorStop(1, "#08090b");
    ctx.fillStyle = fl; ctx.fillRect(0, floorY, w, h - floorY);
    const pool = ctx.createRadialGradient(cx, floorY, 4, cx, floorY, w * .5);
    pool.addColorStop(0, "rgba(255,255,255,.10)"); pool.addColorStop(.5, "rgba(226,20,50,.05)"); pool.addColorStop(1, "rgba(0,0,0,0)");
    ctx.save(); ctx.translate(cx, floorY); ctx.scale(1, .22); ctx.translate(-cx, -floorY); ctx.fillStyle = pool; ctx.beginPath(); ctx.arc(cx, floorY, w * .5, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    ctx.lineWidth = 1; ctx.strokeStyle = "rgba(255,255,255,.035)";
    for (let i = -8; i <= 8; i++) { const a = cam([i * .3, 0, -2.4]), b = cam([i * .3, 0, 2.4]), c = cam([-2.4, 0, i * .3]), d = cam([2.4, 0, i * .3]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.moveTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.stroke(); }
    ctx.strokeStyle = "rgba(255,74,96,.35)"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(0, floorY + .5); ctx.lineTo(w, floorY + .5); ctx.globalAlpha = .5; ctx.stroke(); ctx.globalAlpha = 1;
    const prims = propPrims(motion, J, opts.gear, opts.tags || [], C).concat(bodyPrims(J, opts.parts || {pr: new Set(), se: new Set()}, C, opts));
    const ds = pr.map(p => p.d), dmin = Math.min(...ds), dmax = Math.max(...ds);
    const depthT = d => dmax > dmin ? Math.max(0, Math.min(1, (d - dmin) / (dmax - dmin))) : 1;
    const baseOf = d => C.near.map((v, i) => lerp(C.far[i], v, depthT(d)));
    function paint(camf, reflect) {
      const depths = prims.map(p => {
        if (p.type === "poly") return p.flat ? -1e9 : p.pts.map(q => camf(q).d).reduce((a, b) => a + b) / p.pts.length - 0.02;
        if (p.type === "curve") return -1e8;
        const a = p.a ? (camf(p.a).d + camf(p.b).d) / 2 : camf(p.p || p.c).d;
        return a + (p.type === "muscle" || p.type === "muscleBall" ? 0.03 : 0) + (p.type === "joint" ? 0.005 : 0);
      });
      const order = prims.map((p, i) => i).sort((a, b) => depths[a] - depths[b]);
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      for (const i of order) {
        const p = prims[i];
        if (reflect && (p.type === "poly" && p.flat)) continue;
        if (p.type === "limb") {
          const a = camf(p.a), b = camf(p.b), [wa, wb] = TAPER[p.part] || [p.w, p.w];
          const ra = Math.max(1, wa * scale / 2), rb = Math.max(1, wb * scale / 2), base = baseOf((a.d + b.d) / 2);
          const n = capsule(ctx, a, b, ra, rb);
          ctx.fillStyle = cylGrad(ctx, a, b, Math.max(ra, rb), n, [[0, shadeRGB(base, 1.32)], [0.22, shadeRGB(base, 1.06)], [0.62, shadeRGB(base, .72)], [1, shadeRGB(base, .34)]]);
          ctx.fill();
          if (!reflect) { ctx.lineWidth = 1; ctx.strokeStyle = "rgba(255,90,110,.16)"; ctx.stroke(); }
        } else if (p.type === "muscle") {
          const a = camf(p.a), b = camf(p.b), r = Math.max(1, p.w * scale / 2);
          const n = capsule(ctx, a, b, r, r * .85);
          const pr2 = p.level === "pr";
          ctx.fillStyle = cylGrad(ctx, a, b, r, n, pr2 ? [[0, "#ff8496"], [0.3, "#ff2d48"], [1, "#8a0618"]] : [[0, "rgba(255,120,138,.55)"], [1, "rgba(140,10,30,.45)"]]);
          if (pr2 && !reflect) { ctx.shadowColor = "rgba(255,45,72,.75)"; ctx.shadowBlur = r * 1.6; }
          ctx.fill(); ctx.shadowBlur = 0;
        } else if (p.type === "seg") {
          const a = camf(p.a), b = camf(p.b);
          if (p.color === C.steel || p.color === C.padEdge) {
            const r = Math.max(1, p.w * scale / 2), n = capsule(ctx, a, b, r, r);
            ctx.fillStyle = cylGrad(ctx, a, b, r, n, p.color === C.steel ? [[0, "#f2f4f7"], [0.35, "#a8aeb7"], [0.7, "#5d636c"], [1, "#2c3036"]] : [[0, "#5a5f68"], [1, "#1c1e23"]]);
            ctx.fill();
          } else { ctx.strokeStyle = p.color; ctx.lineWidth = Math.max(1, p.w * scale); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
        } else if (p.type === "joint" || p.type === "head" || p.type === "ball" || p.type === "muscleBall") {
          const c = camf(p.p), r = Math.max(1, p.r * scale);
          const g = ctx.createRadialGradient(c.x - r * .38, c.y - r * .42, r * .08, c.x, c.y, r);
          if (p.type === "muscleBall") { const pr2 = p.level === "pr"; g.addColorStop(0, pr2 ? "#ff97a6" : "rgba(255,130,148,.6)"); g.addColorStop(.45, pr2 ? "#ff2d48" : "rgba(220,40,64,.5)"); g.addColorStop(1, pr2 ? "#7a0515" : "rgba(120,8,26,.45)"); if (pr2 && !reflect) { ctx.shadowColor = "rgba(255,45,72,.7)"; ctx.shadowBlur = r; } }
          else if (p.type === "ball") { g.addColorStop(0, "#6b7079"); g.addColorStop(.5, "#2b2f36"); g.addColorStop(1, "#0d0e11"); }
          else { const base = baseOf(c.d); g.addColorStop(0, shadeRGB(base, 1.38)); g.addColorStop(.5, shadeRGB(base, .95)); g.addColorStop(1, shadeRGB(base, .4)); }
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
          if (p.type === "head" && !reflect) {
            const f = camf(add(p.p, mul(p.face, p.r * .92)));
            ctx.fillStyle = "rgba(255,74,96,.85)"; ctx.beginPath(); ctx.ellipse(f.x, f.y, Math.max(1, r * .34), Math.max(1, r * .12), 0, 0, Math.PI * 2);
            if (f.d > c.d) ctx.fill(); // visor only when the face points toward the camera
          }
        } else if (p.type === "disk") {
          const c = camf(p.c), ax = norm(p.axis); const u0 = Math.abs(ax[1]) < .9 ? norm(cross(ax, [0, 1, 0])) : norm(cross(ax, [1, 0, 0])); const v0 = cross(ax, u0);
          const U = camf(add(p.c, mul(u0, p.r))), V = camf(add(p.c, mul(v0, p.r)));
          const thick = camf(add(p.c, mul(ax, p.r * .22)));
          for (const [cc, fillc] of [[thick, "#0d0e11"], [c, null]]) {
            ctx.save(); ctx.transform(U.x - c.x, U.y - c.y, V.x - c.x, V.y - c.y, cc.x, cc.y); ctx.beginPath(); ctx.arc(0, 0, 1, 0, Math.PI * 2); ctx.restore();
            if (fillc) { ctx.fillStyle = fillc; ctx.fill(); continue; }
            if (p.color !== "transparent") {
              const R = Math.hypot(U.x - c.x, U.y - c.y, V.x - c.x, V.y - c.y);
              const g = ctx.createRadialGradient(c.x - R * .3, c.y - R * .35, R * .05, c.x, c.y, R); g.addColorStop(0, "#4a4f57"); g.addColorStop(.6, "#1f2227"); g.addColorStop(1, "#0f1013");
              ctx.fillStyle = g; ctx.fill();
            }
            ctx.lineWidth = 1.6; ctx.strokeStyle = p.rim; ctx.stroke();
            ctx.save(); ctx.transform((U.x - c.x) * .2, (U.y - c.y) * .2, (V.x - c.x) * .2, (V.y - c.y) * .2, c.x, c.y); ctx.beginPath(); ctx.arc(0, 0, 1, 0, Math.PI * 2); ctx.restore();
            ctx.fillStyle = "#c9ced6"; ctx.fill();
          }
        } else if (p.type === "poly") {
          ctx.beginPath(); p.pts.forEach((q, j) => { const c = camf(q); j ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y); }); ctx.closePath();
          if (p.fill !== "transparent") { ctx.fillStyle = p.flat ? "rgba(255,255,255,.05)" : p.fill; ctx.fill(); }
          ctx.lineWidth = 1; ctx.strokeStyle = p.flat ? "rgba(255,255,255,.08)" : "rgba(255,255,255,.12)"; ctx.stroke();
        } else if (p.type === "curve") {
          const c = p.pts.map(camf); ctx.strokeStyle = p.color; ctx.lineWidth = Math.max(1, p.w * scale);
          ctx.beginPath(); ctx.moveTo(c[0].x, c[0].y); ctx.bezierCurveTo(c[1].x, c[1].y, c[2].x, c[2].y, c[3].x, c[3].y); ctx.stroke();
        }
      }
    }
    // Contact shadow, then a faint reflection in the glossy floor, then the scene.
    const sh = cam([J.pel[0], 0, J.pel[2]]);
    const sg = ctx.createRadialGradient(sh.x, sh.y, 2, sh.x, sh.y, scale * .5); sg.addColorStop(0, "rgba(0,0,0,.55)"); sg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = sg; ctx.save(); ctx.translate(sh.x, sh.y); ctx.scale(1, .2); ctx.beginPath(); ctx.arc(0, 0, scale * .55, 0, Math.PI * 2); ctx.restore(); ctx.fill();
    if (!opts.noReflection) {
      ctx.save(); ctx.beginPath(); ctx.rect(0, floorY, w, h - floorY); ctx.clip(); ctx.globalAlpha = .13;
      paint(p => { const q = cam([p[0], -p[1], p[2]]); return q; }, true);
      ctx.restore();
      const fade = ctx.createLinearGradient(0, floorY, 0, h); fade.addColorStop(0, "rgba(11,12,15,0)"); fade.addColorStop(1, "rgba(6,7,9,.9)");
      ctx.fillStyle = fade; ctx.fillRect(0, floorY, w, h - floorY);
    }
    paint(cam, false);
    // Vignette.
    const vg = ctx.createRadialGradient(w / 2, h * .45, Math.min(w, h) * .35, w / 2, h * .5, Math.max(w, h) * .75);
    vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,.55)"); ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  /* A stable frame for the whole movement so the camera doesn't drift. */
  function fitFor(motion, yaw, elev, gear) {
    const cam = camera(yaw, elev, 1, 0, 0); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    const tl = timeline(motion), C = THEMES.dark;
    const take = v => { const p = cam(v); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); };
    for (let i = 0; i <= 16; i++) {
      const s = sample(motion, tl.total * i / 16);
      for (const v of Object.values(s.J)) if (Array.isArray(v) && v.length === 3) take(v);
      // Equipment the figure holds counts too, so plates and benches stay in frame; cables run off-frame by design.
      for (const q of propPrims(motion, s.J, gear || "barbell", [], C)) {
        if (q.color === C.cable) continue;
        if (q.type === "disk") { take(add(q.c, [0, q.r, 0])); take(add(q.c, [0, -q.r, 0])); take(q.c); }
        else if (q.type === "seg") { take(q.a); take(q.b); }
        else if (q.type === "ball") take(q.p);
        else if (q.type === "poly" && !q.flat) q.pts.forEach(take);
      }
    }
    const padX = .12, padY = .14; return {x0: x0 - padX, x1: x1 + padX, y0: y0 - padY * 1.1, y1: Math.max(y1 + .04, cam([0, 0, 0]).y + .06)};
  }

  /* ---------- interactive player ---------- */
  const VIEWS = [["front", 0], ["angled", 35], ["side", 90], ["rear", 180]];
  function mount(el, ex, opts = {}) {
    const a = assign(ex); if (!a) return null;
    const motion = M[a.motion];
    const reduce = opts.reducedMotion != null ? opts.reducedMotion : (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
    const state = {yaw: motion.view != null ? motion.view : 35, speed: 1, playing: !reduce, t: 0, last: 0, raf: 0, zoom: 1, dragging: null};
    const parts = partsFor([ex.m].filter(Boolean), String(ex.s || "").split(",").map(s => s.trim()).filter(Boolean));
    el.innerHTML = `<div class="demo-stage"><canvas class="demo-canvas" role="img"></canvas>
      <div class="demo-hud" aria-hidden="true"><span class="demo-phase"></span><span class="demo-breath"></span></div>
      <span class="demo-review">Awaiting expert review</span></div>
      <p class="demo-live sr-only" aria-live="polite"></p>
      <div class="demo-controls" role="group" aria-label="Demonstration controls">
        <button type="button" class="demo-btn demo-play" data-demo="play"></button>
        <button type="button" class="demo-btn" data-demo="restart" aria-label="Replay from the start">Replay</button>
        <button type="button" class="demo-btn demo-speed" data-demo="speed" aria-label="Playback speed"></button>
      </div>
      <div class="seg demo-views" role="group" aria-label="Camera angle">${VIEWS.map(([n, y]) => `<button type="button" data-demo="view" data-yaw="${y}" aria-pressed="false">${n[0].toUpperCase() + n.slice(1)}</button>`).join("")}</div>`;
    const canvas = el.querySelector("canvas"), ctx = canvas.getContext && canvas.getContext("2d");
    const live = el.querySelector(".demo-live"), phase = el.querySelector(".demo-phase"), breath = el.querySelector(".demo-breath");
    canvas.setAttribute("aria-label", `Animated demonstration of ${ex.n}. Drag to rotate.`);
    let fitKey = "", lastLabel = "", fit = null;
    const BREATH = {in: "Breathe in", out: "Breathe out", hold: "Hold your breath, brace", steady: "Steady breathing"};
    function render() {
      if (!ctx) return;
      const r = canvas.getBoundingClientRect(), dpr = Math.min(3, (typeof devicePixelRatio === "number" ? devicePixelRatio : 1));
      const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const key = Math.round(state.yaw / 5) * 5; if (fitKey !== key) { fit = fitFor(motion, key, 8, a.gear); fitKey = key; }
      const s = sample(motion, state.t, state.speed);
      draw(ctx, w, h, motion, s, {yaw: state.yaw, theme: opts.theme ? opts.theme() : "dark", gear: a.gear, tags: a.tags, parts, zoom: state.zoom, fit});
      phase.textContent = s.label || ""; breath.textContent = BREATH[s.breath] || "";
      if (s.label !== lastLabel) { lastLabel = s.label; if (!state.playing) live.textContent = `${s.label}. ${BREATH[s.breath] || ""}`; }
    }
    function loop(ts) {
      if (!el.isConnected) { stop(); return; }
      if (state.last) state.t += (ts - state.last) / 1000;
      state.last = ts; render(); state.raf = requestAnimationFrame(loop);
    }
    function start() { state.playing = true; state.last = 0; cancelAnimationFrame(state.raf); state.raf = requestAnimationFrame(loop); sync(); }
    function stop() { state.playing = false; cancelAnimationFrame(state.raf); state.raf = 0; sync(); }
    function sync() {
      const p = el.querySelector(".demo-play"); p.textContent = state.playing ? "Pause" : "Play"; p.setAttribute("aria-pressed", String(!state.playing)); p.setAttribute("aria-label", state.playing ? "Pause demonstration" : "Play demonstration");
      el.querySelector(".demo-speed").textContent = state.speed === 1 ? "1×" : "½×";
      el.querySelectorAll("[data-demo=view]").forEach(b => b.setAttribute("aria-pressed", String(Math.abs(+b.dataset.yaw - state.yaw) < 1)));
    }
    el.addEventListener("click", e => {
      const b = e.target.closest("[data-demo]"); if (!b) return; e.stopPropagation();
      const k = b.dataset.demo;
      if (k === "play") state.playing ? stop() : start();
      if (k === "restart") { state.t = 0; if (!state.playing) render(); else start(); }
      if (k === "speed") { const tl0 = timeline(motion, state.speed).total; const frac = (state.t % tl0) / tl0; state.speed = state.speed === 1 ? 0.5 : 1; state.t = frac * timeline(motion, state.speed).total; if (!state.playing) render(); sync(); }
      if (k === "view") { state.yaw = +b.dataset.yaw; if (!state.playing) render(); sync(); }
    });
    // Drag to rotate (pointer), pinch-free zoom with the wheel on desktop.
    canvas.addEventListener("pointerdown", e => { state.dragging = {x: e.clientX, yaw: state.yaw}; canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener("pointermove", e => { if (!state.dragging) return; state.yaw = (state.dragging.yaw + (e.clientX - state.dragging.x) * 0.6 + 360) % 360; if (!state.playing) render(); sync(); });
    const end = () => { state.dragging = null; }; canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end);
    canvas.style.touchAction = "pan-y";
    sync();
    if (state.playing) start(); else render();
    const api = {exercise: ex, motion: a.motion, play: start, pause: stop, view(name) { const v = VIEWS.find(x => x[0] === name); if (v) { state.yaw = v[1]; render(); sync(); } },
      speed(x) { state.speed = x <= 0.75 ? 0.5 : 1; render(); sync(); }, restart() { state.t = 0; render(); }, destroy: stop, state};
    el.__demo = api;
    return api;
  }

  /* ---------- muscle map (front and back), original simplified shapes ---------- */
  const MAP_REGIONS = {
    front: {chest: "M38 50q12-6 24 0v14q-12 5-24 0z", delt: "M28 47q6-5 10 1l-1 12q-7 0-9-6zM72 47q-6-5-10 1l1 12q7 0 9-6z", armF: "M25 62q5-2 8 2l-2 20q-5 1-7-3zM75 62q-5-2-8 2l2 20q5 1 7-3z",
      fore: "M22 86q5-2 8 1l-3 22q-4 1-6-2zM78 86q-5-2-8 1l3 22q4 1 6-2z", abs: "M42 66h16v32q-8 4-16 0z", thighF: "M38 104q6-3 11 1l-1 40q-6 2-10-1zM62 104q-6-3-11 1l1 40q6 2 10-1z",
      thighI: "M47 106q3 0 3 3l-1 26q-2 1-3-1zM53 106q-3 0-3 3l1 26q2 1 3-1z", shinB: "M38 150q5-2 9 1l-2 34q-4 1-6-2zM62 150q-5-2-9 1l2 34q4 1 6-2z"},
    back: {traps: "M40 40q10-6 20 0l-4 10q-6-2-12 0z", delt: "M28 47q6-5 10 1l-1 12q-7 0-9-6zM72 47q-6-5-10 1l1 12q7 0 9-6z", upperBack: "M38 52q12-4 24 0v10q-12 4-24 0z",
      lats: "M36 64q6 0 9 4l-1 20q-6-2-8-8zM64 64q-6 0-9 4l1 20q6-2 8-8z", lowBack: "M45 88h10v12h-10z", armB: "M25 62q5-2 8 2l-2 20q-5 1-7-3zM75 62q-5-2-8 2l2 20q5 1 7-3z",
      fore: "M22 86q5-2 8 1l-3 22q-4 1-6-2zM78 86q-5-2-8 1l3 22q4 1 6-2z", glute: "M38 100q6-3 11 1v12q-6 2-11-1zM62 100q-6-3-11 1v12q6 2 11-1z",
      thighB: "M38 116q6-2 11 1l-1 30q-6 2-10-1zM62 116q-6-2-11 1l1 30q6 2 10-1z", shinB: "M38 150q5-2 9 1l-2 24q-4 1-6-2zM62 150q-5-2-9 1l2 24q4 1 6-2z"}};
  const SILHOUETTE = "M50 8a10 10 0 1 1 0 20a10 10 0 1 1 0-20zM36 32h28q10 2 12 14l4 40q1 20-2 26l-4-2-4-24-2 18q4 4 2 44l-2 36-8 2-2-40-2-40h-4l-2 40-2 40-8-2-2-36q-2-40 2-44l-2-18-4 24-4 2q-3-6-2-26l4-40q2-12 12-14z";
  function muscleMap(primary, secondary) {
    const parts = partsFor(primary, secondary);
    const fig = (side, label) => `<figure class="muscle-fig"><svg viewBox="10 4 80 186" role="img" aria-label="${label}">
      <path class="mm-body" d="${SILHOUETTE}"/>${Object.entries(MAP_REGIONS[side]).map(([k, d]) => `<path class="mm-r${parts.pr.has(k) ? " mm-pr" : parts.se.has(k) ? " mm-se" : ""}" d="${d}"/>`).join("")}</svg><figcaption>${side === "front" ? "Front" : "Back"}</figcaption></figure>`;
    const names = (list) => list.join(", ");
    return `<div class="muscle-map">${fig("front", `Front of body. Primary: ${names(primary) || "none"}.`)}${fig("back", `Back of body. Secondary: ${names(secondary) || "none"}.`)}
      <ul class="muscle-legend"><li><i class="mm-key mm-pr"></i>Primary</li><li><i class="mm-key mm-se"></i>Secondary</li></ul></div>`;
  }

  /* ---------- instruction content shared by every exercise in a movement pattern ---------- */
  /* Breathing and tempo follow common strength-coaching practice; they are defaults, not prescriptions. */
  const PATTERN_NOTES = {
    squat: {breath: "Breathe in and brace before you descend; hold the brace through the bottom; breathe out as you pass the hardest part on the way up.", tempo: "About 2–3 seconds down, no bounce, then up with intent.", stabilizers: ["core", "lower back", "adductors"], joints: "Hip, knee and ankle flexion and extension", movement: "Squat (knee-dominant)", safety: ["Use safety arms or pins set just below your bottom position.", "Stop if you feel sharp knee, hip or back pain."]},
    legpress: {breath: "Breathe in as the platform comes down; breathe out as you press.", tempo: "About 2–3 seconds down, controlled press.", stabilizers: ["glutes", "core"], joints: "Hip and knee flexion and extension", movement: "Squat (machine)", safety: ["Lock the safety stops at a depth where your lower back stays on the pad.", "Never lock the knees hard at the top."]},
    lunge: {breath: "Breathe in on the way down; breathe out as you drive up.", tempo: "About 2 seconds down, controlled drive up.", stabilizers: ["glutes", "adductors", "core"], joints: "Hip, knee and ankle flexion and extension, single leg", movement: "Lunge / single-leg", safety: ["Hold a support if your balance is unsteady.", "Keep the front knee tracking over the toes."]},
    hinge: {breath: "Breathe in and brace before the lift; hold the brace through the pull; breathe out at the top.", tempo: "Controlled lowering, about 2–3 seconds.", stabilizers: ["core", "lats", "forearms"], joints: "Hip flexion and extension with a neutral spine", movement: "Hinge (hip-dominant)", safety: ["Keep the spine neutral; stop the range before the lower back rounds.", "If you have a back condition, follow your clinician's guidance on loaded hinging."]},
    glute: {breath: "Breathe out as the hips rise; breathe in as they lower.", tempo: "Pause one second at the top.", stabilizers: ["core", "hamstrings"], joints: "Hip extension", movement: "Hip extension / bridge", safety: ["Pad the bar across the hips.", "Finish with the ribs down, not by arching the lower back."]},
    hamcurl: {breath: "Breathe out as you curl; breathe in as you return.", tempo: "About 3 seconds on the way back.", stabilizers: ["calves"], joints: "Knee flexion", movement: "Knee flexion", safety: ["Line the machine's pivot up with your knee joint."]},
    legext: {breath: "Breathe out as you straighten; breathe in as you lower.", tempo: "Pause briefly at the top, lower over about 3 seconds.", stabilizers: [], joints: "Knee extension", movement: "Knee extension", safety: ["Line the machine's pivot up with your knee joint.", "Use a lighter load if the front of the knee is irritated."]},
    calf: {breath: "Breathe steadily; out as you rise.", tempo: "Pause at the top and in the stretch.", stabilizers: [], joints: "Ankle plantar flexion", movement: "Ankle extension", safety: ["Hold a support for balance."]},
    hpush: {breath: "Breathe in as the weight comes down; breathe out as you press.", tempo: "About 2 seconds down, touch without bouncing, press.", stabilizers: ["triceps", "shoulders", "core"], joints: "Shoulder horizontal adduction and elbow extension", movement: "Horizontal press", safety: ["Use safety arms, a spotter, or dumbbells when pressing heavy alone.", "Keep the shoulder blades pulled back and down."]},
    ipush: {breath: "Breathe in on the way down; breathe out as you press.", tempo: "About 2 seconds down, controlled press.", stabilizers: ["triceps", "core"], joints: "Shoulder flexion and elbow extension", movement: "Incline press", safety: ["Use safety arms or a spotter for barbell work."]},
    fly: {breath: "Breathe in as the arms open; breathe out as they close.", tempo: "Slow into the stretch, about 3 seconds.", stabilizers: ["biceps", "shoulders"], joints: "Shoulder horizontal adduction", movement: "Chest fly", safety: ["Keep a soft, fixed bend in the elbows.", "Stop the stretch before the front of the shoulder is uncomfortable."]},
    vpush: {breath: "Breathe in and brace; breathe out as you press overhead.", tempo: "Controlled lowering, about 2 seconds.", stabilizers: ["triceps", "core", "traps"], joints: "Shoulder flexion and elbow extension", movement: "Vertical press", safety: ["Squeeze the glutes so the lower back doesn't arch.", "Skip overhead pressing if it pinches the shoulder; try a landmine press."]},
    latraise: {breath: "Breathe out as you lift; breathe in as you lower.", tempo: "Lift in about 1 second, lower over 2–3.", stabilizers: ["traps"], joints: "Shoulder abduction or flexion", movement: "Raise", safety: ["Lift no higher than shoulder height if that's comfortable for you."]},
    reardelt: {breath: "Breathe out as you pull; breathe in as you return.", tempo: "Pause at the end of the pull.", stabilizers: ["upper back"], joints: "Shoulder horizontal abduction / external rotation", movement: "Rear delt / rotator cuff", safety: ["Use light loads and strict form."]},
    shrug: {breath: "Breathe steadily; out as you shrug.", tempo: "Hold the top for a second.", stabilizers: ["forearms"], joints: "Scapular elevation", movement: "Shrug", safety: ["Lift straight up; don't roll the shoulders."]},
    hpull: {breath: "Breathe out as you row; breathe in as you return.", tempo: "Pause with the shoulder blades squeezed.", stabilizers: ["biceps", "rear delts", "core"], joints: "Shoulder extension and scapular retraction", movement: "Horizontal pull", safety: ["Keep the spine neutral when bent over; use a chest-supported row if your back is sensitive."]},
    vpull: {breath: "Breathe out as you pull; breathe in as you lower.", tempo: "Full hang at the bottom, controlled lowering.", stabilizers: ["biceps", "core"], joints: "Shoulder adduction / extension", movement: "Vertical pull", safety: ["Lower to a full hang under control; don't drop into it."]},
    biceps: {breath: "Breathe out as you curl; breathe in as you lower.", tempo: "Lower over about 2–3 seconds.", stabilizers: ["forearms"], joints: "Elbow flexion", movement: "Elbow flexion", safety: ["Keep the elbows still; don't swing."]},
    triceps: {breath: "Breathe out as you extend; breathe in as you return.", tempo: "Controlled return, about 2 seconds.", stabilizers: ["shoulders"], joints: "Elbow extension", movement: "Elbow extension", safety: ["Use a lighter load if the elbow aches."]},
    forearm: {breath: "Breathe steadily.", tempo: "Slow and controlled.", stabilizers: [], joints: "Wrist and grip", movement: "Grip / forearm", safety: []},
    carry: {breath: "Breathe steadily behind a braced trunk.", tempo: "Short, even steps.", stabilizers: ["core", "traps", "forearms"], joints: "Gait under load", movement: "Carry", safety: ["Set the weights down with a hinge, not a rounded back."]},
    core: {breath: "Breathe in short, controlled breaths without losing the brace.", tempo: "Hold or move slowly.", stabilizers: ["glutes", "shoulders"], joints: "Trunk stability", movement: "Core stability", safety: ["Stop if the lower back starts to ache."]},
    flexion: {breath: "Breathe out as you curl; breathe in as you return.", tempo: "Slow and controlled.", stabilizers: ["hip flexors"], joints: "Spinal flexion", movement: "Core flexion", safety: ["If you have a disc condition, ask your clinician about loaded spinal flexion."]},
    cardio: {breath: "Breathe rhythmically; you should be able to talk at a steady pace.", tempo: "As programmed.", stabilizers: [], joints: "Cyclic whole-body movement", movement: "Conditioning", safety: ["Stop if you feel chest pain, dizziness or unusual shortness of breath."]},
    plyo: {breath: "Breathe out on take-off.", tempo: "Explosive up, soft landing.", stabilizers: ["core", "calves"], joints: "Triple extension and landing", movement: "Jumps / power", safety: ["Land softly with knees over toes.", "Skip impact work if you've been told to avoid it."]},
    olympic: {breath: "Breathe in and brace before each rep.", tempo: "Explosive, technical.", stabilizers: ["core", "traps", "forearms"], joints: "Triple extension and catch", movement: "Olympic lift", safety: ["Learn the technique with a qualified coach and an empty bar first."]},
    mobility: {breath: "Breathe slowly; relax deeper on each breath out.", tempo: "Hold 20–45 seconds or move slowly.", stabilizers: [], joints: "Range of motion", movement: "Mobility", safety: ["Stretch to mild tension, never pain."]}};

  const REVIEWED = {}; // motion id → {by, date}. Empty until a qualified reviewer signs a movement off.
  function status(ex) { const a = assign(ex); if (!a) return {state: "missing", label: "No demonstration yet"}; const r = REVIEWED[a.motion]; return r ? {state: "verified", label: `Reviewed by ${r.by}`, motion: a.motion} : {state: "review", label: "Awaiting expert review", motion: a.motion}; }

  /* Natural-language requests Coach can route to a demonstration. Returns null when it isn't one. */
  function intent(text) {
    const t = String(text || "").toLowerCase().replace(/[’']/g, "'");
    if (!/\b(show|demo|demonstrat|how (do|should) i|how to|form|technique|animation|from the (side|front|back|rear)|slow (that|it) down|replay|what muscles|where should my feet)\b/.test(t)) return null;
    if (/\b(don't|do not|stop) show/.test(t)) return {action: "close"};
    const view = /\bside\b/.test(t) ? "side" : /\b(back|rear|behind)\b/.test(t) ? "rear" : /\bfront\b/.test(t) ? "front" : /\bangle/.test(t) ? "angled" : null;
    const speed = /\b(slow|slower|half speed)\b/.test(t) ? 0.5 : /\b(normal|full) speed\b/.test(t) ? 1 : null;
    const focus = /\bmuscle/.test(t) ? "muscles" : /\bbreath/.test(t) ? "breathing" : /\b(feet|foot|stance)\b/.test(t) ? "setup" : /\b(wrong|mistake)/.test(t) ? "mistakes" : /\b(alternative|easier|substitute|instead|swap)\b/.test(t) ? "alternatives" : /\b(adjust|set ?up|seat)\b/.test(t) ? "setup" : null;
    return {action: "show", view, speed, focus};
  }

  const api = {assign, status, mount, muscleMap, intent, sample, solve, timeline, MOTIONS: M, PATTERN_NOTES, REVIEWED, partsFor, draw, fitFor, VIEWS};
  if (typeof module === "object" && module.exports) module.exports = api;
  root.RWExerciseDemo = api;
})(typeof window !== "undefined" ? window : globalThis);
