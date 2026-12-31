const test = require('node:test');
const assert = require('node:assert/strict');
const { intent } = require('../public/coach-actions');

test('coach intent: general tweak introduces suggestion', t => {
  const cases = [
    'Can you tweak my routine?',
    'Would you please make changes to my program?',
    'Could you adjust my workout split?',
    'Will you make any edits to my plan?'
  ];
  for (const q of cases) {
    const res = intent(q);
    assert.ok(res && res.general, `intent should detect general change for: ${q}`);
    assert.ok(res.suggestedEdit && typeof res.suggestedEdit.description === 'string', 'suggestedEdit is present and descriptive');
    assert.match(res.suggestedEdit.description, /swap|set|increase|vary|tweak/i, 'Edit suggestion includes swap/set/tweak');
  }
});
