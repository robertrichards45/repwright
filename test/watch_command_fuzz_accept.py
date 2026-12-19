"""Watch command integrity under random interleavings (NEXT DEVELOPMENT PHASE follow-up, item 1). A fake iPhone app
(newer build: fingerprinted set keys) replays watch taps that are delayed, duplicated, queued while the phone was
away, or captured before the phone swapped an exercise, changed a weight or logged the set itself. After every tap:
a set becomes logged only if the tap's key is exactly what the watch was showing at that moment; it is logged with
the weight and exercise the watch showed; no set is logged twice; nothing else in the workout changes. Also checks
an older iPhone build (two-part keys) still logs a current tap. Seeded, so a failure replays. Simulated only."""
import asyncio, json, os, random, socket, subprocess, time, urllib.request
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SEED = int(os.environ.get("FUZZ_SEED", "934")); ROUNDS = int(os.environ.get("FUZZ_ROUNDS", "120"))
class Fail(Exception): pass
def check(c, label):
    if not c: raise Fail(label)
    print("  ok", label)
def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p

WORKOUT = """async(now)=>{const ex=(uid,exId,name,w)=>({uid,exId,name,kind:'strength',target:{sets:4,reps:'8',rest:90},
  sets:[1,2,3,4].map(i=>({id:uid+'s'+i,t:'n',w:String(w),u:'lb',r:'',done:false}))});
  await RWDB.put('kv','active',{id:'fz',name:'Fuzz day',start:now-60000,restEnd:0,swaps:[],exercises:[
    ex('a','barbell-bench-press','Barbell bench press',185),ex('b','seated-cable-row','Seated cable row',120),ex('c','barbell-back-squat','Barbell back squat',225)]});}"""

# Phone-side edits, applied to the saved workout and reloaded into the app (as another screen or a restart would).
EDITS = {
 "swap": """async(i)=>{const a=await RWDB.get('kv','active');const e=a.exercises[i%a.exercises.length];
   const alt={"barbell-bench-press":["dumbbell-bench-press","Dumbbell bench press"],"dumbbell-bench-press":["barbell-bench-press","Barbell bench press"],
     "seated-cable-row":["dumbbell-row","Dumbbell row"],"dumbbell-row":["seated-cable-row","Seated cable row"],
     "barbell-back-squat":["leg-press","Leg press"],"leg-press":["barbell-back-squat","Barbell back squat"]}[e.exId];
   (a.swaps||=[]).push({from:e.exId,to:alt[0]});e.exId=alt[0];e.name=alt[1];await RWDB.put('kv','active',a);}""",
 "weight": """async(i)=>{const a=await RWDB.get('kv','active');const e=a.exercises[i%a.exercises.length];
   e.sets.filter(z=>!z.done).forEach(z=>{z.w=String(Number(z.w)+5)});await RWDB.put('kv','active',a);}""",
 "phoneLog": """async(i)=>{const a=await RWDB.get('kv','active');for(const e of a.exercises){const z=e.sets.find(z=>!z.done);
   if(z){z.done=true;z.r='8';z.at=Date.now();break;}}await RWDB.put('kv','active',a);}""",
}

