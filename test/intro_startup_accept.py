"""Cinematic intro and start-up reliability: timeline, pre-rendered assets, permanent silence, accessibility,
hold-until-ready, bounded recovery (one automatic reload, then a Retry screen, never a loop, never data loss),
the service worker offline path and the launch diagnostics. Verifies no intro audio is requested and
blocks every request that leaves this server."""
import asyncio, json, os, time
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def fresh(browser, autoplay=True, reduced=False, sound="1", **kw):
    ctx = await browser.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True,
                                    reduced_motion="reduce" if reduced else "no-preference", **kw)
    async def guard(r):
        if not r.request.url.startswith(BASE + "/"): return await r.abort()
        await r.continue_()
    await ctx.route("**/*", guard)
    # Chromium only lets sound start without a tap when the autoplay policy allows it; "blocked" is the other case.
    if autoplay: await ctx.add_init_script("Object.defineProperty(navigator,'audioSession',{configurable:true,value:{type:'ambient',state:'inactive'}})")
    await ctx.add_init_script(f"try{{if(!localStorage.getItem('br-forged-launch-sound-v1'))localStorage.setItem('br-forged-launch-sound-v1','{sound}')}}catch(e){{}}")
    return ctx

def events(trace): return {e["e"]: e for e in trace["events"]}
async def trace_of(page): return await page.evaluate("()=>window.__brLaunch.current()")
async def wait_ready(page, ms=12000): await page.wait_for_function("()=>window.__brLaunch?.isReady()", timeout=ms)

