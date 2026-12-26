const test = require('node:test');
const assert = require('node:assert/strict');
const coachActions = require('../public/coach-actions.js');

test('detects recovery/guidance intent in soreness/frustration', () => {
  const cases = [
    "My legs are so sore after squats, still hurts three days later",
    "I'm having trouble recovering between workouts",
    "I'm frustrated how I keep getting sore and can't finish my week",
    "This is difficult, soreness lasts too long",
    "I always feel tight and tired the day after legs",
    "My muscles are just not recovering, what gives?"
  ];
  let flagged = 0;
  for (const text of cases) {
    const intent = coachActions.intent(text);
    if (intent && intent.type === 'recovery' && intent.guidance === true) flagged++;
  }
  assert(flagged >= 4, `Expected at least 4 of 6 phrases to be flagged for recovery guidance, got ${flagged}`);
});

test('does not misclassify a basic question about soreness', () => {
  const intent = coachActions.intent("What should I do if I'm sore after squats?");
  assert(!intent || intent.type !== 'recovery', 'Should not treat user questions as guidance requests');
});
