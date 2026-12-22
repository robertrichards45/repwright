"""PAID, on demand only: measures real usage for one customer and tests speech-to-text replacements (owner cap $5).
Runs in the real-AI workflow against the live server. Prices are OpenAI list prices checked 2026-12-22. Every step
reserves its worst case first, so the total can't pass the cap. Synthetic workouts only."""
import asyncio, base64, json, os, re, sys, urllib.request, difflib
sys.path.insert(0, os.path.dirname(__file__))
import real_ai_coach_conversation as live
from playwright.async_api import async_playwright
BASE, CAP = live.BASE, min(5.0, float(os.environ.get("REPWRIGHT_LIVE_BUDGET_USD", "5")))
LEDGER, REPORT = os.environ["PROBE_LEDGER"], os.environ["REPWRIGHT_LIVE_REPORT"]
# USD per 1M tokens: text in, text cached, audio in, audio cached, text out, audio out.
RT = {"gpt-realtime-1.5": (4, .4, 32, .4, 16, 64), "gpt-realtime-2.1-mini": (.6, .06, 10, .3, 2.4, 20)}
PER_MIN = {"gpt-4o-mini-transcribe": .003, "gpt-transcribe": .0045, "gpt-live-transcribe": .017, "gpt-realtime-whisper": .017}
spent = json.load(open(LEDGER)).get("spent_usd", 0) if os.path.exists(LEDGER) else 0.0
report = {"cap": CAP, "spent_before": spent, "file": [], "live": [], "coach": []}

def save():
    for path, data in ((LEDGER, {"spent_usd": spent}), (REPORT, {**report, "spent_total": round(spent, 5)})):
        os.makedirs(os.path.dirname(path), exist_ok=True); json.dump(data, open(path, "w"), indent=1)
def reserve(usd):
    if spent + usd > CAP: save(); sys.exit(f"Stopped before the ${CAP:.2f} cap (spent ${spent:.3f}).")
def charge(usd):
    global spent; spent += usd; save(); return round(usd, 6)
def rt_cost(model, u):
    ti, tc, ai, ac, to, ao = RT[model]; i = u.get("input_token_details") or {}; c = i.get("cached_tokens_details") or {}; o = u.get("output_token_details") or {}
    at, aa = c.get("text_tokens", 0), c.get("audio_tokens", 0)
    return ((i.get("text_tokens", 0) - at) * ti + at * tc + (i.get("audio_tokens", 0) - aa) * ai + aa * ac + o.get("text_tokens", 0) * to + o.get("audio_tokens", 0) * ao) / 1e6
def norm(s): return re.sub(r"[^a-z0-9 ]", "", s.lower()).split()
def match(a, b): return round(difflib.SequenceMatcher(None, norm(a), norm(b)).ratio(), 2)
def call(body, timeout=90):
    req = urllib.request.Request(BASE + "/api/model-check", json.dumps(body).encode(), {"content-type": "application/json", "x-rw-pass": live.oidc_token(), "x-rw-provider": "openai"})
    try: return json.load(urllib.request.urlopen(req, timeout=timeout))
    except urllib.error.HTTPError as e: return {"http": e.code, **json.loads(e.read() or b"{}")}

LIVE_JS = """async ({wavs}) => {
  const pc=new RTCPeerConnection(), ac=new AudioContext({sampleRate:48000}); await ac.resume(); const out=ac.createMediaStreamDestination();
  const hum=ac.createConstantSource(); hum.offset.value=0; hum.connect(out); hum.start();
  pc.addTrack(out.stream.getTracks()[0], out.stream); const dc=pc.createDataChannel('oai-events'); const ev=[]; let bump=()=>{};
  dc.onmessage=e=>{const d=JSON.parse(e.data); ev.push(d); bump();};
  const until=(f,ms)=>new Promise(r=>{const t=setTimeout(()=>r(false),ms); bump=()=>{if(f()){clearTimeout(t);r(true)}}; bump();});
  await pc.setLocalDescription(await pc.createOffer());
  const a=await window.probeOffer(pc.localDescription.sdp); if(!a.sdp){pc.close();return {connected:false,error:a.error||'',http:a.http||0,events:[]};}
  await pc.setRemoteDescription({type:'answer',sdp:a.sdp}); const up=await until(()=>ev.some(e=>e.type==='session.created'),20000);
  const t0=Date.now(); let turns=0;
  for(const w of wavs){ if(!up)break; const n=ev.filter(e=>e.type==='response.done').length;
    const src=ac.createBufferSource(); src.buffer=await ac.decodeAudioData(Uint8Array.from(atob(w),c=>c.charCodeAt(0)).buffer); src.connect(out); src.start();
    if(!await until(()=>ev.filter(e=>e.type==='response.done').length>n,45000))break; turns++;
    const r=ev.filter(e=>e.type==='response.done').at(-1);
    for(const item of r.response.output||[]) if(item.type==='function_call') dc.send(JSON.stringify({type:'conversation.item.create',item:{type:'function_call_output',call_id:item.call_id,output:'{"ok":true,"note":"test only"}'}}));
    await new Promise(r=>setTimeout(r,2500)); }
  await until(()=>false,3000); const seconds=(Date.now()-t0)/1000; pc.close(); await ac.close();
  return {connected:up,turns,seconds,events:ev.filter(e=>/transcription\\.(completed|failed)|^error$|^response\\.done$|^session\\.created$/.test(e.type)).map(e=>
    e.type==='response.done'?{type:e.type,usage:e.response.usage,status:e.response.status,tools:(e.response.output||[]).filter(i=>i.type==='function_call').map(i=>i.name)}:
    e.type==='session.created'?{type:e.type,transcription:e.session?.audio?.input?.transcription}:{type:e.type,transcript:e.transcript,usage:e.usage,error:e.error&&{code:e.error.code,message:e.error.message}})};
}"""

