"""Automatic web updates (owner directive item 6), with a real service worker against a private copy of the app.
A new version is published while the app is open: during an active workout nothing reloads, even when the app goes to
the background, and the athlete is told the update waits; with no workout, nothing reloads while the app is in front
or while unsaved typing is on screen; once it is safe and the app goes to the background, the new version loads on its own (no Reload app update tap) and says so
once. Simulated (Chromium), not an iPhone."""
import asyncio, os, re, shutil, socket, subprocess, tempfile, time, urllib.request
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
class Fail(Exception): pass
def check(c, label):
    if not c: raise Fail(label)
    print("  ok", label)
def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p

def publish(copy, tag):
    p = os.path.join(copy, "public", "sw.js"); s = open(p).read()
    s = re.sub(r'const V = "[^"]*"', f'const V = "rw-test-{tag}"', s, count=1); open(p, "w").write(s)

async def main():
    copy = tempfile.mkdtemp(prefix="rwupd-")
    shutil.copytree(ROOT, copy, dirs_exist_ok=True, symlinks=True,
                    ignore=shutil.ignore_patterns(".git", "node_modules", "mobile", "test-results", "*.log"))
    os.symlink(os.path.join(ROOT, "node_modules"), os.path.join(copy, "node_modules"))
    publish(copy, "one")
    port = free_port(); base = f"http://127.0.0.1:{port}"
    env = {**os.environ, "PORT":str(port)}
    for k in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "APP_PASSCODE", "RW_OWNER_KEY", "RW_DIAGNOSTICS_DIR"): env.pop(k, None)
    server = subprocess.Popen(["node", "server.js"], cwd=copy, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: urllib.request.urlopen(base + "/api/health", timeout=1); break
            except Exception: time.sleep(0.2)
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
            ctx = await b.new_context(viewport={"width":390, "height":844})
            await ctx.add_init_script("""window.__H=false;Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.__H});
              Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.__H?'hidden':'visible'});
              window.__loadId=Math.random();window.__cc=0;navigator.serviceWorker&&navigator.serviceWorker.addEventListener('controllerchange',()=>window.__cc++);
              window.__toasts=[];document.addEventListener('DOMContentLoaded',()=>new MutationObserver(()=>document.querySelectorAll('.toast').forEach(t=>{if(!window.__toasts.includes(t.textContent))window.__toasts.push(t.textContent)}))
                .observe(document.body,{subtree:true,childList:true,characterData:true}));""")
            pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
            await pg.goto(base + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await pg.evaluate("""async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});await RWDB.put('kv','state',s);}""")
            await pg.wait_for_function("()=>!!navigator.serviceWorker.controller", timeout=15000)
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S && !!navigator.serviceWorker.controller")
            toasts = lambda: pg.evaluate("()=>window.__toasts.join(' | ')")
            load = lambda: pg.evaluate("()=>window.__loadId")
            hide = lambda h: pg.evaluate(f"()=>{{window.__H={str(h).lower()};document.dispatchEvent(new Event('visibilitychange'))}}")
            cache = lambda: pg.evaluate("async()=>(await caches.keys()).filter(k=>k.startsWith('rw-test-'))")

            # 1. During a workout: the update installs but nothing reloads, even in the background.
            now = int(time.time() * 1000)
            await pg.evaluate("""async(now)=>{await RWDB.put('kv','active',{id:'u1',name:'Upper A',start:now-60000,restEnd:0,swaps:[],exercises:[
              {uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:3,reps:'8',rest:120},
               sets:[{id:'b1',t:'n',w:'185',u:'lb',r:'',done:false}]}]});}""", now)
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE && !!navigator.serviceWorker.controller")
            first = await load()
            publish(copy, "two")
            await hide(True); await hide(False)     # coming back checks for an update
            await pg.wait_for_function("()=>window.__cc>0", timeout=30000)
            await pg.wait_for_timeout(500)
            check("apply after your workout" in await toasts(), "during a workout the athlete is told the update waits")
            await hide(True); await pg.wait_for_timeout(800); await hide(False)
            check(await load() == first, "going to the background mid-workout does not reload")
            check(await pg.evaluate("()=>!!window.__rw.state.ACTIVE"), "the workout is untouched")

            await pg.evaluate("async()=>{await RWDB.del('kv','active');}")

            # 3. Fresh page with no workout: a newly published version applies itself when the app goes to the background.
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S && !window.__rw.state.ACTIVE && !!navigator.serviceWorker.controller")
            before = await load()
            publish(copy, "three")
            await hide(True); await hide(False)
            await pg.wait_for_function("()=>window.__cc>0", timeout=30000)
            await pg.wait_for_timeout(500)
            check(await load() == before, "while the app is in front, nothing reloads under the athlete")
            check("next time you leave the app" in await toasts(), "the athlete is told when it will apply")
            # Unsaved typing on screen: leaving the app does not reload (the draft would be lost).
            await pg.evaluate("()=>{const i=document.createElement('input');i.id='draftProbe';document.querySelector('main').appendChild(i);i.value='half-typed';}")
            await hide(True); await pg.wait_for_timeout(1000)
            check(await load() == before, "with unsaved typing on screen, leaving the app does not reload")
            await hide(False); await pg.evaluate("()=>document.getElementById('draftProbe').remove()")
            await hide(True)
            await pg.wait_for_function(f"()=>window.__loadId!=={before}", timeout=15000)
            await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await hide(False); await pg.wait_for_timeout(1200)
            check("updated to the latest version" in await toasts(), "after leaving the app it reloaded by itself and says so once")
            check(not errors, f"no page errors: {errors}")
            await b.close()
    finally:
        server.terminate(); shutil.rmtree(copy, ignore_errors=True)
    print("auto update: pass")

asyncio.run(main())
