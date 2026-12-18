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

test('best recent effort uses only logged distance and time', () => {
  const now = start + 30 * DAY;
  const sessions = [
    {start:now - 5 * DAY, exercises:[{kind:'cardio', cardioType:'run', sets:[{km:5, sec:1560, done:true}, {km:3, done:true}]}]},
    {start:now - 10 * DAY, exercises:[{kind:'cardio', cardioType:'run', sets:[{km:5, sec:1500, done:true}]}]},
    {start:now - 200 * DAY, exercises:[{kind:'cardio', cardioType:'run', sets:[{km:5, sec:1200, done:true}]}]},
    {start:now - 2 * DAY, exercises:[{kind:'cardio', cardioType:'bike', sets:[{km:20, sec:2400, done:true}]}]},
  ];
  const b = E.bestRecentEffort(sessions, 'run', now);
  assert.equal(b.seconds, 1500); assert.equal(b.km, 5);
  assert.equal(E.bestRecentEffort([], 'run', now), null);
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
