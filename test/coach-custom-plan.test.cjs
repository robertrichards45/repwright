const { customizedWorkoutPlan, intent } = require('../public/coach-actions.js');
const assert = require('assert/strict');
const test = require('node:test');

test('coach generates a basic plan object from customization request', () => {
  const userText = "Can you make me a custom workout plan?";
  const detected = intent(userText);
  assert.equal(detected && detected.type, 'customize');
  assert.equal(typeof detected.customPlan, 'object');
  assert.ok(Array.isArray(detected.customPlan.split));
  assert.equal(detected.customPlan.split.length, 3); // Default 3-day split
  assert.match(detected.customPlan.split[0].name, /push|workout 1/i);
});
