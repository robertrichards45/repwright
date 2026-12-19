const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../public/event-prep');
const DAY = 864e5, start = new Date(2027, 0, 4).getTime();

test('a 16-week half marathon plan has base, build, peak and taper in order, with recovery weeks', () => {
  const r = E.planEvent({event:'half-marathon', eventDate:start + 16 * 7 * DAY, startDate:start, baseline:{recentKm:5, recentSeconds:1650, longestRecentKm:10}});
  assert.equal(r.ok, true); assert.equal(r.weeks, 16);
  const order = r.plan.map(w => w.phase);
  assert.deepEqual([...new Set(order)], ['base', 'build', 'peak', 'taper']);
  assert.equal(r.phases.taper, 2);
  assert.ok(r.plan.some(w => w.recovery) && r.plan.filter(w => w.recovery).every(w => w.volume === .6));
  assert.equal(r.plan[0].checkpoint, 'baseline');
  assert.ok(r.plan.filter(w => w.checkpoint === 'checkpoint').length >= 2);
  const taper = r.plan.filter(w => w.phase === 'taper');
  assert.ok(taper.every(w => w.volume < r.plan.find(x => x.phase === 'peak').volume));
  assert.ok(r.predicted && r.predicted.seconds > 1650 * 4 && r.predicted.confidence === 'low');
});

test('military tests list components and point to the official standard', () => {
  for (const event of ['usmc-pft', 'usmc-cft', 'army-aft', 'police-fitness']) {
    const r = E.planEvent({event, eventDate:start + 8 * 7 * DAY, startDate:start});
    assert.equal(r.ok, true); assert.ok(r.components.length >= 3); assert.match(r.standardNote, /official/);
    assert.equal(r.plan.at(-1).phase, 'taper');
  }
});

test('short or past dates are handled honestly', () => {
  assert.equal(E.planEvent({event:'5k', eventDate:start - DAY, startDate:start}).reason, 'date-passed');
  assert.equal(E.planEvent({event:'nope', eventDate:start + 30 * DAY, startDate:start}).reason, 'unknown-event');
  const short = E.planEvent({event:'10k', eventDate:start + 10 * DAY, startDate:start});
  assert.equal(short.ok, true); assert.ok(short.warnings.length >= 1);
  const longRace = E.planEvent({event:'marathon', eventDate:start + 8 * 7 * DAY, startDate:start, baseline:{longestRecentKm:3}});
  assert.ok(longRace.warnings.some(w => /12 or more weeks/.test(w)));
});

test('missed weeks lighten the return week without moving the event or cramming', () => {
  const r = E.planEvent({event:'5k', eventDate:start + 10 * 7 * DAY, startDate:start});
  const a = E.adjustForMissed(r, 2, start + 3 * 7 * DAY);
  assert.equal(a.eventDate, r.eventDate); assert.equal(a.plan[3].volume <= .6, true);
  assert.ok(a.plan.every((w, i) => w.volume <= Math.max(r.plan[i].volume, .6)));
  assert.equal(E.adjustForMissed(r, 1, start).adjustments.length, 0);
});

test('pace, prediction and duration estimates', () => {
  assert.equal(E.pacePerKm(1500, 5), 300);
  const p = E.predictTime(1500, 5, 10);
  assert.ok(p.seconds > 3000 && p.seconds < 3200); assert.equal(p.confidence, 'good');
  assert.equal(E.formatTime(3725), '1:02:05'); assert.equal(E.formatTime(305), '5:05');
  assert.equal(E.estimateDuration(8, 330), 2640);
  assert.equal(E.predictTime(0, 5, 10), null);
});

test('best recent effort uses only efforts with distance and time', () => {
  const now = start + 30 * DAY;
  const efforts = [
    {kind:'run', km:5, seconds:1560, date:now - 5 * DAY}, {kind:'run', km:3, date:now - 5 * DAY},
    {kind:'run', km:5, seconds:1500, date:now - 10 * DAY}, {kind:'run', km:5, seconds:1200, date:now - 200 * DAY},
    {kind:'ride', km:20, seconds:2400, date:now - 2 * DAY}, {kind:'run', km:5, seconds:100, date:now - 3 * DAY},
  ];
  const b = E.bestRecentEffort(efforts, 'run', now);
  assert.equal(b.seconds, 1500); assert.equal(b.km, 5);
  assert.equal(E.bestRecentEffort([], 'run', now), null);
});

