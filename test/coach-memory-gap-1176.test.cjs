"use strict";
const assert = require('node:assert/strict');
const {strength,transitionPlan} = require('../public/coach-longitudinal');

const sessions = [
  // Previous session where user had knee pain, should persist
  { id: 'session1', start: Date.now()-5*86400000, completionOnly: false, exercises: [
    { kind: 'strength', exId: 'squat', sets: [
      { done: true, t: 'n', u: 'lb', w: 100, r: 5, feedback: { effort: 'pain' }, notes: 'user complained of knee pain' }
    ] }
  ] }
];

const persistentConstraints = [{type:'pain', bodyPart: 'knee'}];
const plan = transitionPlan(sessions, {goal:'strength', unit:'lb', now: Date.now(),
  exercises: [{exerciseId: 'squat', kind: 'strength', increment: 5}], persistentConstraints });

assert(plan.items.some(item => item.exerciseId === 'squat' && item.reason && /pain|constraint/i.test(item.reason)),
  'Coach plan should respect persistent user constraints like knee pain as a durable memory');
// Explicit regression: plan must include evidence of respecting durable constraints
assert(plan.items.find(item => item.exerciseId === 'squat').reason &&
       /knee/i.test(plan.items.find(item => item.exerciseId === 'squat').reason),
       'Coach durable memory must appear in plan reason');
