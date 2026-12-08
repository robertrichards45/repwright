// RW-34.02: Live Coach lifecycle — provider-side closure, dropped connection (offline), service error,
// microphone refusal and a double tap all release the microphone, clear timers and allow a clean restart.
const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const offer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const answer = "v=0\r\nm=audio 10000 UDP/TLS/RTP/SAVPF 111\r\n";

function harness({micDenied = false} = {}) {
  const nodes = new Map(), timers = new Map(), durations = new Map(), peers = [], tracks = [];
  let nextTimer = 0, fetches = 0, lastBody = null;
  const dialog = {isConnected:true, querySelector(sel) {
    if (!nodes.has(sel)) nodes.set(sel, {value:"marin", pause() {}, async play() {}, setAttribute() {}});
    return nodes.get(sel);
  }};
  class Peer {
    constructor() { this.channel = {send() {}, close() { this.closed = true; }}; peers.push(this); }
    createDataChannel() { return this.channel; }
    addTrack() {}
    async createOffer() { return {sdp:offer}; }
    async setLocalDescription(l) { this.localDescription = l; }
    async setRemoteDescription() { this.channel.onopen(); }
    close() { this.closed = true; }
  }
  const window = {RTCPeerConnection:Peer, addEventListener() {}};
  runInNewContext(readFileSync(require.resolve("../public/live-coach.js"), "utf8"), {
    window, document:{body:{}, hidden:false, addEventListener() {}}, RTCPeerConnection:Peer, AbortController,
    setTimeout:(cb, ms) => { const id = ++nextTimer; durations.set(id, ms); timers.set(id, cb); return id; },
    clearTimeout:id => { durations.delete(id); timers.delete(id); },
    MutationObserver:class { observe() {} },
    navigator:{mediaDevices:{getUserMedia:async () => {
      if (micDenied) throw Object.assign(new Error("denied"), {name:"NotAllowedError"});
      const track = {enabled:true, stop() { this.stopped = true; }}; tracks.push(track);
      return {getAudioTracks:() => [track], getTracks:() => [track]};
    }}},
    fetch:async (url, req) => { fetches++; lastBody = JSON.parse(req.body); return new Response(answer); },
  });
  window.RWLiveCoach.open({sheet:() => dialog, passcode:"p", voice:"marin", context:() => "ctx"});
  return {nodes, timers, durations, peers, tracks, start:() => nodes.get("#liveCoachStart").onclick(),
    status:() => nodes.get("#liveCoachStatus").textContent, fetches:() => fetches, lastBody:() => lastBody};
}
const released = h => { const p = h.peers.at(-1), t = h.tracks.at(-1); return p.closed && p.channel.closed && t.stopped && h.timers.size === 0; };

test("provider-side closure releases everything with a plain message, and a new call works", async () => {
  const h = harness();
  await h.start();
  h.peers[0].channel.onclose();
  assert.ok(released(h)); assert.match(h.status(), /connection closed/);
  await h.start();
  assert.strictEqual(h.peers.length, 2); assert.strictEqual(h.tracks.at(-1).stopped, undefined);
  assert.match(h.status(), /Connected/);
});

test("a dropped connection (offline) and a service error both release the microphone", async () => {
  const h = harness();
  await h.start();
  h.peers[0].connectionState = "failed"; h.peers[0].onconnectionstatechange();
  assert.ok(released(h)); assert.match(h.status(), /dropped/);
  await h.start();
  h.peers[1].channel.onmessage({data:JSON.stringify({type:"error", error:{message:"internal"}})});
  assert.ok(released(h)); assert.match(h.status(), /ended the conversation/); assert.doesNotMatch(h.status(), /internal/);
  // Late events from an old call are ignored.
  h.peers[0].channel.onmessage({data:JSON.stringify({type:"output_audio_buffer.started"})});
  assert.match(h.status(), /ended the conversation/);
});

test("brief connection interruptions recover; persistent ones release the mic without another provider request", async () => {
  const h = harness();
  await h.start();
  const peer = h.peers[0];
  peer.connectionState = "disconnected";
  peer.onconnectionstatechange();
  peer.onconnectionstatechange();
  assert.match(h.status(), /trying to recover/i);
  assert.equal([...h.durations.values()].filter(ms=>ms===8000).length, 1);
  assert.equal(h.tracks[0].stopped, undefined);
  peer.connectionState = "connected";
  peer.onconnectionstatechange();
  assert.match(h.status(), /connection restored/i);
  assert.ok(![...h.durations.values()].includes(8000));
  assert.equal(h.fetches(), 1);
  peer.connectionState = "disconnected";
  peer.onconnectionstatechange();
  const id = [...h.durations.entries()].find(([,ms])=>ms===8000)[0];
  h.timers.get(id)();
  assert.ok(released(h));
  assert.match(h.status(), /tap start to reconnect/i);
  assert.equal(h.fetches(),1);
});

test("a refused microphone leaves no connection behind", async () => {
  const h = harness({micDenied:true});
  await h.start();
  assert.strictEqual(h.peers.length, 0); assert.strictEqual(h.fetches(), 0); assert.strictEqual(h.timers.size, 0);
  assert.match(h.status(), /microphone|Microphone|allow/i);
});

test("a double tap on Start opens one call", async () => {
  const h = harness();
  await Promise.all([h.start(), h.start()]);
  assert.strictEqual(h.fetches(), 1);
  assert.strictEqual(h.tracks.filter(t => !t.stopped).length, 1);
});

// RW-35.03: measured heart rate is labelled as Apple Health, typed or spoken values as entered.
test("heart-rate source is shown wherever heart rate is shared", () => {
  const src = readFileSync(require.resolve("../public/app.js"), "utf8");
  assert.match(src, /set\.hrSource = "health"/);
  assert.match(src, /\(Apple Health\)" : " \(entered\)"/);
  assert.match(src, /dataset\.in === "hr"\) \{[^}]*delete z\.hrSource/);
});

// RW-09.02: after a drop, the next call sends what the coach already said and skips the greeting.
test("a reconnect keeps the conversation and does not greet again", async () => {
  const h = harness();
  await h.start();
  h.peers[0].channel.onmessage({data:JSON.stringify({type:"response.output_audio_transcript.done", transcript:"Rest two minutes, then go again."})});
  h.peers[0].channel.onclose();
  assert.match(h.status(), /reconnect/);
  await h.start();
  assert.strictEqual(h.peers.length, 2);
  assert.deepStrictEqual(h.lastBody().recent, [{role:"assistant", content:"Rest two minutes, then go again."}]);
  assert.strictEqual(h.lastBody().greet, false);
});