test('distance text and cardio kind parsing', () => {
  assert.ok(Math.abs(E.toKm('3.1 mi') - 4.989) < .01);
  assert.equal(E.toKm('5 km'), 5); assert.equal(E.toKm('400m'), .4); assert.equal(E.toKm('2,5 km'), 2.5);
  assert.equal(E.toKm('3'), null); assert.ok(Math.abs(E.toKm('3', 'mi') - 4.828) < .01);
  assert.equal(E.toKm('far'), null);
  assert.equal(E.cardioKind('outdoor-run'), 'run'); assert.equal(E.cardioKind('Spin bike — steady'), 'ride');
  assert.equal(E.cardioKind('rowing-machine-steady'), 'row'); assert.equal(E.cardioKind('incline-treadmill-walk'), 'other');
});

test('weekly history groups by Monday week, newest first', () => {
  const mon = new Date(2027, 0, 11, 9).getTime(); // a Monday
  const now = mon + 2 * DAY;
  const h = E.weeklyHistory([
    {kind:'run', km:5, seconds:1500, date:mon + DAY}, {kind:'run', km:8, date:mon - 2 * DAY},
    {kind:'run', km:4, seconds:1300, date:mon - 6 * DAY}, {kind:'ride', km:30, date:mon},
  ], 'run', now, 4);
  assert.equal(h[0].km, 5); assert.equal(h[0].pace, 300);
  assert.equal(h[1].km, 12); assert.equal(h[1].sessions, 2); assert.equal(h[1].longest, 8); assert.equal(h[1].pace, 325);
  assert.equal(h[2].km, 0);
});

test('week targets follow the log, cap growth at 10%, and drop for recovery and taper', () => {
  const r = E.planEvent({event:'half-marathon', eventDate:start + 16 * 7 * DAY, startDate:start, daysPerWeek:4});
  const hist = [{km:0}, {km:20}, {km:22}, {km:18}, {km:20}];
  const peakIdx = r.plan.findIndex(w => w.phase === 'peak');
  const t = E.weekTargets(r, hist, peakIdx);
  assert.equal(t.basis, 'recent-log'); assert.ok(t.km <= 22 * 1.1 + .01, t.km);
  assert.ok(t.longKm < t.km && t.longKm <= 21.1 * .85);
  assert.ok(t.keySession && t.keySession.steps.length > 2);
  const rec = r.plan.findIndex(w => w.recovery);
  assert.ok(E.weekTargets(r, hist, rec).km <= 20 * .7 + .01); assert.equal(E.weekTargets(r, hist, rec).keySession, null);
  const taper = E.weekTargets(r, hist, r.plan.length - 1); assert.ok(taper.km < 22);
  const fresh = E.weekTargets(r, [], 0); assert.equal(fresh.basis, 'starting-estimate'); assert.ok(fresh.km >= 5);
  assert.equal(E.weekTargets(E.planEvent({event:'strength-milestone', eventDate:start + 60 * DAY, startDate:start}), hist, 0), null);
  const pft = E.weekTargets(E.planEvent({event:'usmc-pft', eventDate:start + 70 * DAY, startDate:start, daysPerWeek:4}), hist, 2);
  assert.equal(pft.sessions, 3);
  const small = E.weekTargets(r, [{km:0}, {km:5}, {km:5}, {km:5}, {km:5}], 0);
  assert.equal(small.sessions, 2); assert.ok(small.longKm >= small.km / 2 - .01);
  assert.equal(small.reachable, false); assert.match(small.reachWarning, /10% a week/);
  const early = E.weekTargets(r, hist, 0); assert.equal(early.reachable, true); assert.equal(early.reachWarning, null);
});

test('heart-rate zones use measured values first and are ordered', () => {
  const k = E.hrZones({age:40, restingHr:60});
  assert.equal(k.max, 180); assert.equal(k.method, 'heart-rate reserve'); assert.equal(k.maxSource, 'estimated from age');
  assert.equal(k.zones[1].low, 132); // 60 + .6*120
  k.zones.forEach((z, i) => { assert.ok(z.low < z.high); if (i) assert.ok(z.low >= k.zones[i - 1].low); });
  assert.equal(E.hrZones({maxHr:190}).maxSource, 'measured');
  assert.equal(E.hrZones({}), null);
});

test('interval formats are explicit work and recovery steps', () => {
  const t = E.intervals('tabata');
  assert.equal(t.rounds, 8); assert.equal(t.workSeconds, 160);
  assert.equal(t.steps[0].type, 'warmup'); assert.equal(t.steps.at(-1).type, 'cooldown');
  assert.notEqual(t.steps.at(-2).type, 'recover');
  const p = E.intervals('pyramid', {level:'advanced'});
  const works = p.steps.filter(s => s.type === 'work').map(s => s.seconds);
  assert.deepEqual(works, [72, 144, 216, 144, 72]);
  assert.ok(E.intervals('sprint', {level:'beginner'}).rounds < E.intervals('sprint', {level:'advanced'}).rounds);
  assert.equal(E.intervals('threshold').steps.find(s => s.type === 'work').zone, 'Zone 4');
  assert.equal(E.intervals('aerobic', {minutes:40}).workSeconds, 2400);
  assert.equal(E.intervals('bogus'), null);
});