async def main():
    async with async_playwright() as p:
        audio_ok = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"), args=["--autoplay-policy=no-user-gesture-required"])
        strict = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))

        print("Timeline, assets and permanent silence (first launch, then a cached launch)")
        ctx = await fresh(audio_ok); page = await ctx.new_page(); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        if os.environ.get("RW_TEST_LATE_IMPACT"):
            # Reproduce a delayed diagnostic callback without altering CSS animation.
            await page.add_init_script("""(() => {
              const schedule = window.setTimeout.bind(window);
              window.setTimeout = (fn, delay, ...args) => schedule(fn,
                delay === 400 && document.querySelector('.br-launch.br-go') ? 520 : delay, ...args);
            })()""")
        await page.goto(BASE + "/")
        await page.wait_for_function("""()=>document.querySelector('.br-launch.br-go .br-launch-shield')
          ?.getAnimations().some(a=>a.animationName === 'brHeavyStrike')""")
        visual_impact = await page.evaluate("""()=>{
          const hit=document.querySelector('.br-launch-shield').getAnimations().find(a=>a.animationName==='brHeavyStrike');
          const timing=hit.effect.getComputedTiming();
          const contact=hit.effect.getKeyframes().find(f=>f.transform==='scale(0.9)');
          return contact ? timing.duration * contact.computedOffset : null;
        }""")
        check(visual_impact is not None and 380 <= visual_impact <= 460,
              f"the shield reaches contact about 0.40 s into its animation ({visual_impact} ms)")
        await wait_ready(page); await page.wait_for_timeout(4300)
        launch_trace = await trace_of(page)
        ev = events(launch_trace)
        check(sum(e["e"] == "impact" for e in launch_trace["events"]) == 1, "single impact diagnostic")
        for name in ["launch", "script-init", "first-frame", "intro-shown", "assets-available", "animation-start", "impact", "app-ready", "intro-completed"]:
            check(name in ev, f"diagnostic event recorded: {name}")
        gap = ev["impact"]["t"] - ev["animation-start"]["t"]
        # A busy runner can deliver this silent main-thread callback later
        # without changing the visual keyframe above.
        check(gap >= 380 and ev["impact"]["t"] < ev["intro-completed"]["t"],
              f"impact diagnostic fires during the sequence, not early ({gap} ms)")
        if os.environ.get("RW_TEST_LATE_IMPACT"):
            check(gap >= 500, "fixture delayed the diagnostic past the old timing bound")
        check(await page.evaluate("document.querySelector('img.br-launch-cracks')") is None, "intro removed after hand-over")
        check("fracture-late" not in ev, "fracture texture ready by the impact")
        check(not any(k.startswith("audio-") for k in ev), "no intro audio events")
        check(not errors, "no page errors")
        check(await page.locator(".br-launch").count() == 0, "intro hands over to the app")
        cached = await page.evaluate("""async()=>{const ks=await caches.keys();const c=await caches.open(ks.find(k=>k.startsWith('rw-')&&!['rw-vendor','rw-exercise-art-repdb'].includes(k)));
          return [!!await c.match('brand/fp/impact-concrete.webp'),!await c.match('brand/fp/thunder-impact.m4a'),!!await c.match('boot-guard.js')]}""")
        check(all(cached), "texture and boot guard cached, former sound omitted")
        await page.close()
        page = await ctx.new_page()
        await page.goto(BASE + "/"); await wait_ready(page)
        ev = events(await trace_of(page))
        check(ev["intro-shown"]["t"] < 500, f"cached launch shows the intro within 0.5 s ({ev['intro-shown']['t']} ms)")
        check(ev["animation-start"]["t"] - ev["intro-shown"]["t"] < 250, "cached launch starts the sequence without waiting on artwork")
        await page.wait_for_timeout(4300)

        print("Offline launch from the service worker cache")
        await ctx.set_offline(True)
        page2 = await ctx.new_page(); await page2.goto(BASE + "/"); await wait_ready(page2)
        check(await page2.evaluate("document.querySelector('#view').textContent.length > 20"), "app renders offline")
        await ctx.set_offline(False); await ctx.close()

        print("Silent launch under different audio conditions and missing assets")
        ctx = await fresh(strict, autoplay=True); page = await ctx.new_page()
        await page.goto(BASE + "/"); await wait_ready(page); await page.wait_for_timeout(900)
        ev = events(await trace_of(page))
        check(not any(k.startswith("audio-") for k in ev), "no audio requested regardless of browser policy")
        await page.wait_for_timeout(3500); check(await page.locator(".br-launch").count() == 0, "intro still completes without sound")
        await ctx.close()
        ctx = await fresh(audio_ok, sound="0"); page = await ctx.new_page()
        await page.goto(BASE + "/"); await wait_ready(page); await page.wait_for_timeout(900)
        ev = events(await trace_of(page))
        check("audio-requested" not in ev, "legacy sound preference ignored: no audio requested")
        check(await page.evaluate("localStorage.getItem('br-forged-launch-sound-v1')") == "0", "existing preference preserved")
        await ctx.close()
        ctx = await fresh(audio_ok); errors = []
        await ctx.route("**/brand/fp/impact-concrete.webp", lambda r: r.fulfill(status=404, body=""))
        await ctx.route("**/brand/fp/thunder-impact.m4a", lambda r: r.fulfill(status=404, body=""))
        page = await ctx.new_page(); page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/"); await wait_ready(page); await page.wait_for_timeout(4300)
        ev = events(await trace_of(page))
        check(not any(k.startswith("audio-") for k in ev), "missing former sound file has no effect")
        check(await page.locator(".br-launch").count() == 0 and not errors, "missing assets: intro completes, no errors")
        await ctx.close()

        print("Accessibility and entry rules")
        ctx = await fresh(audio_ok, reduced=True); page = await ctx.new_page()
        await page.goto(BASE + "/"); await expect(page.locator(".br-launch")).to_be_visible()
        check(await page.locator(".br-launch-cracks").count() == 0, "reduced motion: no fracture animation")
        await page.wait_for_timeout(1300); check(await page.locator(".br-launch").count() == 0, "reduced motion: brief static splash only")
        await ctx.close()
        ctx = await fresh(audio_ok); page = await ctx.new_page()
        await page.goto(BASE + "/"); await expect(page.locator(".br-launch")).to_be_visible()
        check(await page.locator(".br-launch-scene").get_attribute("aria-hidden") == "true", "decorative scene hidden from screen readers")
        await page.get_by_role("button", name="Skip", exact=True).click()
        check(await page.locator(".br-launch").count() == 0 and "intro-skipped" in events(await trace_of(page)), "Skip ends the intro at once")
        await page.close()
        page = await ctx.new_page(); await page.goto(BASE + "/#history"); await wait_ready(page)
        check(await page.locator(".br-launch").count() == 0, "direct navigation to a screen: no intro")
        await page.close()
        page = await ctx.new_page(); await page.goto(BASE + "/"); await expect(page.locator(".br-launch")).to_be_visible()
        await page.evaluate("()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'))}")
        check(await page.locator(".br-launch").count() == 0, "backgrounded: intro stops")
        await ctx.close()

        print("iPhone relaunch: a reload in the same session still shows the intro, a quick reload does not")
        ctx = await fresh(audio_ok); page = await ctx.new_page()
        await page.goto(BASE + "/"); await wait_ready(page); await page.wait_for_timeout(4300)
        await page.evaluate("sessionStorage.setItem('br-forged-launch-seen-v1','1')")      # value left by older versions
        await page.reload(); await expect(page.locator(".br-launch")).to_be_visible(timeout=3000)
        check(True, "relaunch with a legacy session flag shows the intro")
        await page.wait_for_timeout(4300)
        await page.evaluate("sessionStorage.setItem('br-forged-launch-seen-v1', String(Date.now() - 120000))")
        await page.reload(); await expect(page.locator(".br-launch")).to_be_visible(timeout=3000)
        check(True, "reload two minutes after the last intro shows it again (suspended app restored by iOS)")
        await page.reload(); await wait_ready(page)
        check(await page.locator(".br-launch").count() == 0, "reload seconds after the intro does not replay it")
        await ctx.close()

        print("Slow start: the branded frame holds instead of revealing an unready screen")
        ctx = await fresh(audio_ok); page = await ctx.new_page(); release = asyncio.Event()
        async def hold(r): await release.wait(); await r.continue_()
        await page.route("**/app.js", hold)
        await page.goto(BASE + "/", wait_until="commit"); await page.wait_for_timeout(4200)
        check(await page.locator(".br-launch.br-hold").count() == 1, "intro holds past 4 s while the app is still loading")
        await expect(page.locator(".br-launch-status")).to_have_text("Loading BeyondRep…")
        await expect(page.get_by_role("button", name="Skip", exact=True)).to_be_visible()
        release.set(); await wait_ready(page); await page.wait_for_timeout(600)
        check(await page.locator(".br-launch").count() == 0, "hands over as soon as the app is ready")
        await ctx.close()

        print("Script failure: one automatic reload, no intro replay, nothing cleared")
        ctx = await fresh(audio_ok); page = await ctx.new_page(); fails = {"n": 1}; navs = []
        page.on("framenavigated", lambda f: navs.append(f.url) if f == page.main_frame else None)
        async def flaky(r):
            if fails["n"] > 0: fails["n"] -= 1; return await r.abort()
            await r.continue_()
        await page.route("**/app.js", flaky)
        await page.add_init_script("localStorage.setItem('keep-me','yes')")
        await page.goto(BASE + "/"); await wait_ready(page, 20000)
        ev = events(await trace_of(page))
        check("recovery-reload" in ev and "recovery-completed" in ev, "reloaded once and recovered")
        check("intro-shown" not in ev, "intro not replayed after the recovery reload")
        check(len(navs) == 2, f"exactly one reload ({len(navs)} navigations)")
        check(await page.evaluate("localStorage.getItem('keep-me')") == "yes" and await page.evaluate("localStorage.getItem('br-forged-launch-sound-v1')") == "1", "data and preferences untouched")
        await page.wait_for_timeout(3300)
        groups = await page.evaluate("async()=>{await window.__rw.incidentsIdle();return Object.values((await RWDB.get('kv','incidents'))?.groups||{}).map(g=>g.code)}")
        check("startup.recovered" in groups, "recovery recorded in Detected problems")
        await page.goto(BASE + "/#diagnostics"); await expect(page.get_by_text("Recent launches")).to_be_visible()
        check(await page.locator("details:has-text('Recent launches') tr").count() >= 2, "launch timings listed")
        await ctx.close()

        ctx = await fresh(audio_ok); page = await ctx.new_page(); navs = []
        page.on("framenavigated", lambda f: navs.append(f.url) if f == page.main_frame else None)
        await page.route("**/app.js", lambda r: r.abort())
        await page.goto(BASE + "/")
        await expect(page.get_by_role("alertdialog")).to_be_visible(timeout=10000)
        await expect(page.get_by_text("BeyondRep didn’t finish loading")).to_be_visible()
        await expect(page.get_by_text("Your workouts and settings are safe on this device.")).to_be_visible()
        check(await page.locator(".br-launch").count() == 0, "intro steps aside for the recovery screen")
        await page.wait_for_timeout(2000)
        check(len(navs) == 2, f"no reload loop ({len(navs)} navigations)")
        await page.unroute("**/app.js")
        await page.get_by_role("button", name="Retry", exact=True).click(); await wait_ready(page, 15000)
        check(await page.get_by_role("alertdialog").count() == 0, "Retry recovers once the problem is gone")
        await ctx.close()

        print("App still not ready after 15 s: a Retry screen that can be dismissed")
        ctx = await fresh(audio_ok); page = await ctx.new_page(); release = asyncio.Event()
        await page.route("**/app.js", hold)
        await page.goto(BASE + "/", wait_until="commit")
        await expect(page.get_by_text("BeyondRep is taking longer than usual")).to_be_visible(timeout=17000)
        await expect(page.get_by_role("button", name="Keep waiting")).to_be_visible()
        release.set(); await wait_ready(page)
        check(await page.get_by_role("alertdialog").count() == 0, "screen clears itself when the app arrives")
        await ctx.close()
        await audio_ok.close(); await strict.close()
    print("PASS intro and start-up: timeline, silent launch, missing artwork fallback, reduced motion, Skip, background, hold-until-ready, single bounded recovery, offline, diagnostics.")

asyncio.run(main())
