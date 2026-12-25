const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/coach-personalities');
const RWGuided = require('../public/guided-coach');
const { previewCue, styleFor, voiceFor, coachingRule } = require('../coach-voice');
const {selectedProvider, parseVoiceMap, voiceIdFor, emotionalText, elevenLabsSpeech} = require('../voice-provider');

const expected = ['calm','motivational','intense','gymBro','comedy','drill','trainer','supportive','competitive','discipline','beginner','analytical'];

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

test('intensity scales energy within a personality and stays clamped', () => {
  assert.deepEqual(Object.keys(P.intensityLabels), ['low','normal','high']);
  for (const id of expected) {
    assert.equal(P.speedFor(id,'normal'), P.get(id).speed);
    assert.equal(P.speedFor(id,undefined), P.get(id).speed);
    assert.ok(P.speedFor(id,'low') < P.speedFor(id,'normal') && P.speedFor(id,'high') > P.speedFor(id,'normal'), id);
    assert.ok(P.speedFor(id,'high') <= 1.12 && P.speedFor(id,'low') >= .85, id);
    assert.ok(P.deviceRateFor(id,'high') <= 1.15 && P.deviceRateFor(id,'low') >= .8, id);
    assert.deepEqual(P.deliveryFor(id,'normal'), [...P.get(id).delivery]);
    assert.match(P.deliveryFor(id,'high').at(-1), /clear/);
  }
  assert.equal(P.intensityKey('extreme'), 'normal');
  assert.deepEqual(P.intensityLabelsFor('drill'), {
    low: 'Controlled Drill Instructor',
    normal: 'Hard Charging',
    high: 'Full Drill Instructor',
  });
  assert.deepEqual(Object.keys(P.PREVIEW_SCENARIOS), ['conversation', 'motivation', 'countdown', 'rest', 'postworkout']);
});

test('intensity reaches speech requests, previews and live calls with the safety rule intact', async () => {
  const high = previewCue('drill','auto','gpt-4o-mini-tts','high');
  const normal = previewCue('drill','auto','gpt-4o-mini-tts');
  assert.equal(high.intensity, 'high'); assert.equal(normal.intensity, 'normal');
  assert.ok(high.speed > normal.speed);
  assert.notEqual(high.instructions, normal.instructions);
  assert.ok(high.instructions.endsWith(coachingRule));
  const { guidedSpeech } = require('../coach-voice');
  let sent;
  await guidedSpeech({key:'fixture'},'supportive','auto','Nice set.',async (_,req) => { sent = JSON.parse(req.body); return {ok:true, arrayBuffer:async()=>Uint8Array.from(Buffer.from('ID3 fixture audio')).buffer}; },{model:'gpt-4o-mini-tts',intensity:'low'});
  assert.equal(sent.speed, P.speedFor('supportive','low'));
  assert.match(sent.instructions, /two-thirds/);
  assert.match(sent.instructions, /lift through pain/);
});

test('encouragement frequency spaces rest and cardio cues', () => {
  assert.deepEqual(Object.keys(P.frequencyLabels), ['minimal','normal','frequent']);
  const rests = f => [0,1,2,3,4,5].filter(n => P.encourageAtRest(f,n)).length;
  assert.equal(rests('normal'), 6); assert.equal(rests('frequent'), 6); assert.equal(rests('minimal'), 2);
  assert.ok(P.cadence('frequent').cardioMs < P.cadence('normal').cardioMs && P.cadence('normal').cardioMs < P.cadence('minimal').cardioMs);
  assert.equal(P.cadence('bogus').cardioMs, 120000);
});

test('adult language is off by default and only added after opt-in', () => {
  for (const id of expected) {
    assert.deepEqual(P.promptsFor(id), [...P.get(id).prompts]);
    assert.deepEqual(P.promptsFor(id,'true'), [...P.get(id).prompts]);
    assert.equal(P.deliveryFor(id,'normal').join(' ').includes('profanity'), false);
    assert.match(P.deliveryFor(id,'normal',true).at(-1), /none at all when discussing pain, injury/);
  }
  assert.ok(P.promptsFor('gymBro',true).length > P.get('gymBro').prompts.length);
  assert.deepEqual(P.promptsFor('supportive',true), [...P.get('supportive').prompts]);
  assert.deepEqual(P.promptsFor('beginner',true), [...P.get('beginner').prompts]);
  const slurs = /\b(fuck|bitch|pussy|retard|maggot|faggot)\b/i;
  for (const id of expected) for (const line of P.promptsFor(id,true)) assert.doesNotMatch(line, slurs);
});