test('event summary gives Coach a compact read-only view', () => {
  const now = start + 3 * 7 * DAY + DAY;
  const goal = {event:'10k', date:new Date(start + 10 * 7 * DAY).toISOString().slice(0, 10), saved:start, recentKm:5, recentMin:25};
  const efforts = [{kind:'run', km:6, seconds:1900, date:now - 8 * DAY}, {kind:'run', km:5, date:now - 15 * DAY}];
  const sm = E.eventSummary(goal, efforts, now);
  assert.equal(sm.status, 'active'); assert.equal(sm.week, 4); assert.ok(sm.daysLeft > 40 && sm.daysLeft < 50);
  assert.ok(sm.thisWeek.targetKm > 0 && sm.thisWeek.kind === 'run'); assert.ok(sm.predictedSeconds > 3000);
  assert.equal(E.eventSummary({event:'10k', date:'2020-01-01'}, [], now).status, 'date-passed');
  assert.equal(E.eventSummary(null, [], now), null);
  const before = JSON.stringify(goal); E.eventSummary(goal, efforts, now); assert.equal(JSON.stringify(goal), before);
});

test('strength forecast reads the athlete trend and is honest about uncertainty', () => {
  const now = start + 100 * DAY, wk = 7 * DAY;
  const climbing = Array.from({length:8}, (_, i) => ({date:now - (7 - i) * wk, estimate:250 + i * 2.5}));
  const ev = now + 10 * wk;
  const ok = E.strengthForecast(climbing, 280, ev, now);
  assert.equal(ok.status, 'on-track'); assert.equal(ok.current, 267.5); assert.ok(ok.projected >= 280);
  assert.equal(E.strengthForecast(climbing, 330, ev, now).status, 'unlikely');
  assert.equal(E.strengthForecast(climbing, 260, ev, now).status, 'reached');
  const flat = climbing.map(p => ({...p, estimate:300}));
  assert.equal(E.strengthForecast(flat, 301, ev, now).status, 'stretch'); // within 0.5% a week
  assert.equal(E.strengthForecast(flat, 340, ev, now).status, 'unlikely');
  assert.equal(E.strengthForecast(climbing.slice(-2), 280, ev, now).status, 'insufficient');
  assert.equal(E.strengthForecast(climbing, 280, now - DAY, now).status, 'invalid');
  // two logs in one week count once, as that week's best
  const dup = [...climbing, {date:now - 1000, estimate:200}];
  assert.equal(E.strengthForecast(dup, 280, ev, now).current, 267.5);
});

test('zone minutes by set average and intensity balance', () => {
  const z = E.hrZones({age:40, restingHr:60}); // Z1 120-132, Z2 132-144, Z3 144-156, Z4 156-168, Z5 168-180
  const zm = E.zoneMinutes([{bpm:110, minutes:10}, {bpm:138, minutes:40}, {bpm:150, minutes:10}, {bpm:165, minutes:5}, {bpm:190, minutes:2}, {bpm:0, minutes:30}, {bpm:140}], z);
  assert.equal(zm.total, 67); assert.equal(zm.belowZone1, 10);
  assert.deepEqual(zm.zones.map(x => x.minutes), [0, 40, 10, 5, 2]);
  assert.equal(zm.easyShare, .75);
  assert.equal(E.intensityBalance(zm, 'build').status, 'ok');
  assert.equal(E.intensityBalance(zm, 'base').status, 'ok');
  const hard = E.zoneMinutes([{bpm:160, minutes:50}, {bpm:138, minutes:20}], z);
  assert.equal(E.intensityBalance(hard, 'base').status, 'too-hard');
  const easy = E.zoneMinutes([{bpm:135, minutes:90}], z);
  assert.equal(E.intensityBalance(easy, 'build').status, 'no-intensity'); assert.equal(E.intensityBalance(easy, 'base').status, 'ok');
  assert.equal(E.intensityBalance(E.zoneMinutes([{bpm:135, minutes:30}], z), 'base'), null);
  assert.equal(E.zoneMinutes([], null), null);
});

test('profile experience levels map to scaling levels', () => {
  assert.equal(E.normLevel('new'), 'beginner'); assert.equal(E.normLevel('returning'), 'beginner');
  assert.equal(E.normLevel('experienced'), 'intermediate'); assert.equal(E.normLevel('competitive'), 'advanced');
  assert.equal(E.normLevel(undefined), 'intermediate');
  assert.ok(E.intervals('sprint', {level:'new'}).rounds < E.intervals('sprint', {level:'professional'}).rounds);
});

