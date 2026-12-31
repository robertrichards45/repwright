// Regression tests for Dec 30 diagnostics — PR B:
// 1. Live Coach defers response.create while an active response has not finished (prevents conversation_already_has_active_response)
// 2. Live Coach recovers gracefully if conversation_already_has_active_response arrives instead of killing the call
// 3. ai-provider.js retries transient 502/503/network and short 429 errors once without retrying long 429 Retry-After or TimeoutError
// 4. ask() + diagWatchCoach wrap shortcut fallback inside diagWatchCoach and distinguish visible coachFailure from silent coach.unprocessed
const assert = require("node:assert/strict");
const test = require("node:test");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { runInNewContext } = require("node:vm");
const { selectProvider, requestCompletion, ProviderError } = require("../ai-provider");

const offer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const answer = "v=0\r\nm=audio 10000 UDP/TLS/RTP/SAVPF 111\r\n";

function liveHarness({ onUnifiedTool } = {}) {
  const nodes = new Map(), timers = new Map(), peers = [], endings = [];
  let nextTimer = 0;
  const dialog = {
    isConnected: true,
    querySelector(sel) {
      if (!nodes.has(sel)) nodes.set(sel, { value: "marin", pause() {}, async play() {}, setAttribute() {} });
      return nodes.get(sel);
    },
  };
  class Peer {
    constructor() {
      this.channel = {
        readyState: "open",
        sent: [],
        send(data) { this.sent.push(JSON.parse(data)); },
        close() { this.closed = true; this.readyState = "closed"; },
      };
      peers.push(this);
    }
    createDataChannel() { return this.channel; }
    addTrack() {}
    async createOffer() { return { sdp: offer }; }
    async setLocalDescription(l) { this.localDescription = l; }
    async setRemoteDescription() { this.channel.onopen(); }
    close() { this.closed = true; }
  }
  const window = Object.assign(new EventTarget(), {
    RTCPeerConnection: Peer,
    RWCoachVoiceGuard: require("../public/coach-voice-guard.js"),
  });
  runInNewContext(readFileSync(require.resolve("../public/live-coach.js"), "utf8"), {
    window,
    document: { body: {}, hidden: false, addEventListener() {} },
    RTCPeerConnection: Peer,
    AbortController,
    setTimeout: (cb, ms) => { const id = ++nextTimer; timers.set(id, { cb, ms }); return id; },
    clearTimeout: id => { timers.delete(id); },
    MutationObserver: class { observe() {} },
    navigator: {
      onLine: true,
      mediaDevices: {
        getUserMedia: async () => {
          const track = new EventTarget();
          Object.assign(track, { enabled: true, readyState: "live", stop() { this.readyState = "ended"; } });
          return { getAudioTracks: () => [track], getTracks: () => [track] };
        },
      },
    },
    fetch: async () => new Response(answer),
  });
  window.RWLiveCoach.open({
    sheet: () => dialog,
    passcode: "p",
    voice: "marin",
    context: () => "ctx",
    onEnd: ev => endings.push(ev),
    onUnifiedTool,
  });
  return {
    peers,
    endings,
    start: () => nodes.get("#liveCoachStart").onclick(),
    status: () => nodes.get("#liveCoachStatus").textContent,
  };
}

test("Live Coach defers response.create until response.done when a tool finishes during an active provider response", async () => {
  const h = liveHarness({
    onUnifiedTool: async () => ({ saved: true, text: "90 second rest timer started." }),
  });
  await h.start();
  const peer = h.peers[0];
  const emit = (type, fields = {}) => peer.channel.onmessage({ data: JSON.stringify({ type, ...fields }) });

  // OpenAI Realtime emits response.created -> function_call_arguments.done -> response.done
  emit("response.created", { response: { id: "resp-tool-1" } });
  emit("response.function_call_arguments.done", {
    call_id: "call-1",
    name: "beyondrep_timer",
    response_id: "resp-tool-1",
    arguments: JSON.stringify({ action: "start_rest", seconds: 90 }),
  });
  await new Promise(setImmediate);

  // Tool output is sent, but response.create MUST wait until resp-tool-1 sends response.done
  assert.deepEqual(
    peer.channel.sent.map(m => m.type),
    ["conversation.item.create"],
    "must not send response.create while resp-tool-1 is still active"
  );

  // Once response.done arrives for resp-tool-1, the single deferred response.create is sent
  emit("response.done", { response: { id: "resp-tool-1", status: "completed", output: [{ type: "function_call" }] } });
  assert.deepEqual(
    peer.channel.sent.map(m => m.type),
    ["conversation.item.create", "response.create"],
    "deferred response.create must be sent right after response.done"
  );
  assert.equal(h.endings.length, 0);
  assert.equal(peer.closed, undefined);
});

