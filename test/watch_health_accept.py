"""Watch workout sessions (owner choice, Dec 19): start from the watch and live heart rate, simulated. A fake
iPhone app whose watch has HealthKit: the watch payload says today's workout can be started and whether the watch
should save to Apple Health; a start from the watch starts today's planned workout and the phone asks the watch to
run its workout session; heart rate from the watch is added to each logged set and to the workout at the finish;
the phone's Apple Health save waits for the watch and is dropped when the watch saved it, or sent when the watch
couldn't; a start from the watch that is 40 minutes old does nothing; builds without watch HealthKit get none of
this. Simulated only: the watch session itself runs on the real watch."""
import asyncio, os, socket, subprocess, time, urllib.request
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)
def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p
async def until(page, js, timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        if await page.evaluate(js): return True
        await page.wait_for_timeout(200)
    raise Fail("timed out waiting for " + js[:90])


PROGRAM = """async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.units='lb';s.settings.saveWorkoutsToHealth=true;
  const dow=new Date().getDay();
  await RWDB.put('programs','keep',{id:'keep',name:'Saved plan',weeksTotal:4,blocks:[{name:'Base',weeks:[1,2,3,4],days:[{dow,name:'Upper A',items:[
    {exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:2,reps:'8',load:'135',rest:60},
    {exId:'seated-cable-row',ex:'Seated cable row',kind:'accessory',sets:1,reps:'10',load:'100',rest:60}]}]}]});
  s.activeProgramId='keep';s.startDate=new Date().toISOString().slice(0,10);await RWDB.put('kv','state',s);}"""

async def page(b, base, health):
    ctx = await b.new_context(viewport={"width":390, "height":844}, service_workers="block")
    await ctx.add_init_script(f"""window.RW_NATIVE={{platform:'ios',version:'1.9.0',watch:true,watchHealth:{str(health).lower()},healthWorkoutSave:true,deviceChecks:true,watchKeyV2:true,watchControlV1:true,liveActivity:false}};
      window.sentNative=[];window.ReactNativeWebView={{postMessage:raw=>{{const m=JSON.parse(raw);sentNative.push(m);
        if(m.type==='saveWorkout')setTimeout(()=>window.dispatchEvent(new CustomEvent('rw-health-save',{{detail:{{id:m.id,saved:true}}}})),30);}}}};""")
    pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
    await pg.goto(base + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
    await pg.evaluate(PROGRAM)
    await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(800)
    return ctx, pg, errors

async def start_from_watch(pg, at_offset=0):
    await pg.evaluate(f"()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{{detail:{{action:'startWorkout',key:'today',at:Date.now()-{at_offset},queued:false}}}}))")
    for _ in range(20):
        if await pg.evaluate("()=>!!window.__rw.state.ACTIVE"): return True
        # The phone's optional readiness check-in comes first, as for a start on the phone.
        btn = pg.locator("#sheet button").filter(has_text="Skip")
        if await btn.count(): await btn.first.click()
        await pg.wait_for_timeout(400)
    return await pg.evaluate("()=>!!window.__rw.state.ACTIVE")

async def finish(pg):
    await pg.goto(pg.url.split("#")[0] + "#train"); await pg.wait_for_timeout(300)
    await pg.locator("[data-act=finishW]").first.click()
    for _ in range(12):
        if not await pg.evaluate("()=>!!window.__rw.state.ACTIVE"): break
        btn = pg.locator("#sheet [data-act]").filter(has_text="Finish")
        if await btn.count(): await btn.first.click()
        await pg.wait_for_timeout(500)
    await pg.wait_for_function("()=>!window.__rw.state.ACTIVE", timeout=10000)

async def main():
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
            ctx, pg, errors = await page(b, base, True)
            last = lambda t: pg.evaluate(f"()=>sentNative.filter(m=>m.type==='{t}').at(-1)")
            idle = await last("watchSummary")
            check(idle.get("canStart") is True and idle.get("healthSave") is True, "the watch is told today's workout can be started and that it should save to Health")
            # A start from the watch that's 40 minutes old does nothing.
            await pg.evaluate("()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{detail:{action:'startWorkout',key:'today',at:Date.now()-2400000}}))")
            await pg.wait_for_timeout(600)
            check(not await pg.evaluate("()=>!!window.__rw.state.ACTIVE"), "a start from the watch 40 minutes old is ignored")
            await pg.evaluate("""()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{detail:{
                action:'startWorkout',key:'today',at:Date.now(),queued:true,actionId:'queued-start'}}))""")
            await until(pg, "()=>sentNative.filter(m=>m.type==='watchSummary').at(-1)?.ackActionId==='queued-start'")
            rejected = await last("watchSummary")
            check(rejected.get("ackStatus") == "rejected" and not await pg.evaluate("()=>!!window.__rw.state.ACTIVE"),
                  "a recent queued tap does not start a workout")
            await pg.evaluate("""()=>{
              window.__rw.state.S.settings.readinessCheckIn = true;
              sheet('<label>Unsaved notes<input id="watchStartUnsaved" value="keep me"></label>');
              window.dispatchEvent(new CustomEvent('rw-watch-action',{detail:{
                action:'startWorkout',key:'today',at:Date.now(),actionId:'watch-start-over-sheet'}}));
            }""")
            await until(pg, "()=>sentNative.filter(m=>m.type==='watchSummary').at(-1)?.ackActionId==='watch-start-over-sheet'")
            check(await pg.locator("#watchStartUnsaved").count() == 1 and
                  await pg.locator("#watchStartUnsaved").input_value() == "keep me",
                  "a Watch start does not replace an open phone draft")
            await pg.evaluate("()=>closeSheet()")
            # Start from the watch.
            check(await start_from_watch(pg), "a start from the watch starts today's planned workout")
            await pg.wait_for_timeout(800)
            aid = await pg.evaluate("()=>String(window.__rw.state.ACTIVE.id)")
            check(await pg.evaluate("()=>sentNative.filter(m=>m.type==='watchStartWorkout').length") == 1, "the phone asks the watch to run its workout session once")
            live = (await last("watchSummary"))["live"]
            check(live and live.get("workoutId") == aid, "the watch gets the workout id to tie its session to")
            await pg.goto(base + "/#train"); await pg.wait_for_timeout(400)
            # Heart rate while lifting: ~110 before the first set, ~140 before the second.
            async def hr(bpm, n=4):
                for i in range(n):
                    await pg.evaluate(f"()=>window.dispatchEvent(new CustomEvent('rw-watch-hr',{{detail:{{bpm:{bpm + i},workoutId:'{aid}',at:Date.now()}}}}))")
                    await pg.wait_for_timeout(120)
            async def log_from_watch(n):
                key = (await last("watchSummary"))["live"]["key"]
                await pg.evaluate(f"()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{{detail:{{action:'logSet',key:'{key}'}}}}))")
                await pg.wait_for_function(f"()=>(sentNative.filter(m=>m.type==='watchSummary').at(-1).live||{{}}).completed==={n}", timeout=8000)
            # Apple Watch sends an empty ID before it binds, and the old session
            # can still be sending while a new BeyondRep workout is underway.
            await pg.evaluate("""(id)=>{
              const send=(workoutId,at)=>window.dispatchEvent(new CustomEvent('rw-watch-hr',
                {detail:{bpm:220,workoutId,at}}));
              send('previous-workout',Date.now());
              send('',Date.now());
              send(id,window.__rw.state.ACTIVE.start-1000);
              send(id,Date.now()+6_000);
            }""", aid)
            await hr(110); await log_from_watch(1)
            await until(pg, "()=>!!sentNative.filter(m=>m.type==='watchSummary').at(-1)?.live?.restEnd")
            original = (await last("watchSummary"))["live"]
            await pg.get_by_role('button', name='Add 15 seconds').click(timeout=8000)
            await until(pg, f"()=>sentNative.filter(m=>m.type==='watchSummary').at(-1)?.live?.restEnd>{original['restEnd']}")
            adjusted = (await last("watchSummary"))["live"]

            async def skip_rest(action_id, shown, queued=False):
                await pg.evaluate("""({actionId,key,controlKey,queued})=>window.dispatchEvent(new CustomEvent('rw-watch-action',
                  {detail:{action:'skipRest',actionId,key,controlKey,queued,at:Date.now()}}))""",
                  {"actionId":action_id,"key":aid,"controlKey":shown.get("controlKey"),"queued":queued})
                await until(pg, f"()=>sentNative.filter(m=>m.type==='watchSummary').at(-1)?.ackActionId==='{action_id}'")
                return (await last("watchSummary")).get("ackStatus")

            check(await skip_rest("stale-rest", original) == "rejected", "old Watch rest tap cannot skip the edited timer")
            check(await skip_rest("queued-rest", adjusted, True) == "rejected", "queued rest tap is rejected")
            check(await pg.evaluate("async()=> (await RWDB.get('kv','active')).restEnd") == adjusted["restEnd"],
                  "rejected taps leave the durable timer unchanged")
            check(await skip_rest("fresh-rest", adjusted) == "applied", "matching Watch rest tap was acknowledged")
            check(await pg.evaluate("async()=> (await RWDB.get('kv','active')).restEnd") == 0,
                  "success is backed by the saved timer reset")
            await hr(140); await log_from_watch(2)
            await finish(pg); await pg.wait_for_timeout(1500)
            sess = await pg.evaluate(f"async()=>await RWDB.get('sessions','{aid}')")
            hrs = [z.get("hr") for e in sess["exercises"] for z in e["sets"] if z.get("done")]
            check(sess.get("heartRate", {}).get("source") == "Apple Watch" and sess["heartRate"]["max"] >= 143, f"the workout gets a heart rate summary ({sess.get('heartRate')})")
            check(sess.get("heartRate", {}).get("samples") == 8 and sess["heartRate"]["max"] == 143,
                  f"only samples from this workout and its active time window are counted ({sess.get('heartRate')})")
            check(len(hrs) >= 2 and 105 <= int(hrs[0]) <= 120 and 135 <= int(hrs[1]) <= 150, f"each logged set gets its own average heart rate ({hrs})")
            check(await pg.evaluate("()=>sentNative.filter(m=>m.type==='saveWorkout').length") == 0, "the phone doesn't save to Health while the watch is saving it")
            q = await pg.evaluate("async()=>(await RWDB.get('kv','healthSaveQueue'))||[]")
            check(len(q) == 1 and q[0]["id"] == aid and q[0].get("waitWatch") and q[0]["notBefore"] > time.time() * 1000, "the phone's copy waits for the watch")
            await pg.evaluate(f"()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{{detail:{{action:'workoutEnded',key:'{aid}',saved:true,at:Date.now()}}}}))")
            await pg.wait_for_timeout(600)
            check(len(await pg.evaluate("async()=>(await RWDB.get('kv','healthSaveQueue'))||[]")) == 0, "the watch saved it: the phone's copy is dropped")
            check(not errors, f"no page errors: {errors}"); await ctx.close()

            # The watch couldn't save: the phone's copy goes out.
            ctx, pg, errors = await page(b, base, True)
            check(await start_from_watch(pg), "second run: started from the watch")
            await pg.wait_for_timeout(600)
            aid = await pg.evaluate("()=>String(window.__rw.state.ACTIVE.id)")
            await pg.evaluate(f"()=>window.dispatchEvent(new CustomEvent('rw-watch-hr',{{detail:{{bpm:120,workoutId:'{aid}',at:Date.now()}}}}))")
            key = (await pg.evaluate("()=>sentNative.filter(m=>m.type==='watchSummary').at(-1)"))["live"]["key"]
            await pg.evaluate(f"()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{{detail:{{action:'logSet',key:'{key}'}}}}))")
            await pg.wait_for_function("()=>(sentNative.filter(m=>m.type==='watchSummary').at(-1).live||{}).completed===1", timeout=8000)
            await finish(pg); await pg.wait_for_timeout(1000)
            await pg.evaluate(f"()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{{detail:{{action:'workoutEnded',key:'{aid}',saved:false,at:Date.now()}}}}))")
            await pg.wait_for_function(f"()=>sentNative.some(m=>m.type==='saveWorkout'&&m.id==='{aid}')", timeout=8000)
            await pg.wait_for_timeout(500)
            check(len(await pg.evaluate("async()=>(await RWDB.get('kv','healthSaveQueue'))||[]")) == 0, "the watch couldn't save: the phone saves it instead, once")
            check(not errors, f"no page errors: {errors}"); await ctx.close()

            # A build without watch HealthKit.
            ctx, pg, errors = await page(b, base, False)
            idle = (await pg.evaluate("()=>sentNative.filter(m=>m.type==='watchSummary').at(-1)"))
            check("canStart" not in idle and "healthSave" not in idle, "without watch HealthKit the watch gets no start or save flags")
            await pg.goto(base + "/#train"); await pg.wait_for_timeout(300)
            await pg.locator("[data-act=startDay]").first.click() if await pg.locator("[data-act=startDay]").count() else None
            await pg.wait_for_timeout(800)
            check(await pg.evaluate("()=>sentNative.filter(m=>m.type==='watchStartWorkout').length") == 0, "and the phone never asks the watch for a session")
            check(not errors, f"no page errors: {errors}"); await ctx.close()
            await b.close()
    finally:
        server.terminate()
    print("watch health simulation: pass")

asyncio.run(main())
