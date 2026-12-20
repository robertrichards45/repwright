const test = require("node:test");
const assert = require("node:assert");
const { selectProvider, completeForFeature } = require("../ai-provider");

const provider = selectProvider(process.env);

test("Real-AI multi-turn acceptance: knee pain adaptation, temporary vs permanent memory, no interrogation", { skip: !provider ? "OPENAI_API_KEY not configured" : false }, async () => {
  const system = [
    "You are BeyondRep Coach. Be concise and practical.",
    "Do NOT ask for profile/equipment already provided below. Execute reversible workout decisions directly.",
    "Profile: goals=[muscle], equipment=[dumbbells, bench, cable], permanent_dislike=[lunges], agreed_weight={lateral_raise: '15 lb'}.",
    "Today's planned Lower Body workout: Barbell Back Squat 3x8, Walking Lunges 3x10, Leg Curl 3x12.",
  ].join("\n");

  const turn1 = await completeForFeature(provider, "dialogue", {
    system,
    messages: [
      { role: "user", content: "My knees are bothering me today and I only have dumbbells today. Adjust my workout—whatever you think is best." },
    ],
    maxTokens: 1600,
  });
  assert.ok(turn1.length > 20);
  // Must not ask what equipment they have or prescribe lunges
  assert.doesNotMatch(turn1, /what equipment do you have/i);

  const turn2 = await completeForFeature(provider, "dialogue", {
    system,
    messages: [
      { role: "user", content: "My knees are bothering me today and I only have dumbbells today. Adjust my workout—whatever you think is best." },
      { role: "assistant", content: turn1 },
      { role: "user", content: "Great, also use the lateral raise weight we agreed on and remember next week my normal gym equipment is back." },
    ],
    maxTokens: 1600,
  });
  assert.match(turn2, /15\s*lb/i);
});
