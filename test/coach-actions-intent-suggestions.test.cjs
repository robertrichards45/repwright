const test = require('node:test');
const assert = require('node:assert/strict');
const PATH = require('path');
const fs = require('fs');
const COACH_ACTIONS = require(PATH.resolve(__dirname, '../public/coach-actions.js'));

test('coach intent: modification requests yield actionable suggestions', () => {
  // Should offer suggestions for a dislike modification
  const intent = COACH_ACTIONS.intent("I don't like this exercise");
  assert(intent && intent.dislike, 'Should recognize dislike intent');
  assert(Array.isArray(intent.suggestions), 'Should provide suggestions for dislike intent');
  assert(intent.suggestions.length > 0, 'Suggestions should not be empty');

  // Should offer suggestions for general modification
  const gen = COACH_ACTIONS.intent('Could you change my workout?');
  assert(gen && gen.general, 'Should recognize general modify intent');
  assert(Array.isArray(gen.suggestions), 'Suggestions must be present for general modify');
});