test('exercise encouragement varies across a workout without immediate repeats', () => {
  for (const id of expected) {
    const lines = Array.from({length:12}, (_,i) => RWGuided.exerciseEncouragement(id,i,{name:'Leg press',kind:'strength'}));
    assert.ok(new Set(lines).size >= 10, id);
    for (let i = 1; i < lines.length; i++) assert.notEqual(lines[i], lines[i-1]);
    assert.ok(lines.every(l => l.includes('Leg press')));
  }
});

test('voice provider selection is optional, mapped, and falls back without a secret', () => {
  const openAI = {name:'openai', key:'openai-fixture', model:'gpt-fixture'};
  assert.equal(selectedProvider({RW_VOICE_PROVIDER:'auto'}, {openAIProvider:openAI}).name, 'openai');
  assert.equal(selectedProvider({RW_VOICE_PROVIDER:'elevenlabs'}, {openAIProvider:openAI}).voiceFallbackReason, 'elevenlabs_unconfigured');
  assert.equal(selectedProvider({RW_VOICE_PROVIDER:'elevenlabs',ELEVENLABS_API_KEY:'eleven-fixture'}, {openAIProvider:openAI}).voiceFallbackReason, 'elevenlabs_voice_ids_missing');
  const provider = selectedProvider({ELEVENLABS_API_KEY:'eleven-fixture',RW_ELEVENLABS_VOICE_IDS:JSON.stringify({motivational:'voice_motivational'}),RW_ELEVENLABS_DEFAULT_VOICE_ID:'voice_default'}, {openAIProvider:openAI});
  assert.equal(provider.name, 'elevenlabs');
  assert.equal(voiceIdFor(provider,'motivational','auto'), 'voice_motivational');
  assert.equal(voiceIdFor(provider,'calm','auto'), 'voice_default');
  assert.deepEqual(parseVoiceMap('calm=voice_calm,motivational=voice_motivational'), {calm:'voice_calm',motivational:'voice_motivational'});
  assert.equal(emotionalText('Set up.',{tags:['focused','bad[tag]']}), '[focused] Set up.');
});

test('ElevenLabs streaming adapter sends only provider-safe request fields and forwards chunks', async () => {
  const provider = selectedProvider({ELEVENLABS_API_KEY:'eleven-fixture',RW_ELEVENLABS_DEFAULT_VOICE_ID:'voice_default'}, {openAIProvider:{name:'openai',key:'fixture'}});
  let captured; const chunks = [];
  const audio = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(20, 1)]);
  const response = {ok:true, body:(async function*(){ yield audio.subarray(0, 8); yield audio.subarray(8); })()};
  const result = await elevenLabsSpeech(provider, {text:'Push now.',voiceId:'voice_default',intensity:'high',tags:['driven'],onChunk:chunk => chunks.push(chunk),request:async (url, options) => { captured = {url, options}; return response; }});
  assert.equal(result.provider, 'elevenlabs'); assert.equal(result.characters, 9);
  assert.equal(Buffer.concat(chunks).length, audio.length); assert.match(captured.url, /voice_default\/stream/);
  assert.equal(captured.options.headers['xi-api-key'], 'eleven-fixture');
  const body = JSON.parse(captured.options.body); assert.equal(body.model_id, provider.model); assert.match(body.text, /^\[driven\] Push now\./);
  assert.equal(Object.hasOwn(body, 'prompt'), false);
});

test('structured personality contexts change delivery and safety always wins', () => {
  for (const id of P.ids) {
    const pr = P.contextFor(id,'normal',{event:'pr',progress:2});
    const safety = P.contextFor(id,'high',{event:'pain',safety:true});
    assert.equal(pr.emotion, 'excited', id); assert.ok(pr.tags.includes('excited'), id);
    assert.equal(safety.emotion, 'calm', id); assert.equal(safety.intensity, 'low', id); assert.ok(safety.tags.includes('safety'), id);
    assert.match(safety.delivery.at(-1), /Safety mode/);
  }
});

test('ElevenLabs delivery tags follow personality and workout context', () => {
  assert.deepEqual(P.contextFor('comedy', 'normal', {event:'pr'}).elevenTags, ['laughs', 'mischievously']);
  assert.deepEqual(P.contextFor('drill', 'high', {event:'interval_work'}).elevenTags, ['shouts']);
  assert.deepEqual(P.contextFor('gymBro', 'normal', {event:'set_complete'}).elevenTags, ['laughs', 'excited']);
  assert.deepEqual(P.contextFor('motivational', 'normal', {event:'pain', safety:true}).elevenTags, ['calm']);
});
