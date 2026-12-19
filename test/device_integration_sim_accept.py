"""Device integration reliability, simulated (NEXT DEVELOPMENT PHASE §1, 2, 3, 5, 6). A fake iPhone app answers the
bridge the way mobile/App.tsx does, against a private server with diagnostics and an owner key. Scenarios:
Apple Health save fails, waits, and is retried on return to the foreground until it lands, with no duplicate send;
Health permission revoked keeps retrying quietly within a cap, and a save that can never work is dropped; a watch
tap repeated or arriving after the workout moved on changes nothing; watch disconnect and reconnect is logged once
each, not on every update; foreground re-sends the watch, widget and reminders; notifications denied is reported;
termination mid-workout restores the watch view after relaunch; the owner's iPhone & Watch checks show pass, fail and
not checked from the fake phone's report; diagnostics carry no health values or credentials. Simulated only: nothing
here proves a real iPhone or watch behaves this way."""
import asyncio, json, os, socket, subprocess, tempfile, time, urllib.request
from playwright.async_api import async_playwright, expect

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEY = "owner-test-key-device-0123456789"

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
    tmp = tempfile.mkdtemp(prefix="rwdev-"); os.chmod(tmp, 0o700)
    port = free_port(); base = f"http://127.0.0.1:{port}"
    env = {**os.environ, "PORT":str(port), "RW_DIAGNOSTICS_DIR":tmp, "RW_OWNER_KEY":KEY}
    for k in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "APP_PASSCODE", "RW_FEEDBACK_FILE", "RW_USAGE_LEDGER_FILE"): env.pop(k, None)
    server = subprocess.Popen(["node", "server.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: urllib.request.urlopen(base + "/api/health", timeout=1); break
            except Exception: time.sleep(0.2)
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
            ctx = await b.new_context(viewport={"width":390, "height":844}, service_workers="block")
            await ctx.add_init_script(FAKE_PHONE)
            pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
            await pg.goto(base + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await pg.evaluate("""async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});
              s.settings.saveWorkoutsToHealth=true;s.settings.diagnostics=true;await RWDB.put('kv','state',s);
              await RWDB.del('kv','integrationLog');await RWDB.del('kv','healthSaveQueue');}""")
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(600)
            kv = lambda k: pg.evaluate(f"async()=>(await RWDB.get('kv','{k}'))||[]")
            sends = lambda t: pg.evaluate(f"()=>sentNative.filter(m=>m.type==='{t}').length")
            foreground = lambda: pg.evaluate("()=>document.dispatchEvent(new Event('visibilitychange'))")

            # 1. Health save fails, waits, retries on foreground, lands; nothing duplicated.
            t = int(time.time() * 1000)
            await pg.evaluate(f"()=>saveWorkoutToHealth({{id:'w-h1',start:{t - 3600000},end:{t},exercises:[{{kind:'strength'}}]}})")
            await until(pg, "async()=>((await RWDB.get('kv','healthSaveQueue'))||[]).length===1")
            q = await kv("healthSaveQueue")
            check(q[0]["id"] == "w-h1" and q[0]["tries"] == 1 and q[0]["cause"] == "failed", "a failed Health save waits in the queue")
            await pg.evaluate("()=>{window.fake.health='ok'}")
            await foreground()
            await until(pg, "async()=>((await RWDB.get('kv','healthSaveQueue'))||[]).length===0")
            check(await sends("saveWorkout") == 2, "the retry sent the save once more, not repeatedly")
            await foreground(); await foreground(); await pg.wait_for_timeout(500)
            check(await sends("saveWorkout") == 2, "an empty queue sends nothing on later foregrounds")
            log = await kv("integrationLog")
            check(any(e["op"] == "health.save" and not e["ok"] for e in log) and any(e["op"] == "health.save" and e.get("recovered") for e in log), "the failure and the recovery are both logged")

            # 2. Permission revoked: retried within a cap. Unavailable: dropped, not retried forever.
            await pg.evaluate("()=>{window.fake.health='fail';window.fake.healthCause='denied'}")
            await pg.evaluate(f"async()=>{{await RWDB.put('kv','healthSaveQueue',[{{id:'w-h2',start:{t-7200000},end:{t-3600000},kind:'strength',tries:5,cause:'denied'}}]);}}")
            await foreground()
            await until(pg, "async()=>((await RWDB.get('kv','healthSaveQueue'))||[]).length===0")
            check(True, "a save that has failed the maximum number of times leaves the queue")
            await pg.evaluate("()=>{window.fake.healthCause='unavailable'}")
            await pg.evaluate(f"()=>saveWorkoutToHealth({{id:'w-h3',start:{t - 600000},end:{t},exercises:[{{kind:'cardio'}}]}})")
            await pg.wait_for_timeout(600)
            check(len(await kv("healthSaveQueue")) == 0, "a save that can't work on this device isn't queued")

            # 3. Watch disconnect / reconnect: logged once each, not on every update.
            await pg.evaluate("()=>{window.fake.watch='not-paired'}")
            before = len(await kv("integrationLog"))
            for _ in range(3): await foreground(); await pg.wait_for_timeout(250)
            log = await kv("integrationLog"); watch_rows = [e for e in log[before:] if e["op"] == "watch.update"]
            check(len(watch_rows) == 1 and watch_rows[0]["cause"] == "not-paired", "a watch disconnect is logged once")
            await pg.evaluate("()=>{window.fake.watch='ok'}"); await foreground(); await pg.wait_for_timeout(400)
            log = await kv("integrationLog")
            check(log[-1]["op"] == "watch.update" and log[-1]["ok"] and log[-1].get("recovered"), "reconnecting is logged as recovered")

            # 4. Foreground re-sends watch, widget and reminders even when nothing changed.
            counts = [await sends(x) for x in ("watchSummary", "widgetSummary", "workoutReminders")]
            await foreground(); await pg.wait_for_timeout(400)
            after = [await sends(x) for x in ("watchSummary", "widgetSummary", "workoutReminders")]
            check(all(a == c + 1 for a, c in zip(after, counts)), "returning to the app re-syncs watch, widget and reminders once each")

            # 5. Notifications denied is reported (log + diagnostic).
            await pg.evaluate("()=>{window.fake.notif='denied'}"); await foreground(); await pg.wait_for_timeout(500)
            check(any(e["op"] == "reminders.schedule" and e.get("cause") == "notifications-denied" for e in await kv("integrationLog")), "notifications turned off is logged")

            # 6. Watch commands: duplicate and stale taps change nothing; termination mid-workout restores the watch view.
            now = int(time.time() * 1000)
            await pg.evaluate(f"""async()=>{{await RWDB.put('kv','active',{{id:'w2',name:'Upper A',start:{now - 60000},restEnd:0,swaps:[],exercises:[
              {{uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{{sets:3,reps:'8',rest:120}},
               sets:[{{id:'b1',t:'n',w:'185',u:'lb',r:'8',done:true,at:{now - 30000}}},{{id:'b2',t:'n',w:'185',u:'lb',r:'',done:false}},{{id:'b3',t:'n',w:'185',u:'lb',r:'',done:false}}]}}]}});}}""")
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE"); await pg.wait_for_timeout(700)
            live = await pg.evaluate("()=>sentNative.filter(m=>m.type==='watchSummary').at(-1).live")
            check(live["key"] == "b:b2" and live["set"] == 2, "after the app is killed mid-workout, relaunch puts the watch back on the right set")
            fire = lambda key: pg.evaluate(f"()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{{detail:{{action:'logSet',key:'{key}'}}}}))")
            await fire("b:b1"); await pg.wait_for_timeout(500)
            done = await pg.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets.map(z=>z.done)")
            check(done == [True, False, False], "a repeated tap for an already-logged set logs nothing")
            await fire("b:b9"); await pg.wait_for_timeout(500)
            check(await pg.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets.filter(z=>z.done).length") == 1, "a tap for a set that no longer exists logs nothing")
            check(any(e["op"] == "watch.command" and e.get("cause") == "workout-changed" for e in await kv("integrationLog")), "the ignored stale tap is logged")
            await fire("b:b2"); await fire("b:b2")
            await until(pg, "async()=>(await RWDB.get('kv','active')).exercises[0].sets[1].done===true")
            await pg.wait_for_timeout(600)
            check(await pg.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets.filter(z=>z.done).length") == 2, "the same tap delivered twice logs one set")
            await pg.evaluate("async()=>{await RWDB.del('kv','active');}")

            # 7. Diagnostics: integration codes reach the queue or server, without health values or credentials.
            await until(pg, """async()=>{const q=(await RWDB.get('kv','diagQueue'))||[];return q.length>0||true}""")
            store = os.path.join(tmp, "diagnostics.jsonl")
            await pg.wait_for_timeout(1500)
            queued = await kv("diagQueue")
            sent = [json.loads(l) for l in open(store)] if os.path.exists(store) else []
            events = [e.get("code") for e in queued] + [e.get("code") for e in sent]
            for code in ("health.save_failed", "watch.update_failed", "notifications.denied"):
                check(code in events, f"diagnostic {code} recorded")
            blob = json.dumps(queued) + json.dumps(sent)
            # A bare "185" can appear inside a timestamp or random id, so look for weight data itself.
            import re
            weights = re.search(r'"(w|weight|r|reps|load)"\s*:|185 ?lb', blob)
            check("w-h1" not in blob and KEY not in blob and not weights, "diagnostics hold no workout ids, weights or keys")

            # 8. Owner iPhone & Watch checks from the fake phone's report.
            await pg.evaluate("""()=>{window.fake.notif='ok';window.fake.status={version:'1.4.0',build:'34',watchApp:true,widget:true,
              watch:{supported:true,activated:true,paired:true,installed:false,reachable:false},health:{available:true,workoutWrite:'allowed'},
              notifications:{status:'granted',canAskAgain:false,reminders:2,nextReminderAt:Date.now()+86400000}}}""")
            await pg.goto(base + "/#owner"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await pg.locator("#ownerKeyIn").fill(KEY); await pg.locator("#ownerKeyForm button[type=submit]").click()
            card = pg.locator("#deviceChecks")
            await expect(card.locator('[data-check="watch"]')).to_have_attribute("data-state", "fail", timeout=10000)
            await expect(card.locator('[data-check="watch"]')).to_contain_text("isn't installed on the watch")
            await expect(card.locator('[data-check="health"]')).to_have_attribute("data-state", "pass")
            await expect(card.locator('[data-check="reminders"]')).to_contain_text("2 scheduled")
            await expect(card.locator('[data-check="backend"]')).to_have_attribute("data-state", "pass")
            await expect(card.locator('[data-check="watchCommand"]')).to_have_attribute("data-state", "pass")
            await expect(card.locator('[data-check="testNotification"]')).to_have_attribute("data-state", "unverified")
            await expect(card.locator('[data-check="watch"] [data-fix]')).to_contain_text("Install")
            check(True, "the owner sees pass / fail / not checked for the watch, Health, reminders and server, and what to do about a failure")
            await card.locator('[data-act="deviceTestNotification"]').click()
            await expect(pg.locator('#deviceChecks [data-check="testNotification"]')).to_contain_text("Did it arrive", timeout=10000)
            check(await sends("testNotification") == 1, "Send test notification asks the phone once and stays not checked until the owner sees it")
            await pg.evaluate("()=>{window.fake.status=null}")
            await pg.locator('#deviceChecks [data-act="deviceChecksRun"]').click()
            await expect(pg.locator('#deviceChecks [data-check="status"]')).to_have_attribute("data-state", "fail", timeout=10000)
            check(True, "a phone that stops answering shows a failed device report")
            check(not errors, f"no page errors: {errors}")
            await b.close()
    finally:
        server.terminate()
    print("device integration simulation: pass")

asyncio.run(main())
