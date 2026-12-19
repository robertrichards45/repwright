// Stress matrix for RWEventPrep (directive priority 5): every event, lead times 1-52 weeks, three levels,
// four histories and missed-week adjustments. Asserts structural invariants rather than exact numbers.
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../public/event-prep');
const DAY = 864e5, start = new Date(2027, 2, 1).getTime();
const histories = {
  none: [],
  low: [{km:0}, {km:4}, {km:5}, {km:3}, {km:5}],
  steady: [{km:6}, {km:25}, {km:28}, {km:26}, {km:30}],
  big: [{km:10}, {km:80}, {km:85}, {km:90}, {km:75}],
};
const phases = ['base', 'build', 'peak', 'taper'];
test('every event, lead time, level and history yields a valid plan and finite targets', () => {
  let plans = 0, targets = 0;
  for (const event of Object.keys(E.EVENTS)) for (let weeks = 1; weeks <= 52; weeks += weeks < 8 ? 1 : 5) for (const level of ['beginner', 'intermediate', 'advanced']) {
    const r = E.planEvent({event, eventDate:start + weeks * 7 * DAY - DAY, startDate:start, level, daysPerWeek:2 + weeks % 5});
    assert.equal(r.ok, true, `${event} ${weeks}`); plans++;
    assert.equal(r.plan.length, r.weeks);
    assert.equal(r.phases.base + r.phases.build + r.phases.peak + r.phases.taper, r.weeks);
    let last = -1;
    r.plan.forEach((w, i) => {
      const p = phases.indexOf(w.phase); assert.ok(p >= last, `${event} ${weeks} phase order`); last = p;
      assert.ok(w.volume >= .4 && w.volume <= 1, `${event} volume ${w.volume}`);
      assert.equal(w.start, r.plan[0].start + i * 7 * DAY);
      assert.ok(typeof w.focus === 'string' && w.focus.length > 10);
      if (w.recovery) assert.notEqual(w.phase, 'taper');
    });
    assert.equal(r.plan[0].checkpoint, 'baseline');
    if (r.weeks > 1) assert.equal(r.plan.at(-1).phase, 'taper');
    for (const [name, h] of Object.entries(histories)) for (let i = 0; i < r.weeks; i += Math.max(1, Math.floor(r.weeks / 4))) {
      const t = E.weekTargets(r, h, i, {level});
      if (t === null) { assert.ok(['strength', 'general'].includes(r.kind) || (r.kind === 'ocr' && !E.EVENTS[event].runKm)); continue; }
      targets++;
      for (const k of ['km', 'longKm', 'sessions', 'peakKm']) assert.ok(Number.isFinite(t[k]) && t[k] > 0, `${event} ${name} ${k}=${t[k]}`);
      assert.ok(t.longKm <= t.km + 1e-9, `${event} ${name} long ${t.longKm} > ${t.km}`);
      assert.ok(t.sessions >= 2 && t.sessions <= 5);
      assert.ok(t.km >= (t.kind === 'ride' ? 15 : 5));
      const best = Math.max(0, ...h.slice(1, 5).map(x => x.km));
      if (best) assert.ok(t.km <= Math.max(best * 1.1, t.kind === 'ride' ? 15 : 5) + 1e-9, `${event} ${name} growth cap`);
      if (r.plan[i].recovery) assert.equal(t.keySession, null);
      if (t.keySession) assert.ok(t.keySession.totalSeconds > 0 && t.keySession.steps.every(s => s.seconds > 0));
      for (const lifts of [[], [1, 3, 5], [1, 2, 3, 4, 5, 6], [0, 1, 2, 3, 4, 5, 6]]) {
        const wk = E.weekSchedule(t, lifts);
        assert.equal(wk.filter(d => d.kind === 'long').length, 1, `${event} one long session`);
        const sum = wk.reduce((a, d) => a + (d.km || 0), 0);
        assert.ok(wk.every(d => d.km === null || (Number.isFinite(d.km) && d.km > 0)), `${event} finite distances`);
        assert.ok(sum <= t.km + 1 && sum >= t.km - Math.max(1, t.km * .45), `${event} ${name} schedule total ${sum} vs ${t.km}`);
        assert.ok(wk.filter(d => d.kind).length <= Math.max(2, t.sessions));
      }
    }
    const adj = E.adjustForMissed(r, 3, start + Math.floor(r.weeks / 2) * 7 * DAY);
    assert.equal(adj.eventDate, r.eventDate);
    adj.plan.forEach((w, i) => assert.ok(w.volume <= Math.max(r.plan[i].volume, .6) + 1e-9));
  }
  assert.ok(plans > 500 && targets > 1000, `${plans} plans, ${targets} targets`);
});
test('interval formats stay valid at every level and duration', () => {
  for (const f of ['tabata', 'sprint', 'pyramid', 'variable', 'threshold', 'aerobic', 'recovery']) for (const level of ['beginner', 'intermediate', 'advanced', 'unknown']) for (const minutes of [10, 30, 90]) {
    const x = E.intervals(f, {level, minutes});
    assert.ok(x.steps[0].type === 'warmup' && x.steps.at(-1).type === 'cooldown');
    assert.ok(x.steps.every(s => Number.isInteger(s.seconds) && s.seconds > 0));
    assert.ok(x.workSeconds > 0 && x.totalSeconds > x.workSeconds && x.totalSeconds < 3 * 3600);
  }
});
test('heart-rate zones and predictions stay sane across ages and inputs', () => {
  for (let age = 14; age <= 85; age += 3) for (const restingHr of [undefined, 45, 70, 95]) {
    const z = E.hrZones({age, restingHr});
    assert.ok(z.max > 140 && z.max < 205);
    z.zones.forEach(b => assert.ok(b.low < b.high && b.high <= z.max));
  }
  for (const [s, km] of [[900, 3], [1500, 5], [3300, 10], [7200, 21.1]]) for (const target of [1.6, 5, 10, 21.1, 42.2]) {
    const p = E.predictTime(s, km, target);
    assert.ok(p.seconds > 0 && Number.isFinite(p.seconds)); assert.ok(['good', 'fair', 'low'].includes(p.confidence));
    if (target > km) assert.ok(p.seconds / target > s / km); // longer races are slower per km
  }
});
test('strength forecast never returns NaN across noisy histories', () => {
  const now = start + 200 * DAY;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let run = 0; run < 300; run++) {
    const n = Math.floor(rnd() * 14), pts = Array.from({length:n}, () => ({date:now - Math.floor(rnd() * 100) * DAY, estimate:150 + rnd() * 200}));
    const f = E.strengthForecast(pts, 100 + rnd() * 300, now + (1 + Math.floor(rnd() * 30)) * 7 * DAY, now);
    assert.ok(['on-track', 'stretch', 'unlikely', 'reached', 'insufficient'].includes(f.status));
    for (const v of Object.values(f)) if (typeof v === 'number') assert.ok(Number.isFinite(v));
  }
});