async def main():
    rnd = random.Random(SEED)
    port = free_port(); base = f"http://127.0.0.1:{port}"
    env = {**os.environ, "PORT":str(port)}
    for k in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "APP_PASSCODE", "RW_OWNER_KEY", "RW_DIAGNOSTICS_DIR"): env.pop(k, None)
    server = subprocess.Popen(["node", "server.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: urllib.request.urlopen(base + "/api/health", timeout=1); break
            except Exception: time.sleep(0.2)
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
            for v2 in (True, False):
                ctx = await b.new_context(viewport={"width":390, "height":844}, service_workers="block")
                await ctx.add_init_script(f"""window.RW_NATIVE={{platform:'ios',watch:true,watchKeyV2:{str(v2).lower()}}};window.sentNative=[];
                  window.ReactNativeWebView={{postMessage:raw=>sentNative.push(JSON.parse(raw))}};""")
                pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
                await pg.goto(base + "/#train"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
                await pg.evaluate("""async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.units='lb';await RWDB.put('kv','state',s);}""")
                await pg.evaluate(WORKOUT, int(time.time() * 1000))
                async def reload():
                    await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE"); await pg.wait_for_timeout(250)
                await reload()
                shown = lambda: pg.evaluate("()=>{const m=sentNative.filter(m=>m.type==='watchSummary').at(-1);return m&&m.live}")
                snap = lambda: pg.evaluate("async()=>(await RWDB.get('kv','active')).exercises.map(e=>({uid:e.uid,exId:e.exId,sets:e.sets.map(z=>({id:z.id,done:z.done,w:z.w,r:z.r}))}))")
                seen = []   # every live view the watch was ever sent: (key, exercise, target)
                if not v2:
                    live = await shown()
                    check(live["key"].count(":") == 1, "an older iPhone build gets the two-part key")
                    await pg.evaluate(f"()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{{detail:{{action:'logSet',key:'{live['key']}'}}}}))")
                    await pg.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].sets[0].done===true", timeout=8000)
                    check(True, "and a current tap from it still logs")
                    check(not errors, f"no page errors: {errors}"); await ctx.close(); continue
                logged_by_watch = 0; rejected = 0; dupes = 0
                for rnd_i in range(ROUNDS):
                    live = await shown()
                    if live and live.get("key"): seen.append(live)
                    op = rnd.random()
                    if op < 0.25 and live:
                        await pg.evaluate(EDITS[rnd.choice(list(EDITS))], rnd.randrange(3)); await reload(); continue
                    if not seen: continue
                    # Pick a tap: usually the current view, sometimes an old one (delayed/queued), sometimes repeated.
                    distinct = [v for i, v in enumerate(seen) if i == 0 or v != seen[i - 1]]
                    r = rnd.random()
                    # A real delayed or queued tap is usually for the view just before the latest change.
                    tap = (live if (live and live.get("key") and r < 0.45) else
                           distinct[-2] if (len(distinct) > 1 and r < 0.8) else rnd.choice(seen))
                    before = await snap(); current = await shown()
                    queued = rnd.random() < 0.4
                    await pg.evaluate(f"()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{{detail:{{action:'logSet',key:'{tap['key']}',queued:{str(queued).lower()},at:Date.now()-60000}}}}))")
                    if rnd.random() < 0.3:   # the same tap delivered twice
                        await pg.evaluate(f"()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{{detail:{{action:'logSet',key:'{tap['key']}'}}}}))")
                    await pg.wait_for_timeout(350)
                    after = await snap()
                    changed = [(e1["uid"], z0["id"], z1) for e0, e1 in zip(before, after) for z0, z1 in zip(e0["sets"], e1["sets"]) if z0 != z1]
                    # Judge by what the watch displayed, not by the key under test: the tap is for the set now shown
                    # only if the same set shows the same exercise and target.
                    same_set = current and current.get("key") and current["key"].split(":")[:2] == tap["key"].split(":")[:2]
                    should = same_set and current["exercise"] == tap["exercise"] and current["target"] == tap["target"]
                    if not should:
                        if not changed: rejected += 1
                        if changed: raise Fail(f"round {rnd_i}: a stale tap changed the workout: {changed} (tap {tap['key']}, shown {current and current.get('key')})")
                        continue
                    uid, sid = tap["key"].split(":")[:2]
                    if len(changed) != 1 or changed[0][0] != uid or changed[0][1] != sid or not changed[0][2]["done"]:
                        raise Fail(f"round {rnd_i}: the current tap should log exactly set {uid}:{sid}; changes: {changed}")
                    z = changed[0][2]
                    exb = next(e for e in before if e["uid"] == uid); zb = next(x for x in exb["sets"] if x["id"] == sid)
                    if z["w"] != zb["w"] or str(z["r"]) != "8": raise Fail(f"round {rnd_i}: logged {z} but the watch showed {tap['target']}")
                    logged_by_watch += 1
                    if [e["exId"] for e in before] != [e["exId"] for e in after]: raise Fail("a tap changed an exercise")
                final = await snap()
                print(f"  {ROUNDS} rounds: {logged_by_watch} sets logged from the watch, {rejected} stale taps refused (seed {SEED})")
                check(logged_by_watch >= 5 and rejected >= 5, "the run covered both logging and refusals")
                check(all(z["done"] is False or z["r"] in ("8", 8) for e in final for z in e["sets"]), "every logged set has the reps the watch showed")
                check(not errors, f"no page errors: {errors}")
                await ctx.close()
            await b.close()
    finally:
        server.terminate()
    print("watch command fuzz: pass")

asyncio.run(main())