async def main():
    lines = []
    for i in range(4):
        reserve(.03); r = call({"kind": "probe-speech", "index": i})
        if "audio" not in r: save(); sys.exit(f"Speech line {i} failed: {r.get('error')}")
        charge(rt_cost("gpt-realtime-2.1-mini", r["usage"]) if r.get("usage") else .01); lines.append(r); await asyncio.sleep(3)
    for model in ("gpt-4o-mini-transcribe", "gpt-transcribe"):
        for r in lines:
            reserve(.01); x = call({"kind": "probe-file", "model": model, "audio": r["audio"]})
            secs = max(0, len(r["audio"]) * .75 - 44) / 48000
            report["file"].append({k: x.get(k) for k in ("ok", "status", "ms", "text", "usage", "code")} | {"model": model, "said": r["text"], "match": match(r["text"], x.get("text", "")), "usd": charge(secs / 60 * PER_MIN[model])}); await asyncio.sleep(3)
    async with async_playwright() as p:
        browser = await p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"]); page = await browser.new_page()
        await page.goto(BASE + "/#today"); await page.wait_for_function("()=>typeof coachSystem==='function'||!!window.RWDB"); await page.wait_for_timeout(1500)
        await page.evaluate(live.SEED, ["", True]); await page.reload(); await page.wait_for_timeout(2500)
        system = await page.evaluate("typeof coachSystem==='function'?coachSystem('What should I do for my next set?'):''")
        report["coach_context_chars"] = len(system)
        if len(system) < 500: save(); sys.exit("Coach context missing.")
        for q in ("What should I lift for my next set of bench?", "I only have 25 minutes. Shorten today's workout.", "Swap the curls for something on the cable.", "How did my bench change over the last two weeks?"):
            reserve(.03); x = call({"kind": "probe-coach", "system": system, "question": q}); u = x.get("usage") or {}
            c = (u.get("input_tokens_details") or {}).get("cached_tokens", 0); i, o = u.get("input_tokens", 0), u.get("output_tokens", 0)
            report["coach"].append({"question": q, "reply": (x.get("text") or x.get("error") or "")[:160], "model": u.get("model"), "in": i, "cached": c, "out": o, "usd": charge(((i - c) * .125 + c * .01 + o * .5) / 1e6)}); await asyncio.sleep(3)
        current = {}
        async def offer(sdp): return await asyncio.to_thread(call, {"kind": "probe-live", "sdp": sdp, "context": system, **current})
        await page.expose_function("probeOffer", offer)
        for liv, tr in (("gpt-realtime-1.5", "gpt-4o-mini-transcribe"), ("gpt-realtime-1.5", "gpt-transcribe"), ("gpt-realtime-1.5", "gpt-live-transcribe"), ("gpt-realtime-1.5", "gpt-realtime-whisper"), ("gpt-realtime-2.1-mini", "gpt-transcribe")):
            reserve(.8); current = {"live": liv, "model": tr}
            x = await page.evaluate(LIVE_JS, {"wavs": [r["audio"] for r in lines[:3]]})
            done = [e for e in x["events"] if e["type"] == "response.done"]; heard = [e.get("transcript") or "" for e in x["events"] if e["type"].endswith("completed")]
            usd = sum(rt_cost(liv, e.get("usage") or {}) for e in done) + x.get("seconds", 0) / 60 * PER_MIN[tr]
            report["live"].append({"live": liv, "transcribe": tr, "connected": x["connected"], "error": x.get("error"), "turns": x.get("turns"), "seconds": x.get("seconds"), "heard": heard,
                "match": [match(a["text"], b) for a, b in zip(lines, heard)], "usage": [e.get("usage") for e in done], "tools": [e.get("tools") for e in done],
                "problems": [e for e in x["events"] if e["type"] == "error" or e["type"].endswith("failed")], "session": next((e.get("transcription") for e in x["events"] if e["type"] == "session.created"), None), "usd": charge(usd)}); await asyncio.sleep(4)
        await browser.close()
    save()
if __name__ == "__main__": asyncio.run(main())
