"""Chromium tap-count and route acceptance (RW-22.01-.04). Synthetic data.
Breadth-first search over every visible link from Today gives the fewest taps to each screen."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
LINKS = """() => [...new Set([...document.querySelectorAll('nav.tabs a[href^="#"], main a[href^="#"], header a[href^="#"], header [data-nav]')]
  .filter(a => a.getBoundingClientRect().width && !a.closest('[hidden]'))
  .map(a => (a.getAttribute('href') || a.dataset.nav || '').replace(/^#/, '').split('/')[0]).filter(Boolean))]"""
# Owner 2026-12-28: Workouts (your own workouts) took the Library tab; Library is one tap into More.
TARGETS = {"train": 1, "coach": 1, "history": 2, "checkin": 2, "fuel": 2, "tools": 2, "connect": 2, "library": 2, "workouts": 1, "progress": 1, "plan": 2, "settings": 2, "body": 2}

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(500)
        await page.evaluate("""async () => { const t = Date.now() - 86400000;
          await RWDB.put('sessions','n1',{id:'n1',name:'Upper',start:t,end:t+40*60e3,setCount:1,volumeLb:1080,
            exercises:[{uid:'u',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:1,reps:'8'},sets:[{id:'a',t:'n',w:'135',u:'lb',r:'8',done:true}]}],prs:[]}); }""")
        await page.reload(); await page.wait_for_timeout(500)

        # RW-22.04: starting a workout is one tap from Today.
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Start blank workout", exact=True).click(); await page.wait_for_timeout(300)
        assert await page.evaluate("() => !!window.__rw.state.ACTIVE"), "one tap did not start a workout"
        await page.evaluate("async () => { await RWDB.del('kv','active'); }"); await page.reload(); await page.wait_for_timeout(500)

        # RW-23.01-.03: Today stays uncluttered: with no plan, build shortcuts are offered; repeating the last
        # workout is one tap; there is no filler footer.
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        today = await page.locator("main").inner_text()
        assert "Proposed plan changes: none" not in today
        await page.get_by_role("button", name="Repeat last workout").click(); await page.wait_for_timeout(300)
        assert [e["name"] for e in await page.evaluate("() => window.__rw.state.ACTIVE.exercises")] == ["Barbell bench press"]
        await page.evaluate("async () => { await RWDB.del('kv','active'); }"); await page.reload(); await page.wait_for_timeout(500)

        # RW-22.01: fewest taps from Today to every screen.
        depth, frontier = {"today": 0}, ["today"]
        for d in range(1, 4):
            nxt = []
            for route in frontier:
                await page.goto(BASE + "/#" + route); await page.wait_for_timeout(250)
                for link in await page.evaluate(LINKS):
                    if link not in depth: depth[link] = d; nxt.append(link)
            frontier = nxt
        slow = {k: (depth.get(k), v) for k, v in TARGETS.items() if depth.get(k, 99) > v}
        assert not slow, f"too many taps: {slow}; measured {depth}"

        # RW-22.02: bottom navigation is present on every screen and legacy routes still render.
        for route in ["today","train","plan","progress","history","library","more","settings","profile","tools","fuel","coach","coachmemory",
                      "connect","help","about","body","checkin","camera","fitnesstests","import","pause","share","revisions","session/n1","edit","verdict"]:
            await page.goto(BASE + "/#" + route); await page.wait_for_timeout(250)
            # Five tabs plus Nutrition, which has its own tab while nutrition is on (the default).
            assert await page.locator("nav.tabs a").count() == 6, route
            assert await page.locator('nav.tabs a[href="#fuel"]').count() == 1, route
            text = (await page.locator("main").inner_text()).strip()
            assert len(text) > 20, f"#{route} rendered empty"
        assert not errors, errors
        await browser.close()
    order = sorted(TARGETS, key=lambda k: depth[k])
    print("PASS Chromium 390px: start workout 1 tap; taps from Today — " + ", ".join(f"{k} {depth[k]}" for k in order) + "; 27 routes incl. legacy render with the tab bar")

asyncio.run(main())
