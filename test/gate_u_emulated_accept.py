"""Gate U (docs/testflight-device-acceptance.md), emulated at iPhone Duo sizes. Runs in Chromium locally and in
WebKit (the iOS engine) in CI. It covers what a browser can show; it can't stand in for the physical phone
(Dynamic Island and home-indicator safe areas, system Larger Text, haptics, touch feel, the native shell).
Synthetic athlete, no AI, all non-loopback traffic blocked.

U01 fresh install: welcome, recommended first step, no release notes
U03/U04 active workout markers; a logged set confirms itself (the app's own scroll to the next set is intended)
U06 rotate mid-rest: typed weight and reps survive, timer keeps counting
U13/U14/U16 Duo closed / open / open-upright layouts during a workout
U15 fold and unfold five times mid-workout: no lost set, no lost typing, one rest timer, scroll kept, rail when open
U08 largest app text: no horizontal overflow or clipped dock controls on the main screens
U09 light appearance: active workout readable (text contrast of the key labels)
U10 exercise details: picture or an explicit "no verified demonstration" note"""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ENGINE = os.environ.get("REPWRIGHT_BROWSER", "chromium")
READY = "()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S"
CLOSED, OPEN, UPRIGHT = (466, 678), (890, 626), (626, 890)
SEED = """async () => {
  const dow = new Date().getDay(), I = (exId, ex, sets, reps, load, rest) => ({exId, ex, kind:'main', sets, reps, load, rest});
  await RWDB.put('programs','g',{id:'g', name:'Gate U plan', weeksTotal:4, blocks:[{name:'A', weeks:[1,2,3,4], days:[
    {dow, name:'Upper', items:[I('barbell-bench-press','Barbell bench press',3,'5','205 lb',90), I('dumbbell-lateral-raise','Dumbbell lateral raise',3,'12','20 lb',45)]}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  Object.assign(st, {imported:true, activeProgramId:'g', startDate:new Date().toISOString().slice(0,10), welcomeDismissed:true});
  Object.assign(st.settings, {units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st);
  const now = Date.now();
  await RWDB.put('kv','active',{id:'gu', name:'Upper', start: now - 600e3, swaps: [], restEnd: now + 80e3, restFor: 'Barbell bench press', exercises: [
    {uid:'b1', exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', target:{sets:3, reps:'5', rest:90},
     sets:[{id:'p1',t:'n',w:'205',u:'lb',r:'5',done:true,at:now-20e3},{id:'p2',t:'n',w:'205',u:'lb',r:'',done:false},{id:'p3',t:'n',w:'205',u:'lb',r:'',done:false}]},
    {uid:'b2', exId:'dumbbell-lateral-raise', name:'Dumbbell lateral raise', kind:'strength', target:{sets:3, reps:'12', rest:45},
     sets:[{id:'q1',t:'n',w:'20',u:'lb',r:'',done:false},{id:'q2',t:'n',w:'20',u:'lb',r:'',done:false},{id:'q3',t:'n',w:'20',u:'lb',r:'',done:false}]}]});
}"""

async def context(browser, size, **extra):
    kw = {"is_mobile": True, "has_touch": True}
    ctx = await browser.new_context(viewport={"width": size[0], "height": size[1]}, service_workers="block", **kw, **extra)
    async def lb(r):
        u = r.request.url
        if not u.startswith(BASE + "/"): return await r.abort()
        if u.endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": False, "passcode": False})
        return await r.continue_()
    await ctx.route("**/*", lb)
    page = await ctx.new_page(); page.set_default_timeout(10000)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    return ctx, page, errors

async def seeded(browser, size, settings=None):
    ctx, page, errors = await context(browser, size)
    await page.goto(BASE + "/#today"); await page.wait_for_function(READY)
    await page.evaluate(SEED)
    if settings: await page.evaluate("async s => { const st = await RWDB.get('kv','state'); Object.assign(st.settings, s); await RWDB.put('kv','state', st); }", settings)
    await page.reload(); await page.wait_for_function(READY)
    await page.goto(BASE + "/#train"); await expect(page.locator(".exc-current")).to_be_visible()
    return ctx, page, errors

