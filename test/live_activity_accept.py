"""Live Activity (Lock Screen and Dynamic Island workout card), simulated. A fake iPhone app with Live Activities:
a fresh launch with no workout sends one "end" (clears a card left by a crash); starting a workout shows the workout,
exercise, set, target and next; logging a set moves it on and carries the rest countdown; the same state is not sent
twice; finishing ends it; the Settings switch ends it and keeps it off; a build without the feature gets nothing and
no Settings switch. Simulated only: whether iOS draws it is checked on the iPhone."""
import asyncio, os, socket, subprocess, time, urllib.request
from playwright.async_api import async_playwright, expect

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


ACTIVE = """async(now)=>{await RWDB.put('kv','active',{id:'la1',name:'Upper A',start:now-600000,restEnd:0,swaps:[],exercises:[
  {uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:2,reps:'8',rest:90},
   sets:[{id:'b1',t:'n',w:'185',u:'lb',r:'',done:false},{id:'b2',t:'n',w:'185',u:'lb',r:'',done:false}]},
  {uid:'r',exId:'seated-cable-row',name:'Seated cable row',kind:'strength',target:{sets:1,reps:'10',rest:60},
   sets:[{id:'r1',t:'n',w:'120',u:'lb',r:'',done:false}]}]});}"""

async def page(b, base, flag):
    ctx = await b.new_context(viewport={"width":390, "height":844}, service_workers="block")
    await ctx.add_init_script(f"""window.RW_NATIVE={{platform:'ios',version:'1.7.0',watch:false,liveActivity:{str(flag).lower()},deviceChecks:true,watchKeyV2:true}};
      window.sentNative=[];window.ReactNativeWebView={{postMessage:raw=>{{const m=JSON.parse(raw);sentNative.push(m);
        if(m.type==='liveActivity')setTimeout(()=>window.dispatchEvent(new CustomEvent('rw-native-result',{{detail:{{op:'liveActivity',ok:true,result:m.active?'updated':'ended'}}}})),20);}}}};""")
    pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
    await pg.goto(base + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
    await pg.evaluate("async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.units='lb';await RWDB.put('kv','state',s);}")
    await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(600)
    return ctx, pg, errors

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
            msgs = lambda: pg.evaluate("()=>sentNative.filter(m=>m.type==='liveActivity')")
            first = await msgs()
            check(len(first) == 1 and first[0]["active"] is False, "a fresh launch with no workout sends one end (clears a card left by a crash)")
            await pg.evaluate(ACTIVE, int(time.time() * 1000))
            await pg.goto(base + "/#train"); await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE"); await pg.wait_for_timeout(700)
            m = (await msgs())[-1]
            check(m["active"] is True and m["workoutId"] == "la1" and m["workout"] == "Upper A", "starting a workout shows it")
            s = m["state"]
            check(s["exercise"] == "Barbell bench press" and s["detail"] == "Set 1 of 2 · 185 lb × 8" and s["next"] == "Seated cable row"
                  and s["completed"] == 0 and s["total"] == 3 and s["done"] is False, f"with the exercise, set, target and next ({s})")
            n = len(await msgs()); await pg.evaluate("()=>window.__rw.render?.()"); await pg.wait_for_timeout(400)
            check(len(await msgs()) == n, "the same state is not sent twice")
            await pg.locator('[data-act=doneSet]').first.click()
            await pg.wait_for_function("()=>{const m=sentNative.filter(m=>m.type==='liveActivity').at(-1);return m.active&&m.state.completed===1}", timeout=8000)
            s = (await msgs())[-1]["state"]
            check(s["detail"].startswith("Set 2 of 2") and s.get("restEnd", 0) > time.time() * 1000, "logging a set moves it on and carries the rest countdown")
            # Settings switch off: ends the card and keeps it off.
            await pg.goto(base + "/#settings/all"); await pg.wait_for_timeout(500)
            sw = pg.locator('input[data-set="liveActivity"]')
            await expect(sw).to_be_checked()
            await sw.uncheck(); await pg.wait_for_timeout(600)
            check((await msgs())[-1]["active"] is False, "turning the switch off ends the card")
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE"); await pg.wait_for_timeout(600)
            check(all(x["active"] is False for x in (await msgs())), "and it stays off after a relaunch mid-workout")
            await pg.locator('input[data-set="liveActivity"]').check(); await pg.wait_for_timeout(600)
            check((await msgs())[-1]["active"] is True, "turning it back on shows it again")
            # Finishing ends it.
            await pg.goto(base + "/#train"); await pg.wait_for_timeout(400)
            await _finish_tap(pg, pg.locator("[data-act=finishW]").first)
            for _ in range(10):
                if not await pg.evaluate("()=>!!window.__rw.state.ACTIVE"): break
                btn = pg.locator("#sheet [data-act]").filter(has_text="Finish")
                if await btn.count(): await btn.first.click()
                await pg.wait_for_timeout(500)
            await pg.wait_for_function("()=>!window.__rw.state.ACTIVE", timeout=10000); await pg.wait_for_timeout(600)
            check((await msgs())[-1]["active"] is False, "finishing the workout ends the card")
            check(not errors, f"no page errors: {errors}"); await ctx.close()
            # A build without the feature.
            ctx, pg, errors = await page(b, base, False)
            await pg.evaluate(ACTIVE, int(time.time() * 1000)); await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE"); await pg.wait_for_timeout(600)
            check(await pg.evaluate("()=>sentNative.filter(m=>m.type==='liveActivity').length") == 0, "a build without Live Activities is sent nothing")
            await pg.goto(base + "/#settings/all"); await pg.wait_for_timeout(400)
            await expect(pg.locator('input[data-set="liveActivity"]')).to_have_count(0)
            check(not errors, f"no page errors: {errors}"); await ctx.close()
            await b.close()
    finally:
        server.terminate()
    print("live activity simulation: pass")

asyncio.run(main())