test('event suggestions follow logged history and goals', () => {
  const now = start + 50 * DAY;
  const runs = km => [{kind:'run', km, seconds:km * 330, date:now - 5 * DAY}];
  assert.equal(E.suggestEvents({efforts:runs(12), now})[0].event, 'half-marathon');
  assert.equal(E.suggestEvents({efforts:runs(6), now})[0].event, '10k');
  assert.equal(E.suggestEvents({efforts:runs(3), now})[0].event, '5k');
  assert.equal(E.suggestEvents({efforts:[{kind:'run', km:12, date:now - 200 * DAY}], goals:['muscle'], now}).length, 0);
  const st = E.suggestEvents({goals:['strength'], topLift:{id:'back-squat', name:'Back squat', current:301}, now});
  assert.equal(st[0].event, 'strength-milestone'); assert.equal(st[0].targetLb, 320); assert.equal(st[0].liftId, 'back-squat');
  assert.equal(E.suggestEvents({goals:['strength'], topLift:{id:'x', name:'X', current:200}, level:'new', now})[0].targetLb, 220);
  const fresh = E.suggestEvents({goals:['general'], level:'new', now});
  assert.equal(fresh[0].event, '5k'); assert.match(fresh[0].why, /walk-run/); assert.equal(fresh[0].weeks, 10);
  const multi = E.suggestEvents({goals:['strength', 'conditioning'], efforts:[...runs(6), {kind:'ride', km:70, date:now - DAY}], topLift:{id:'b', name:'Bench', current:200}, now});
  assert.deepEqual(multi.map(x => x.event), ['10k', 'cycling-century', 'strength-milestone']);
  assert.ok(multi.every(x => x.date > now));
});

test('pace guide orders paces from fast to slow and uses the athlete effort', () => {
  const g = E.paceGuide({km:5, seconds:1500});
  assert.deepEqual(g.interval, [288, 300]);
  assert.ok(g.interval[1] <= g.threshold[0] && g.threshold[0] <= g.threshold[1] && g.threshold[1] < g.easy[0] && g.easy[0] <= g.long[0]);
  assert.equal(g.easy[0], 375);
  assert.equal(E.paceGuide(null), null); assert.equal(E.paceGuide({km:.5, seconds:200}), null);
});

test('week schedule places runs around lifting days: long on the weekend, key mid-week, easy fills, totals match', () => {
  const r = E.planEvent({event:'half-marathon', eventDate:start + 16 * 7 * DAY, startDate:start, daysPerWeek:5});
  const hist = [{km:0}, {km:30}, {km:32}, {km:28}, {km:30}];
  const build = r.plan.findIndex(w => w.phase === 'build' && !w.recovery);
  const t = E.weekTargets(r, hist, build);
  assert.ok(t.keySession);
  const week = E.weekSchedule(t, [1, 3, 5]);
  assert.equal(week.length, 7); assert.deepEqual(week.map(d => d.dow), [1, 2, 3, 4, 5, 6, 0]);
  const long = week.find(d => d.kind === 'long'), key = week.find(d => d.kind === 'key');
  assert.ok([6, 0].includes(long.dow) && !long.lift);
  assert.ok([2, 3, 4, 1].includes(key.dow) && key.minutes > 0);
  const adj = (a, b) => Math.abs([1,2,3,4,5,6,0].indexOf(a) - [1,2,3,4,5,6,0].indexOf(b)) === 1;
  assert.ok(!adj(key.dow, long.dow), 'hard session not next to the long run');
  const runs = week.filter(d => d.kind);
  assert.ok(runs.length <= t.sessions);
  if (runs.some(d => d.lift)) assert.ok(week.filter(d => !d.lift).every(d => d.kind), 'lifting days only once every free day has a run');
  assert.ok(runs.filter(d => d.lift).every(d => d.afterLifting));
  const total = runs.reduce((a, d) => a + (d.km || 0), 0);
  assert.ok(Math.abs(total - t.km) < 0.6, `${total} vs ${t.km}`);
  assert.ok(week.filter(d => d.kind === 'easy').every(d => d.km >= 3));
  const busy = E.weekSchedule(t, [1, 2, 3, 4, 5, 6]);
  assert.equal(busy.find(d => d.kind === 'long').dow, 0);
  assert.ok(busy.filter(d => d.kind && d.kind !== 'long').every(d => d.afterLifting));
  const rec = E.weekSchedule(E.weekTargets(r, hist, r.plan.findIndex(w => w.recovery)), [1, 3, 5]);
  assert.equal(rec.filter(d => d.kind === 'key').length, 0);
  assert.equal(E.weekSchedule(null, []), null);
});
