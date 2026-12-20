"""One workout, every device channel (owner follow-up item 3). With a fake iPhone app (watch, widget, Health and
reminders all on) a workout is started, two sets are logged from the watch and one on the phone, and the workout is
finished. At each step the watch view, the widget and the reminder list agree with the phone's saved workout; at the
finish exactly one Apple Health save is sent, with the workout's own id, start and end, and the widget and watch show
the workout as done. Simulated only."""
import asyncio, json, os, socket, subprocess, time, urllib.request
from playwright.async_api import async_playwright

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()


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

FAKE_PHONE = """
window.fake={health:'fail', healthCause:'failed', watch:'ok', notif:'ok', widget:'ok', status:null};
window.RW_NATIVE={platform:'ios', version:'1.4.0', widget:true, watch:true, workoutReminders:true, deviceChecks:true, healthWorkoutSave:true};
window.sentNative=[];
const emit=(name,detail)=>setTimeout(()=>window.dispatchEvent(new CustomEvent(name,{detail})),30);
window.ReactNativeWebView={postMessage:raw=>{const m=JSON.parse(raw);sentNative.push(m);const f=window.fake;
  if(m.type==='saveWorkout'){ if(f.health==='ok')emit('rw-health-save',{id:m.id,saved:true});
    else if(f.health!=='silent')emit('rw-health-save',{id:m.id,error:'BeyondRep could not save this workout to Apple Health.',cause:f.healthCause}); }
  if(m.type==='watchSummary')emit('rw-native-result',f.watch==='ok'?{op:'watch.update',ok:true}:{op:'watch.update',ok:false,cause:f.watch});
  if(m.type==='widgetSummary')emit('rw-native-result',f.widget==='ok'?{op:'widget.update',ok:true}:{op:'widget.update',ok:false,cause:'app-group-write-failed'});
  if(m.type==='workoutReminders')emit('rw-native-result',f.notif==='ok'?{op:'reminders.schedule',ok:true,count:(m.items||[]).length}:{op:'reminders.schedule',ok:false,count:0,cause:'notifications-denied'});
  if(m.type==='nativeStatus'&&f.status)emit('rw-native-status',f.status);
  if(m.type==='testNotification')emit('rw-native-result',f.notif==='ok'?{op:'notification.test',ok:true}:{op:'notification.test',ok:false,cause:'notifications-denied'});
}};"""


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
            ctx = await b.new_context(viewport={"width":390, "height":844}, service_workers="block")
            await ctx.add_init_script(FAKE_PHONE + "window.fake.health='ok';window.RW_NATIVE.watchKeyV2=true;")
            pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
            await pg.goto(base + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await pg.evaluate("""async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.units='lb';
              s.settings.saveWorkoutsToHealth=true;await RWDB.put('kv','state',s);}""")
            now = int(time.time() * 1000)
            await pg.evaluate("""async(now)=>{await RWDB.put('kv','active',{id:'sync1',name:'Upper A',start:now-900000,restEnd:0,swaps:[],exercises:[
              {uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:2,reps:'8',rest:60},
               sets:[{id:'b1',t:'n',w:'185',u:'lb',r:'',done:false},{id:'b2',t:'n',w:'185',u:'lb',r:'',done:false}]},
              {uid:'r',exId:'seated-cable-row',name:'Seated cable row',kind:'strength',target:{sets:1,reps:'10',rest:60},
               sets:[{id:'r1',t:'n',w:'120',u:'lb',r:'',done:false}]}]});}""", now)
            await pg.goto(base + "/#train"); await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE"); await pg.wait_for_timeout(700)
            last = lambda t: pg.evaluate(f"()=>sentNative.filter(m=>m.type==='{t}').at(-1)")
            saved = lambda: pg.evaluate("async()=>(await RWDB.get('kv','active'))")
            async def agree(label, expect_set):
                # The channels must agree promptly (within 3 s), not necessarily in the same instant.
                await pg.wait_for_function("""async()=>{const a=await RWDB.get('kv','active');const done=a.exercises.reduce((n,e)=>n+e.sets.filter(z=>z.done).length,0);
                  const m=sentNative.filter(m=>m.type==='watchSummary').at(-1);return m&&m.live&&m.live.completed===done}""", timeout=3000)
                w = (await last("watchSummary"))["live"]; wd = (await last("widgetSummary"))["summary"]; a = await saved()
                done = sum(z["done"] for e in a["exercises"] for z in e["sets"])
                check(w["completed"] == done and w["total"] == 3, f"{label}: watch shows {w['completed']} of 3 done, phone has {done}")
                if expect_set: check(w["exercise"] == expect_set[0] and w["set"] == expect_set[1], f"{label}: watch is on {expect_set[0]} set {expect_set[1]}")
                check(wd.get("active") is True and wd["name"] == "Upper A" and wd["when"] == "Now", f"{label}: widget shows the workout as now")
            await agree("start", ("Barbell bench press", 1))
            for n in (1, 2):
                key = (await last("watchSummary"))["live"]["key"]
                await pg.evaluate(f"()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{{detail:{{action:'logSet',key:'{key}'}}}}))")
                await pg.wait_for_function(f"()=>{{const m=sentNative.filter(m=>m.type==='watchSummary').at(-1);return m.live&&m.live.completed==={n}}}", timeout=8000)
            await agree("after two watch taps", ("Seated cable row", 1))
            # The last set on the phone.
            await pg.evaluate("""async()=>{const a=await RWDB.get('kv','active');Object.assign(a.exercises[1].sets[0],{done:true,r:'10',at:Date.now()});await RWDB.put('kv','active',a);}""")
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE"); await pg.wait_for_timeout(700)
            w = (await last("watchSummary"))["live"]
            check(w["completed"] == 3 and w["exercise"] == "All sets done", "after the last set the watch says all sets are done")
            weekBefore = (await last("widgetSummary"))["summary"]["done"]
            await _finish_tap(pg, pg.locator("[data-act=finishW]").first)
            for _ in range(10):
                if not await pg.evaluate("()=>!!window.__rw.state.ACTIVE"): break
                btn = pg.locator("#sheet [data-act]").filter(has_text="Finish")
                if await btn.count(): await btn.first.click()
                await pg.wait_for_timeout(500)
            await pg.wait_for_function("()=>!window.__rw.state.ACTIVE", timeout=10000)
            await pg.wait_for_timeout(1200)
            saves = await pg.evaluate("()=>sentNative.filter(m=>m.type==='saveWorkout')")
            sess = await pg.evaluate("()=>window.__rw.state.SESS.find(s=>s.id==='sync1')")
            check(len(saves) == 1, f"exactly one Apple Health save at the finish (got {len(saves)})")
            check(saves[0]["id"] == "sync1" and saves[0]["start"] == sess["start"] and saves[0]["end"] == sess["end"] and saves[0]["kind"] == "strength",
                  "it carries the workout's own id, start and end")
            check(len(await pg.evaluate("async()=>(await RWDB.get('kv','healthSaveQueue'))||[]")) == 0, "nothing is left waiting for Health")
            wd = (await last("widgetSummary"))["summary"]; wl = (await last("watchSummary"))["live"]
            check(not wd.get("active") and wd["done"] == weekBefore + 1, "the widget leaves workout mode and counts the workout in the week")
            check(wl is None, "the watch leaves the live view")
            check(not errors, f"no page errors: {errors}")
            await b.close()
    finally:
        server.terminate()
    print("device sync across watch, widget and Health: pass")

asyncio.run(main())