GEOM = """()=>{const d=document.querySelector('.train-dock')?.getBoundingClientRect(), n=document.querySelector('nav.tabs').getBoundingClientRect();
  return {doc:document.documentElement.scrollWidth, vw:innerWidth, vh:innerHeight, dockLeft:d?.left, dockTop:d?.top, dockH:d?.height,
    rail:n.height>n.width, timers:document.querySelectorAll('#timer').length, y:scrollY,
    blocked:[...document.querySelectorAll('.train-dock button')].filter(x=>x.getBoundingClientRect().height>0).flatMap(x=>{const q=x.getBoundingClientRect();
      return q.height<43.5||q.right>innerWidth+1||q.bottom>innerHeight+1||!x.contains(document.elementFromPoint(q.left+q.width/2,q.top+q.height/2))?[x.textContent.trim()]:[]})}}"""

async def main():
    results = []
    async with async_playwright() as p:
        browser = await (p.webkit.launch() if ENGINE == "webkit" else p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM")))

        # U01 fresh install on the closed Duo
        ctx, page, errors = await context(browser, CLOSED)
        await page.goto(BASE + "/#today"); await page.wait_for_function(READY)
        await expect(page.get_by_role("region", name="Get started")).to_be_visible()
        await expect(page.locator(".fp-welcome .fp-quick > :first-child")).to_contain_text("Coach")
        await expect(page.get_by_role("region", name="What's new in BeyondRep")).to_have_count(0)
        assert not errors, errors; await ctx.close(); results.append("U01 fresh install: welcome, Coach first, no release notes")

        # U03/U04/U13 closed Duo, active workout
        ctx, page, errors = await seeded(browser, CLOSED)
        cur = page.locator(".exc-current")
        await expect(cur.locator("[data-exc-status]")).to_have_text("Now · set 2 of 3 · 1 more after this")
        await expect(cur.locator("tr.set-next")).to_have_count(1)
        g = await page.evaluate(GEOM)
        assert g["doc"] <= g["vw"] + 1 and not g["blocked"] and not g["rail"], ("U13", g)
        await cur.locator('[data-act="doneSet"][aria-pressed="false"]').first.click()
        await expect(page.locator("tr.set-just")).to_have_count(1)
        await expect(page.locator(".exc-current [data-exc-status]")).to_contain_text("last set")
        results.append("U03/U04/U13 closed Duo: current exercise and next set marked, logged set confirms itself, dock reachable")

        # U15 fold and unfold five times with typing in progress and the page scrolled
        reps = page.locator(".exc-current tr.set-next input[data-in]").nth(1)
        await reps.fill("4")
        await page.evaluate("()=>window.scrollTo(0, 120)"); y0 = await page.evaluate("()=>scrollY")
        for i, size in enumerate((OPEN, CLOSED, OPEN, CLOSED, OPEN)):
            await page.set_viewport_size({"width": size[0], "height": size[1]}); await page.wait_for_timeout(350)
            g = await page.evaluate(GEOM)
            assert g["timers"] <= 1, ("U15 duplicate rest timer", i, g)
            assert g["doc"] <= g["vw"] + 1 and not g["blocked"], ("U15 layout", size, g)
            assert g["rail"] == (size == OPEN), ("U15 rail only when open", size, g)
            if size == OPEN: assert g["dockLeft"] > size[0] / 2 and g["dockH"] >= size[1] * .8, ("U14 right-hand dock", g)
        st = await page.evaluate("async()=>{const a=await RWDB.get('kv','active');return a.exercises.map(e=>e.sets.map(z=>[z.done,z.r]))}")
        assert st[0][0] == [True, "5"] and st[0][1][0] is True, ("U15 a logged set was lost", st)
        typed = await page.locator(".exc-current tr.set-next input[data-in]").nth(1).input_value()
        assert typed == "4", f"U15 typed reps lost on fold/unfold ({typed!r})"
        y1 = await page.evaluate("()=>scrollY")
        assert y1 > 0, f"U15 scroll position reset to the top ({y0} -> {y1})"
        assert not errors, errors
        results.append("U14/U15 five fold/unfold cycles: right-hand dock when open, rail only when open, no lost set or typing, one timer, scroll kept")
        await ctx.close()

        # U06 rotate mid-rest on a standard phone: typed values survive, timer keeps counting
        ctx, page, errors = await seeded(browser, (390, 844))
        w = page.locator(".exc-current tr.set-next input[data-in]").first
        await w.fill("210")
        t0 = await page.evaluate("()=>document.querySelector('#timer .t')?.textContent")
        await page.set_viewport_size({"width": 844, "height": 390}); await page.wait_for_timeout(1300)
        g = await page.evaluate(GEOM)
        assert not g["blocked"] and g["dockTop"] >= 390 * .4, ("U06 landscape dock", g)
        t1 = await page.evaluate("()=>document.querySelector('#timer .t')?.textContent")
        await page.set_viewport_size({"width": 390, "height": 844}); await page.wait_for_timeout(300)
        assert await page.locator(".exc-current tr.set-next input[data-in]").first.input_value() == "210", "U06 typed weight lost on rotate"
        assert t0 and t1 and t0 != t1, f"U06 rest timer stopped on rotate ({t0} -> {t1})"
        assert not errors, errors; await ctx.close()
        results.append(f"U06 rotate mid-rest: typed weight kept, timer counting ({t0} → {t1}), workout visible above the dock")

        # U16 open Duo held upright
        ctx, page, errors = await seeded(browser, UPRIGHT)
        g = await page.evaluate(GEOM)
        assert not g["rail"] and g["dockTop"] > UPRIGHT[1] / 2 and not g["blocked"] and g["doc"] <= g["vw"] + 1, ("U16", g)
        await ctx.close(); results.append("U16 open Duo upright: bottom tabs and dock, nothing clipped")

        # U08 largest app text on the closed Duo
        ctx, page, errors = await seeded(browser, CLOSED, {"textSize": "largest"})
        bad = []
        for v in ("today", "train", "plan", "progress", "settings"):
            await page.goto(BASE + "/#" + v); await page.wait_for_timeout(300)
            if await page.evaluate("()=>document.documentElement.scrollWidth > innerWidth + 1"): bad.append(v)
        await page.goto(BASE + "/#train"); await page.wait_for_timeout(300)
        g = await page.evaluate(GEOM)
        assert not bad and not g["blocked"], ("U08", bad, g)
        await ctx.close(); results.append("U08 largest app text: Today, Train, Plan, Progress, Settings fit; dock controls whole")

        # U09 light appearance, active workout labels readable
        ctx, page, errors = await seeded(browser, CLOSED, {"appearance": "light"})
        lows = await page.evaluate("""()=>{const L=c=>{const m=c.match(/[\\d.]+/g).map(Number);const f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4};return .2126*f(m[0])+.7152*f(m[1])+.0722*f(m[2])};
          const bg=el=>{for(let e=el;e;e=e.parentElement){const c=getComputedStyle(e).backgroundColor;if(c&&!/rgba\\(0, 0, 0, 0\\)|transparent/.test(c)&&!/, 0\\)$/.test(c))return c}return 'rgb(255,255,255)'};
          return [...document.querySelectorAll('.exc-current .exc-status, .exc-current .tgt, .exc-current th, .train-dock .tb-info, .train-pct')].flatMap(el=>{
            const a=L(getComputedStyle(el).color),b=L(bg(el));const r=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);return r<4.5?[[el.className,Math.round(r*10)/10]]:[]})}""")
        assert not lows, ("U09 low contrast in light theme", lows)
        await ctx.close(); results.append("U09 light appearance: workout labels meet 4.5:1 contrast")

        # U10 is covered by exercise_art_accept (pictures animate and pause, "Similar movement shown") and the
        # review lock in exercise-art.test.cjs; the "no verified demonstration" note is checked there too.
        results.append("U10 exercise pictures: see exercise_art_accept and the review lock")

        await browser.close()
    for r in results: print("  ok", r)
    print(f"PASS Gate U emulated ({ENGINE}): {len(results)} groups at iPhone Duo sizes")

asyncio.run(main())