test("Live Coach stays connected and recovers when conversation_already_has_active_response arrives", async () => {
  const h = liveHarness();
  await h.start();
  const peer = h.peers[0];
  const emit = (type, fields = {}) => peer.channel.onmessage({ data: JSON.stringify({ type, ...fields }) });

  emit("response.created", { response: { id: "resp-active" } });
  emit("error", { error: { code: "conversation_already_has_active_response", message: "Conversation already has an active response" } });

  // Call must NOT terminate or record a provider-error cutoff
  assert.equal(h.endings.length, 0, "conversation_already_has_active_response must not end the live call");
  assert.equal(peer.closed, undefined, "WebRTC peer must stay open");
  assert.equal(peer.channel.sent.filter(m => m.type === "response.create").length, 0);

  // When the active response finishes, Live Coach sends one deferred follow-up response.create
  emit("response.done", { response: { id: "resp-active", status: "completed", output: [{ type: "function_call" }] } });
  assert.equal(peer.channel.sent.filter(m => m.type === "response.create").length, 1);
  assert.equal(h.endings.length, 0);
});

test("requestCompletion retries transient 502, 503, ECONNRESET, and short 429 once, while skipping retry on TimeoutError and long Retry-After", async () => {
  const provider = selectProvider({ OPENAI_API_KEY: "fixture" });
  const okPayload = { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "Recovered cleanly." }] }] };

  // Transient 502 -> 200 succeeds on retry
  let calls502 = 0;
  const r502 = await requestCompletion(provider, { system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 100, retryDelayMs: 0 }, async () => {
    calls502++;
    if (calls502 === 1) return new Response(JSON.stringify({ error: { code: "bad_gateway" } }), { status: 502 });
    return Response.json(okPayload);
  });
  assert.equal(r502, "Recovered cleanly.");
  assert.equal(calls502, 2);

  // Transient ECONNRESET -> 200 succeeds on retry
  let callsNet = 0;
  const rNet = await requestCompletion(provider, { system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 100, retryDelayMs: 0 }, async () => {
    callsNet++;
    if (callsNet === 1) throw new Error("ECONNRESET");
    return Response.json(okPayload);
  });
  assert.equal(rNet, "Recovered cleanly.");
  assert.equal(callsNet, 2);

  // Transient 429 with explicit short Retry-After -> 200 succeeds on retry
  let calls429Short = 0;
  const r429 = await requestCompletion(provider, { system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 100, retryDelayMs: 0 }, async () => {
    calls429Short++;
    if (calls429Short === 1) return new Response(null, { status: 429, headers: { "Retry-After": "1" } });
    return Response.json(okPayload);
  });
  assert.equal(r429, "Recovered cleanly.");
  assert.equal(calls429Short, 2);

  // Bare 429 (no Retry-After) does NOT retry blindly
  let calls429Bare = 0;
  await assert.rejects(
    requestCompletion(provider, { system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 100, retryDelayMs: 0 }, async () => {
      calls429Bare++;
      return new Response(null, { status: 429 });
    }),
    err => err instanceof ProviderError && err.status === 429
  );
  assert.equal(calls429Bare, 1, "must not retry a bare 429 without Retry-After");

  // Long Retry-After (60s) on 429 does NOT retry
  let calls429Long = 0;
  await assert.rejects(
    requestCompletion(provider, { system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 100, retryDelayMs: 0 }, async () => {
      calls429Long++;
      return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
    }),
    err => err instanceof ProviderError && err.status === 429
  );
  assert.equal(calls429Long, 1, "must not retry a 429 with Retry-After > 3s");

  // TimeoutError does NOT retry
  let callsTimeout = 0;
  await assert.rejects(
    requestCompletion(provider, { system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 100, retryDelayMs: 0 }, async () => {
      callsTimeout++;
      const e = new Error("timed out"); e.name = "TimeoutError"; throw e;
    }),
    err => err instanceof ProviderError && err.status === 504
  );
  assert.equal(callsTimeout, 1, "must not retry after full request timeout");
});

test("app.js ask() runs shortcut recovery inside diagWatchCoach and classifies visible coachFailure accurately", () => {
  const src = readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  const askStart = src.indexOf("async function ask(q,options={})");
  const askEnd = src.indexOf("async function handleCoachLibraryRequest");
  assert.ok(askStart > 0 && askEnd > askStart);
  const askBody = src.slice(askStart, askEnd);
  assert.match(askBody, /diagWatchCoach\(q,\s*async\s*\(\)\s*=>\s*\{\s*try\s*\{/, "ask() must wrap its shortcut catch/fallback inside diagWatchCoach");

  const watchStart = src.indexOf("async function diagWatchCoach(q, run)");
  const watchEnd = src.indexOf("function noteIncident(");
  assert.ok(watchStart > 0 && watchEnd > watchStart);
  const watchBody = src.slice(watchStart, watchEnd);
  assert.match(watchBody, /coachFailure/, "diagWatchCoach must detect visible coachFailure banners");
  assert.match(watchBody, /coach\.change_failed/, "visible handled Coach error must record coach.change_failed, not silent coach.unprocessed");
});
