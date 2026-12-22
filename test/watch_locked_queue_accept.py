"""Watch with the iPhone locked (owner request 2026-12-21: the watch must keep working). A fake iPhone app (newer
build) shows the watch the current set plus the upcoming sets. The watch logs several sets on its own while the phone
is locked; the taps then arrive together, queued, when BeyondRep opens. Checks:
- the watch is sent every upcoming set with its exact key, shown weight and unit, reps and rest, up to the first set
  it can't log, and none of the sets already done;
- all queued taps are applied in order (none rejected as "busy"), each with the values the watch showed, the weight
  change the watch made, and the time it was tapped on the wrist (not the time the phone opened);
- every tap gets its own receipt in the payload, a stale tap is still refused with its own receipt, and nothing is
  logged twice when the same taps arrive again. Simulated only: no physical watch."""
import asyncio, os, socket, subprocess, time, urllib.request
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
class Fail(Exception): pass
def check(c, label):
    if not c: raise Fail(label)
    print("  ok", label)
def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p

WORKOUT = """async(now)=>{await RWDB.put('kv','active',{id:'lk',name:'Locked day',start:now-30*60000,restEnd:0,swaps:[],exercises:[
  {uid:'a',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:3,reps:'8',rest:90},
   sets:[{id:'aw',t:'w',w:'95',u:'lb',r:'',done:false},...[1,2,3].map(i=>({id:'a'+i,t:'n',w:'185',u:'lb',r:'',done:false}))]},
  {uid:'b',exId:'seated-cable-row',name:'Seated cable row',kind:'strength',target:{sets:2,reps:'10',rest:60},
   sets:[1,2].map(i=>({id:'b'+i,t:'n',w:'120',u:'lb',r:'',done:false}))},
  {uid:'c',exId:'treadmill',name:'Treadmill',kind:'cardio',target:{sets:1,reps:'10 min'},sets:[{id:'c1',t:'n',min:'',done:false}]},
  {uid:'d',exId:'barbell-curl',name:'Barbell curl',kind:'strength',target:{sets:2,reps:'12',rest:45},
   sets:[1,2].map(i=>({id:'d'+i,t:'n',w:'60',u:'lb',r:'',done:false}))}]});}"""

