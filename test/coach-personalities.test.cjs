const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/coach-personalities');
const RWGuided = require('../public/guided-coach');
const { previewCue, styleFor, voiceFor, coachingRule } = require('../coach-voice');

const expected = ['calm','motivational','intense','gymBro','drill','trainer','supportive','competitive','discipline','beginner'];

test('registry holds the four original and six expanded personalities with stable ids', () => {
  assert.deepEqual(P.ids, expected);
  assert.equal(P.DEFAULT_ID, 'motivational');
  assert.equal(new Set(Object.values(P.labels)).size, expected.length);
});

test('original personalities keep their labels, auto voices and speeds', () => {
  assert.deepEqual({calm:P.labels.calm, gymBro:P.labels.gymBro}, {calm:'Calm', gymBro:'Gym Bro'});
  assert.deepEqual([P.get('calm').autoVoice,P.get('motivational').autoVoice,P.get('intense').autoVoice,P.get('gymBro').autoVoice], ['sage','marin','cedar','verse']);
  assert.deepEqual([P.get('calm').speed,P.get('motivational').speed,P.get('intense').speed,P.get('gymBro').speed], [.9,1.02,1.07,1.02]);
});

test('every personality is complete, distinct and uses a supported voice', () => {
  const deliveries = new Set(), prompts = new Set();
  for (const id of expected) {
    const p = P.get(id);
    assert.ok(RWGuided.voices.includes(p.autoVoice), id);
    assert.ok(p.delivery.length >= 2 && p.prompts.length >= 6, id);
    assert.ok(p.speed >= .85 && p.speed <= 1.1 && p.deviceRate >= .8 && p.deviceRate <= 1.15, id);
    assert.ok(Number.isInteger(p.version) && p.version >= 1, id);
    assert.match(p.exercise, /\{name\}/); assert.match(p.exercise, /\{cue\}/);
    deliveries.add(p.delivery.join(' ')); prompts.add(p.prompts.join(' '));
  }
  assert.equal(deliveries.size, expected.length); assert.equal(prompts.size, expected.length);
});

test('expanded personalities stay respectful and safe', () => {
  const banned = /\b(fuck|shit|damn|bitch|pussy|weak|worthless|stupid|pathetic|maggot|loser)\b/i;
  for (const id of expected) for (const line of [...P.get(id).prompts, P.get(id).exercise]) assert.doesNotMatch(line, banned, `${id}: ${line}`);
  assert.match(coachingRule, /pain/); assert.match(coachingRule, /never push anyone to lift through pain/i);
});

test('speech, preview and local prompts all read the same registry', () => {
  for (const id of expected) {
    const cue = previewCue(id,'auto','gpt-4o-mini-tts');
    assert.equal(cue.voice, P.get(id).autoVoice);
    assert.equal(cue.speed, P.get(id).speed);
    assert.equal(cue.profileVersion, P.get(id).version);
    assert.ok(cue.instructions.includes(P.get(id).delivery[0]) && cue.instructions.includes(coachingRule));
    assert.equal(styleFor(id), P.get(id));
    assert.equal(RWGuided.styleLabels[id], P.labels[id]);
    assert.ok(P.get(id).prompts.includes(RWGuided.encouragement(id,0)));
    assert.match(RWGuided.exerciseEncouragement(id,0,{name:'Leg press',kind:'strength'}), /Leg press.*rep controlled/);
  }
});

test('voice and personality are chosen independently; auto pairing is optional', () => {
  assert.equal(voiceFor('drill','shimmer'), 'shimmer');
  assert.equal(voiceFor('supportive','cedar'), 'cedar');
  assert.equal(RWGuided.preferredVoice({voiceStyle:'beginner', voiceEngine:'ash'}), 'ash');
  assert.equal(RWGuided.preferredVoice({voiceStyle:'beginner'}), 'ballad');
});

test('unknown or saved legacy values fall back without losing a valid selection', () => {
  assert.equal(P.get('nonexistent').id, 'motivational');
  assert.equal(P.get(undefined).id, 'motivational');
  assert.equal(previewCue('nonexistent','auto'), null);
  assert.equal(RWGuided.preferredVoice({voiceStyle:'old-style', voiceEngine:'verse'}), 'verse');
  assert.equal(P.has('__proto__'), false);
});
