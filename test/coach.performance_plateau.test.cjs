const test = require('node:test');
const assert = require('node:assert/strict');
const Longitudinal = require('../public/coach-longitudinal.js');
test('coach.performance_plateau detects a plateau when no significant increase in load', () => {
  const now = Date.now();
  const exerciseId = 'bench_press';
  // Create 5 sets spaced out with no increase in load
  const rows = Array.from({length:5}, (v,i) => ({
    id: `sess${i}`,
    at: now - i * 7*86400000,
    completed:true,
    exerciseId,
    load: 100,
    unit:'lb',
    reps:5,
    pain:false,
    failed:false
  }));
  const res = Longitudinal.performance_plateau(rows, { exerciseId, now });
  assert(res && res.plateau === true, 'Should detect a plateau when loads are not increasing');
});
test('coach.performance_plateau does not detect an early "plateau" if load is improving', () => {
  const now = Date.now();
  const exerciseId = 'squat';
  const rows = [
    { id:'a', at:now-30*86400000, completed:true, exerciseId, load:100, unit:'lb', reps:5, pain:false, failed:false },
    { id:'b', at:now-20*86400000, completed:true, exerciseId, load:105, unit:'lb', reps:5, pain:false, failed:false },
    { id:'c', at:now-10*86400000, completed:true, exerciseId, load:110, unit:'lb', reps:5, pain:false, failed:false }
  ];
  const res = Longitudinal.performance_plateau(rows, { exerciseId, now });
  assert(res && res.plateau === false, 'Should not detect a plateau if performance is increasing');
});