async def main():
    port = free_port(); base = f"http://127.0.0.1:{port}"
    env = {**os.environ, "PORT": str(port)}
    for k in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "APP_PASSCODE", "RW_OWNER_KEY", "RW_DIAGNOSTICS_DIR"): env.pop(k, None)
    server = subprocess.Popen(["node", "server.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: urllib.request.urlopen(base + "/api/health", timeout=1); break
            except Exception: time.sleep(0.2)
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
            ctx = await b.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
            await ctx.add_init_script("""window.RW_NATIVE={platform:'ios',watch:true,watchKeyV2:true,watchControlV1:true};window.sentNative=[];
              window.ReactNativeWebView={postMessage:raw=>sentNative.push(JSON.parse(raw))};""")
            pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
            await pg.goto(base + "/#train"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await pg.evaluate("""async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.units='lb';await RWDB.put('kv','state',s);}""")
            await pg.evaluate(WORKOUT, int(time.time() * 1000))
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE"); await pg.wait_for_timeout(400)
            live = await pg.evaluate("()=>sentNative.filter(m=>m.type==='watchSummary').at(-1)?.live")
            check(live and live["exercise"] == "Barbell bench press" and live["set"] == 1 and live["sets"] == 3, "the watch shows bench set 1 of 3 (warm-up not counted)")
            check(live.get("w") == 185 and live.get("u") == "lb" and live.get("r") == 8 and live.get("rest") == 90, "the current set has its weight, unit, reps and rest as numbers")
            up = live.get("upcoming") or []
            check([(u["ex"], u["set"]) for u in up] == [("Barbell bench press", 2), ("Barbell bench press", 3), ("Seated cable row", 1), ("Seated cable row", 2), ("Treadmill", 1)],
                  "upcoming lists every set in order and stops at the first one the watch can't log (cardio)")
            check(all(u["canLog"] and u["key"] and u["r"] for u in up[:4]) and up[4]["canLog"] is False and "key" not in up[4], "loggable sets carry a key; the cardio set does not")
            check(up[2]["w"] == 120 and up[2]["r"] == 10 and up[2]["rest"] == 60, "row sets carry their own weight, reps and rest")

            # The watch logs bench 1, 2 (weight +5 from set 2 on), 3 and row 1 while the phone is locked; the taps arrive
            # together, queued, when BeyondRep opens. Times are when they were tapped on the wrist.
            now = int(time.time() * 1000)
            taps = [(live["key"], 0, 0, now - 9 * 60000, "t1"), (up[0]["key"], 0, 5, now - 7 * 60000, "t2"),
                    (up[1]["key"], -1, 5, now - 5 * 60000, "t3"), (up[2]["key"], 0, 0, now - 3 * 60000, "t4")]
            fire = """(t)=>{for(const [key,rd,wd,at,id] of t)window.dispatchEvent(new CustomEvent('rw-watch-action',{detail:{action:'logSet',key,
              repDelta:rd||undefined,weightDelta:wd||undefined,at,queued:true,actionId:id}}));}"""
            await pg.evaluate(fire, taps)
            await pg.wait_for_function("()=>window.__rw.state.ACTIVE.exercises[1].sets[0].done", timeout=10000)
            await pg.wait_for_timeout(500)
            a = await pg.evaluate("()=>window.__rw.state.ACTIVE")
            bench = [z for z in a["exercises"][0]["sets"] if z["t"] != "w"]
            check([z["done"] for z in bench] == [True, True, True] and a["exercises"][1]["sets"][0]["done"] and not a["exercises"][1]["sets"][1]["done"],
                  "all four queued taps were applied in order (none refused as busy)")
            check([(str(z["w"]), str(z["r"])) for z in bench] == [("185", "8"), ("190", "8"), ("190", "7")], "each set has the values the watch showed, with its weight and rep changes")
            check([z["at"] for z in bench] + [a["exercises"][1]["sets"][0]["at"]] == [t[3] for t in taps], "each set is recorded at the time it was tapped on the wrist")
            check(not a["exercises"][0]["sets"][0]["done"], "the warm-up set was not touched")
            summary = await pg.evaluate("()=>sentNative.filter(m=>m.type==='watchSummary').at(-1)")
            acks = dict(tuple(x) for x in summary.get("acks", []))
            check(all(acks.get(t[4]) == "applied" for t in taps), "every queued tap has its own receipt (applied)")
            check(not (summary["live"].get("restEnd") or 0) > now + 60000, "no fresh rest was started from the time the phone opened")
            check(summary["live"]["exercise"] == "Seated cable row" and summary["live"]["set"] == 2, "the watch is now shown row set 2")

            # The same taps again (transfer and live copies both arrived): nothing is logged twice.
            await pg.evaluate(fire, taps); await pg.wait_for_timeout(700)
            a2 = await pg.evaluate("()=>window.__rw.state.ACTIVE")
            check(sum(z["done"] for e in a2["exercises"] for z in e["sets"]) == 4, "a repeated delivery logs nothing twice")

            # A stale tap (a set the phone already moved past) is refused with its own receipt, next to applied ones.
            await pg.evaluate(fire, [(up[0]["key"], 0, 0, now - 60000, "t5"), (summary["live"]["key"], 0, 0, now - 30000, "t6")])
            await pg.wait_for_function("()=>window.__rw.state.ACTIVE.exercises[1].sets[1].done", timeout=10000)
            await pg.wait_for_timeout(400)
            summary = await pg.evaluate("()=>sentNative.filter(m=>m.type==='watchSummary').at(-1)")
            acks = dict(tuple(x) for x in summary.get("acks", []))
            check(acks.get("t5") == "rejected" and acks.get("t6") == "applied", "a stale tap gets its own 'rejected' receipt; the next valid one still applies")
            check(summary["live"]["exercise"] == "Treadmill" and not summary["live"]["canLog"], "after the rows the watch shows the cardio set, to be logged on the iPhone")
            # Talk to Coach settings: without AI consent the watch gets nothing but "no consent".
            await pg.evaluate("()=>{window.RW_NATIVE.watchVoice=true;sentNative.length=0;window.dispatchEvent(new Event('rw-watch-reachability'));}")
            await pg.evaluate("()=>window.dispatchEvent(new CustomEvent('rw-watch-reachability',{detail:{reachable:true}}))")
            await pg.wait_for_timeout(300)
            cfg = await pg.evaluate("()=>sentNative.filter(m=>m.type==='watchVoiceConfig').at(-1)")
            check(cfg and cfg["config"] == {"consent": False}, "without AI consent the watch is sent no server, access code or voice")
            check(not errors, f"no page errors {errors}")
            await ctx.close(); await b.close()
        print("PASS watch with the iPhone locked: look-ahead sets, queued taps applied in order at tap time, one receipt each")
    finally:
        server.terminate()

asyncio.run(main())
