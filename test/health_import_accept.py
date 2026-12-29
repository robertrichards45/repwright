"""Workouts from other apps via Apple Health (owner choice, Dec 19), simulated. A fake iPhone app answers
importWorkouts with: a Strava run, a strength workout from Strong, and an Apple Workout recorded during a BeyondRep
workout. Off by default (nothing read); turning it on imports the run and the strength workout, skips the one that
overlaps the BeyondRep workout, and says so; a second import adds nothing; the run reaches history, the Coach's
context and event-prep efforts; deleting an imported workout keeps it out of later imports and never touches Apple
Health; an older iPhone build shows no switch. Simulated only."""
import asyncio, os, socket, subprocess, time, urllib.request
from playwright.async_api import async_playwright, expect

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


async def main():
    port = free_port(); base = f"http://127.0.0.1:{port}"
    env = {**os.environ, "PORT":str(port)}
    for k in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "APP_PASSCODE", "RW_OWNER_KEY", "RW_DIAGNOSTICS_DIR"): env.pop(k, None)
    server = subprocess.Popen(["node", "server.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: urllib.request.urlopen(base + "/api/health", timeout=1); break
            except Exception: time.sleep(0.2)
        now = int(time.time() * 1000); day = 864e5
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
            ctx = await b.new_context(viewport={"width":390, "height":844}, service_workers="block")
            await ctx.add_init_script(f"""window.RW_NATIVE={{platform:'ios',version:'1.8.0',healthWorkoutImport:true,healthWorkoutDelete:true,deviceChecks:true,liveActivity:false,watchKeyV2:true}};
              window.sentNative=[];const N={now};
              window.healthWorkouts=[
                {{uuid:'AAAAAAAA-1111-2222-3333-444444444444',type:37,start:N-2*864e5,end:N-2*864e5+1800000,seconds:1800,km:5.01,kcal:350,hr:152,app:'Strava'}},
                {{uuid:'BBBBBBBB-1111-2222-3333-444444444444',type:50,start:N-4*864e5,end:N-4*864e5+2700000,seconds:2700,km:null,kcal:300,hr:118,app:'Strong'}},
                {{uuid:'CCCCCCCC-1111-2222-3333-444444444444',type:50,start:N-1*864e5+60000,end:N-1*864e5+3000000,seconds:2940,km:null,kcal:320,hr:121,app:'Workout'}}];
              window.ReactNativeWebView={{postMessage:raw=>{{const m=JSON.parse(raw);sentNative.push(m);
                if(m.type==='importWorkouts')setTimeout(()=>window.dispatchEvent(new CustomEvent('rw-health-workouts',{{detail:{{request:m.request,
                  workouts:window.healthWorkouts.filter(w=>w.start>=m.from&&w.start<m.to),more:false}}}})),window.healthDelay||30);}}}};""")
            pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
            await pg.goto(base + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await pg.evaluate("""async(n)=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.units='kg';await RWDB.put('kv','state',s);
              await RWDB.put('sessions','own1',{id:'own1',name:'Upper A',start:n-864e5,end:n-864e5+3600000,setCount:6,volumeLb:4000,source:'repwright',
                exercises:[{exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[{t:'n',w:'80',u:'kg',r:'5',done:true,at:n-864e5+600000}]}]});}""", now)
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(5000)
            reads = lambda: pg.evaluate("()=>sentNative.filter(m=>m.type==='importWorkouts').length")
            check(await reads() == 0, "off by default: nothing is read from Apple Health")
            await pg.goto(base + "/#settings/all"); await pg.wait_for_timeout(400)
            await pg.locator('input[data-set="healthImport"]').check()
            await pg.wait_for_function("()=>window.__rw.state.SESS.some(s=>s.id==='hk-AAAAAAAA-1111-2222-3333-444444444444')", timeout=10000)
            await pg.wait_for_timeout(600)
            ids = await pg.evaluate("()=>window.__rw.state.SESS.filter(s=>s.source==='health').map(s=>s.name).sort()")
            check(ids == ["Run · Strava", "Strength training · Strong"], f"turning it on imports the run and the strength workout ({ids})")
            check(not await pg.evaluate("()=>window.__rw.state.SESS.some(s=>s.id==='hk-CCCCCCCC-1111-2222-3333-444444444444')"), "the Apple Workout recorded during a BeyondRep workout is skipped")
            stored = await pg.evaluate("async()=>!!(await RWDB.get('sessions','hk-AAAAAAAA-1111-2222-3333-444444444444'))")
            check(stored, "imported workouts are saved in history (and so in backups)")
            # Again: nothing new.
            await pg.locator('[data-act="healthImportNow"]').click(); await pg.wait_for_timeout(800)
            check(await pg.evaluate("()=>window.__rw.state.SESS.filter(s=>s.source==='health').length") == 2, "importing again adds nothing")
            # Coach and event prep see it.
            coach = await pg.evaluate("()=>{try{return coachSystem('how was my week')}catch(e){return 'ERR '+e.message}}")
            check("Run · Strava" in coach, "the Coach's context includes the imported run")
            effort = await pg.evaluate("()=>{try{return cardioEfforts().map(e=>[e.kind,Math.round(e.km*100)/100])}catch(e){return 'ERR '+e.message}}")
            check(isinstance(effort, list) and any(abs(e[1] - 5.01) < 0.02 for e in effort), f"event prep uses the imported run ({effort})")
            # Delete the imported run: it stays out of later imports and Apple Health is not touched.
            await pg.goto(base + "/#session/hk-AAAAAAAA-1111-2222-3333-444444444444"); await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await pg.locator('[data-act="delSession"]').click(); await pg.wait_for_timeout(7500)
            await pg.goto(base + "/#settings/all"); await pg.wait_for_timeout(400)
            await pg.locator('[data-act="healthImportNow"]').click(); await pg.wait_for_timeout(800)
            check(not await pg.evaluate("()=>window.__rw.state.SESS.some(s=>s.id==='hk-AAAAAAAA-1111-2222-3333-444444444444')"), "a deleted imported workout doesn't come back")
            # Deleted while an import is still waiting on Apple Health: reopening the app starts an automatic import,
            # and deleting during it used to let that import add the workout straight back (seen in CI).
            await pg.evaluate("()=>{window.healthDelay=2500}")
            await pg.goto(base + "/#session/hk-BBBBBBBB-1111-2222-3333-444444444444"); await pg.reload()
            await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await pg.locator('[data-act="delSession"]').click()
            await pg.wait_for_function("()=>window.sentNative.filter(m=>m.type==='importWorkouts').length>0")
            await pg.wait_for_timeout(4000)
            check(not await pg.evaluate("()=>window.__rw.state.SESS.some(s=>s.id==='hk-BBBBBBBB-1111-2222-3333-444444444444')"), "a workout deleted during an import stays deleted")
            check(not await pg.evaluate("async()=>!!(await RWDB.get('sessions','hk-BBBBBBBB-1111-2222-3333-444444444444'))"), "and isn't saved back")
            await pg.evaluate("()=>{window.healthDelay=30}")
            check(await pg.evaluate("()=>sentNative.filter(m=>m.type==='deleteWorkout').length") == 0, "and deleting it never touches Apple Health")
            check(not errors, f"no page errors: {errors}"); await ctx.close()
            # Older iPhone build: no switch.
            ctx = await b.new_context(viewport={"width":390, "height":844}, service_workers="block")
            await ctx.add_init_script("window.RW_NATIVE={platform:'ios',version:'1.5.0'};window.ReactNativeWebView={postMessage:()=>{}};")
            pg = await ctx.new_page(); await pg.goto(base + "/#settings/all"); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(500)
            await expect(pg.locator('input[data-set="healthImport"]')).to_have_count(0)
            check(True, "an older iPhone build shows no import switch")
            await b.close()
    finally:
        server.terminate()
    print("health import simulation: pass")

asyncio.run(main())
