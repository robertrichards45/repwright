"""Device recovery, simulated (NEXT DEVELOPMENT PHASE §2, 5). Fake iPhone app behind the bridge, private server.
Watch taps queued while the phone was away: one that arrives before the saved workout loads is held and logged once
it does; one for a set that moved on, or after the workout ended, logs nothing and says so. Apple Health: a "saved"
reply that arrives after the attempt gave up still clears the queue; each retry sends a higher sync version so a save
that landed with a lost reply is replaced, not refused. Phone locked during sync: nothing re-syncs while hidden, one
re-sync on unlock. Older iPhone builds that send no failure cause still queue and retry. Simulated only."""
import asyncio, json, os, socket, subprocess, tempfile, time, urllib.request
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


ACTIVE_JS = """async(now)=>{await RWDB.put('kv','active',{id:'w3',name:'Upper A',start:now-60000,restEnd:0,swaps:[],exercises:[
  {uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:3,reps:'8',rest:120},
   sets:[{id:'b1',t:'n',w:'185',u:'lb',r:'8',done:true,at:now-30000},{id:'b2',t:'n',w:'185',u:'lb',r:'',done:false},{id:'b3',t:'n',w:'185',u:'lb',r:'',done:false}]}]});}"""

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
            await ctx.add_init_script(FAKE_PHONE + """
              window.__H=false;Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.__H});
              Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.__H?'hidden':'visible'});
              if(sessionStorage.getItem('earlyTap')){sessionStorage.removeItem('earlyTap');
                // Like the phone: right after the web app's script runs, before the saved workout has loaded.
                const add=window.addEventListener;window.addEventListener=function(type,fn,opt){add.call(this,type,fn,opt);
                  if(type==='rw-watch-action'){window.addEventListener=add;setTimeout(()=>{try{window.__earlyState=!!window.__rw?.state?.ACTIVE}catch{window.__earlyState=false}
                    window.dispatchEvent(new CustomEvent('rw-watch-action',{detail:{action:'logSet',key:'b:b2',queued:true,at:Date.now()-60000}}));},0);}};}""")
            pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
            toasts = lambda: pg.evaluate("()=>[...document.querySelectorAll('.toast')].map(t=>t.textContent).join(' | ')")
            await pg.goto(base + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await pg.evaluate("""async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});
              s.settings.saveWorkoutsToHealth=true;await RWDB.put('kv','state',s);}""")
            now = int(time.time() * 1000)
            await pg.evaluate(ACTIVE_JS, now)

            # 1. A queued tap that arrives before the app has loaded is held, then logged once.
            await pg.evaluate("()=>sessionStorage.setItem('earlyTap','1')")
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE")
            await until(pg, "async()=>(await RWDB.get('kv','active')).exercises[0].sets[1].done===true")
            await pg.wait_for_timeout(600)
            check(await pg.evaluate("()=>window.__earlyState") is False, "the tap really arrived before the workout had loaded")
            check(await pg.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets.filter(z=>z.done).length") == 2, "a queued tap that beat the app's startup is held and logs one set")
            check("while your phone was away" in await toasts(), "the athlete is told the queued tap was logged")

            # 2. A queued tap for a set that moved on logs nothing and says so.
            fire = lambda key: pg.evaluate(f"()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{{detail:{{action:'logSet',key:'{key}',queued:true,at:Date.now()-300000}}}}))")
            await fire("b:b9"); await pg.wait_for_timeout(500)
            check(await pg.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets.filter(z=>z.done).length") == 2, "a late tap for a set that moved on logs nothing")
            check("workout had moved on" in await toasts(), "and says why")

            # 3. After the workout ended.
            await pg.evaluate("async()=>{await RWDB.del('kv','active');}")
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(500)
            await fire("b:b3"); await pg.wait_for_timeout(500)
            check("after the workout ended" in await toasts(), "a tap that arrives after the workout ended is explained, not lost silently")
            check(any(e.get("cause") == "workout-ended" for e in await pg.evaluate("async()=>(await RWDB.get('kv','integrationLog'))||[]")), "and logged for the device checks")

            # 4. Health: a late "saved" clears the queue; retries carry rising sync versions.
            await pg.evaluate(f"async()=>{{await RWDB.put('kv','healthSaveQueue',[{{id:'late1',start:{now-7200000},end:{now-3600000},kind:'strength',tries:1,cause:'no-reply'}}]);}}")
            await pg.evaluate("()=>window.dispatchEvent(new CustomEvent('rw-health-save',{detail:{id:'late1',saved:true}}))")
            await until(pg, "async()=>((await RWDB.get('kv','healthSaveQueue'))||[]).length===0")
            check(True, "a saved reply that arrives after the attempt gave up clears the queue")
            await pg.evaluate("()=>{window.fake.health='ok'}")
            await pg.evaluate(f"async()=>{{await RWDB.put('kv','healthSaveQueue',[{{id:'ret2',start:{now-7200000},end:{now-3600000},kind:'strength',tries:2,cause:'no-reply'}}]);}}")
            await pg.evaluate("()=>document.dispatchEvent(new Event('visibilitychange'))")
            await until(pg, "()=>sentNative.some(m=>m.type==='saveWorkout'&&m.id==='ret2')")
            v = await pg.evaluate("()=>sentNative.filter(m=>m.type==='saveWorkout'&&m.id==='ret2').at(-1).version")
            check(v == 3, f"the third attempt sends sync version 3 (got {v}) so it replaces rather than duplicates")
            first = await pg.evaluate(f"()=>{{saveWorkoutToHealth({{id:'new1',start:{now-600000},end:{now},exercises:[{{kind:'strength'}}]}});return sentNative.filter(m=>m.type==='saveWorkout').at(-1).version}}")
            check(first == 1, "a first save uses sync version 1")

            # 5. Phone locked during sync: nothing while hidden, one re-sync on unlock.
            n0 = await pg.evaluate("()=>sentNative.filter(m=>m.type==='watchSummary').length")
            await pg.evaluate("()=>{window.__H=true;document.dispatchEvent(new Event('visibilitychange'))}"); await pg.wait_for_timeout(400)
            check(await pg.evaluate("()=>sentNative.filter(m=>m.type==='watchSummary').length") == n0, "nothing re-syncs while the phone is locked")
            await pg.evaluate("()=>{window.__H=false;document.dispatchEvent(new Event('visibilitychange'))}"); await pg.wait_for_timeout(400)
            check(await pg.evaluate("()=>sentNative.filter(m=>m.type==='watchSummary').length") == n0 + 1, "unlocking re-syncs once")

            # 5b. Deleting a workout removes it from Apple Health after the Undo window; Undo cancels the delete.
            await pg.add_init_script("""window.RW_NATIVE.healthWorkoutDelete=true;{const post=window.ReactNativeWebView.postMessage;window.ReactNativeWebView.postMessage=raw=>{
              const m=JSON.parse(raw);if(m.type==='deleteWorkout'){sentNative.push(m);setTimeout(()=>window.dispatchEvent(new CustomEvent('rw-health-delete',{detail:{id:m.id,deleted:1}})),30);return;}post(raw);}}""")
            for sid in ("del1", "del2"):
                await pg.evaluate(f"""async()=>{{const t=Date.now();await RWDB.put('sessions','{sid}',{{id:'{sid}',name:'Gone',start:t-3600000,end:t-1800000,setCount:1,volumeLb:100,source:'repwright',
                  exercises:[{{exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[{{t:'n',w:'100',u:'lb',r:'5',done:true,at:t-2000000}}]}}]}});}}""")
            async def delete_session(sid, undo):
                await pg.goto(base + f"/#session/{sid}"); await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S")
                await pg.locator('[data-act="delSession"]').click()
                if undo: await pg.locator(".toast .tbtn").click()
            await delete_session("del1", False)
            await pg.wait_for_timeout(1500)
            check(await pg.evaluate("()=>sentNative.filter(m=>m.type==='deleteWorkout').length") == 0, "nothing is removed from Health during the Undo window")
            await until(pg, "()=>sentNative.some(m=>m.type==='deleteWorkout'&&m.id==='del1')", timeout=12)
            await until(pg, "async()=>!((await RWDB.get('kv','healthSaveQueue'))||[]).some(x=>x.op==='delete')")
            check(True, "after the Undo window the deleted workout is removed from Apple Health once")
            await delete_session("del2", True)
            await pg.wait_for_timeout(8000)
            check(not await pg.evaluate("()=>sentNative.some(m=>m.type==='deleteWorkout'&&m.id==='del2')"), "Undo keeps the workout in Apple Health")
            check(await pg.evaluate("()=>window.__rw.state.SESS.some(s=>s.id==='del2')"), "and in BeyondRep")

            # 6. An older iPhone build that sends no failure cause still queues and retries.
            await pg.evaluate("""()=>{window.fake.health='old';const post=window.ReactNativeWebView.postMessage;window.ReactNativeWebView.postMessage=raw=>{const m=JSON.parse(raw);
              if(m.type==='saveWorkout'&&window.fake.health==='old'){sentNative.push(m);setTimeout(()=>window.dispatchEvent(new CustomEvent('rw-health-save',{detail:{id:m.id,error:'Could not save.'}})),30);return;}post(raw);}}""")
            await pg.evaluate(f"()=>saveWorkoutToHealth({{id:'old1',start:{now-600000},end:{now},exercises:[{{kind:'strength'}}]}})")
            await until(pg, "async()=>((await RWDB.get('kv','healthSaveQueue'))||[]).some(x=>x.id==='old1'&&x.cause==='failed')")
            check(True, "an old build's reply without a cause is queued as a plain failure")
            check(not errors, f"no page errors: {errors}")
            await b.close()
    finally:
        server.terminate()
    print("device recovery simulation: pass")

asyncio.run(main())
