const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const {startCoachCall} = require("../live-coach");

const offer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const answer = "v=0\r\nm=audio 10000 UDP/TLS/RTP/SAVPF 111\r\n";

test("Live Coach uses the existing server key and enables conversational audio and interruption", async () => {
  const reply = await startCoachCall({name:"openai", key:"fixture"},
    {sdp:offer, context:"Current workout: two sets left.", style:"gymBro", voice:"cedar"},
    async (url, req) => {
      assert.equal(url, "https://api.openai.com/v1/realtime/calls");
      assert.equal(req.headers.Authorization, "Bearer fixture");
      assert.equal(req.body.get("sdp"), offer);
      const session = JSON.parse(req.body.get("session"));
      assert.deepEqual(session.output_modalities, ["audio"]);
      assert.equal(session.audio.output.voice, "cedar");
      assert.equal(session.audio.input.turn_detection.interrupt_response, true);
      assert.equal(session.audio.input.turn_detection.create_response, true);
      assert.match(session.instructions, /two sets left/);
      assert.equal(session.tools, undefined);
      return new Response(answer);
    });
  assert.equal(reply, answer);
});

test("Live Coach rejects non-audio offers and reports unavailable OpenAI quota", async () => {
  const provider = {name:"openai", key:"fixture"};
  await assert.rejects(startCoachCall(provider, {sdp:"v=0\r\nm=video 9 ..."},
    () => assert.fail("Invalid offer should never reach OpenAI")), {status:400});
  await assert.rejects(startCoachCall(provider, {sdp:offer}, async () => new Response(null, {status:429})), {status:429});
});

test("Live Coach negotiates audio, can mute it, and closes capture in the background", async () => {
  const nodes = new Map();
  const listeners = new Map();
  const track = {enabled:true, stop() { this.stopped = true; }};
  const stream = {getAudioTracks:() => [track], getTracks:() => [track]};
  const signal = {};
  const dialog = {isConnected:true, querySelector(selector) {
    if (!nodes.has(selector)) nodes.set(selector, {
      value:"marin", pause() {}, async play() {}, setAttribute() {},
    });
    return nodes.get(selector);
  }};
  const channel = {send(data) { this.firstEvent = JSON.parse(data); }, close() { this.closed = true; }};
  class Peer {
    createDataChannel() { return channel; }
    addTrack(input, origin) { assert.equal(input, track); assert.equal(origin, stream); }
    async createOffer() { return {sdp:offer}; }
    async setLocalDescription(local) { this.localDescription = local; }
    async setRemoteDescription(remote) { assert.equal(remote.sdp, answer); channel.onopen(); }
    close() { signal.peerClosed = true; }
  }
  const document = {body:{}, hidden:false, addEventListener:(event, handler) => listeners.set(event, handler)};
  const window = {RTCPeerConnection:Peer, addEventListener() {}};
  runInNewContext(readFileSync(require.resolve("../public/live-coach.js"), "utf8"), {
    window, document, RTCPeerConnection:Peer, AbortController, setTimeout, clearTimeout,
    MutationObserver:class { observe() {} },
    navigator:{mediaDevices:{getUserMedia:async () => stream}},
    fetch:async (url, req) => {
      assert.equal(url, "/api/live-coach");
      assert.equal(req.headers["x-rw-pass"], "app-pass");
      assert.equal(JSON.parse(req.body).voice, "cedar");
      return new Response(answer);
    },
  });
  window.RWLiveCoach.open({sheet:() => dialog, passcode:"app-pass", voice:"cedar"});
  assert.equal(track.stopped, undefined);
  await nodes.get("#liveCoachStart").onclick();
  assert.equal(channel.firstEvent.type, "response.create");
  channel.onmessage({data:JSON.stringify({type:"input_audio_buffer.speech_started"})});
  assert.match(nodes.get("#liveCoachStatus").textContent, /Listening/);
  nodes.get("#liveCoachMute").onclick();
  assert.equal(track.enabled, false);
  nodes.get("#liveCoachMute").onclick();
  assert.equal(track.enabled, true);
  document.hidden = true;
  listeners.get("visibilitychange")();
  assert.equal(track.stopped, true);
  assert.equal(signal.peerClosed, true);
  assert.equal(channel.closed, true);
});
