"""Chromium end-to-end journey (RW-PG.01-.03, RW-05.04, RW-41.03): start the scheduled workout in one tap, skip the
check-in, log strength and cardio with some values left blank and one exercise untouched, finish, then verify the
saved session, recap, history, Progress milestones and the next-time suggestion. Synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright, expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SEED = """async () => { const dow = new Date().getDay(), day = 86400000;
  await RWDB.put('programs','jp',{id:'jp', name:'Journey plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[{dow, name:'Full body', items:[
    {exId:'barbell-bench-press', kind:'main', sets:2, reps:'6-8', rest:120},
    {exId:'barbell-curl', kind:'acc', sets:2, reps:'10', rest:60},
    {exId:'spin-bike-steady', kind:'cardio', sets:1, reps:'10 min', rest:0}]}]}]});
  const t = Date.now() - 8 * day;
  await RWDB.put('sessions','before',{id:'before', name:'Full body', programId:'jp', start:t, end:t + 40*60e3, setCount:2, volumeLb:2160, source:'repwright', prs:[],
    exercises:[{uid:'b', exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', target:{sets:2, reps:'6-8'},
      sets:[{id:'1', t:'n', w:'135', u:'lb', r:'8', done:true}, {id:'2', t:'n', w:'135', u:'lb', r:'8', done:true}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - (d.getDay() + 6) % 7);
  await RWDB.put('kv','state', {...st, imported:true, activeProgramId:'jp', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true}); }"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(400)
        await page.evaluate(SEED); await page.reload(); await page.wait_for_timeout(700)

        # A client can identify the next action immediately, with preview
        # and the Coach entry point ahead of the supplemental dashboard.
        hero = page.get_by_role("region", name="Next session")
        start = hero.get_by_role("button", name="Start workout: Full body", exact=True)
        await expect(start).to_be_visible()
        assert (await start.bounding_box())["y"] < 500
        await expect(hero.get_by_role("link", name="Preview plan")).to_be_visible()
        # Today answers "what now": no tiles that repeat the tabs or More.
        await expect(page.locator(".today-feature, .today-shortcuts, .quick .qa")).to_have_count(0)
        for width in (320, 390, 430):
            await page.set_viewport_size({"width": width, "height": 844})
            assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            assert (await start.bounding_box())["height"] >= 44
        await page.set_viewport_size({"width": 390, "height": 844})

        # PG.01: one tap starts today's workout; the check-in is optional.
        await page.locator("[data-act=startDay]").first.click()
        await expect(page.locator(".sheet h3")).to_have_text("Quick check-in")
        await page.locator("#rcSkip").click(); await page.wait_for_timeout(400)
        active = await page.evaluate("() => window.__rw.state.ACTIVE")
        await page.goto(BASE + "/#today")
        await page.get_by_role("link", name="Resume workout", exact=True).click()
        await expect(page.locator("[data-act=finishW]").first).to_be_visible()
        assert await page.evaluate("() => window.__rw.state.ACTIVE.id") == active["id"]
        overview = page.get_by_role("region", name="Workout progress")
        await expect(overview.get_by_role("progressbar", name="0 of 5 sets logged")).to_have_attribute("value", "0")
        await expect(page.get_by_role("button", name="Add exercise", exact=True)).to_be_visible()
        await expect(page.locator("#thumbbar").get_by_role("button", name="Log set")).to_be_visible()
        names = [e["name"] for e in active["exercises"]]
        assert names[0] == "Barbell bench press" and len(names) == 3, names
        cardio = next(i for i, e in enumerate(active["exercises"]) if e["kind"] == "cardio")
        curl = next(i for i, e in enumerate(active["exercises"]) if e["exId"] == "barbell-curl")

        await page.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}")
        async def strength(ei, si, w, r):
            await page.locator(f'input[data-ei="{ei}"][data-si="{si}"][data-in="w"]').fill(w)
            await page.locator(f'input[data-ei="{ei}"][data-si="{si}"][data-in="r"]').fill(r)
            await page.locator(f'[data-act=doneSet][data-ei="{ei}"][data-si="{si}"]').click(); await page.wait_for_timeout(200)
            sk = page.get_by_role("button", name="Skip", exact=True)
            if await sk.count(): await sk.first.click(); await page.wait_for_timeout(100)
        # Bench: both sets at a heavier weight; curl untouched; cardio minutes logged with no distance.
        await strength(0, 0, "140", "8"); await strength(0, 1, "140", "7")
        await expect(overview.get_by_role("progressbar", name="2 of 5 sets logged")).to_have_attribute("value", "2")
        await page.locator(f'input[data-ei="{cardio}"][data-si="0"][data-in="min"]').fill("10")
        await page.locator(f'[data-act=doneSet][data-ei="{cardio}"][data-si="0"]').click(); await page.wait_for_timeout(300)
        sk = page.get_by_role("button", name="Skip", exact=True)
        if await sk.count(): await sk.first.click()

        # PG.03: finish; the saved session is exact and missing work is explained.
        await _finish_tap(page, page.locator("[data-act=finishW]").first); await page.wait_for_timeout(1000)
        sess = await page.evaluate("async () => (await RWDB.all('sessions')).map(x => x[1]).find(s => s.id !== 'before')")
        bench = next(e for e in sess["exercises"] if e["exId"] == "barbell-bench-press")
        assert [(s["w"], s["r"]) for s in bench["sets"] if s.get("done")] == [("140", "8"), ("140", "7")], bench["sets"]
        bike = next(e for e in sess["exercises"] if e["kind"] == "cardio")
        assert [s.get("min") for s in bike["sets"] if s.get("done")] == ["10"] and not any(s.get("dist") for s in bike["sets"]), bike["sets"]
        assert "Barbell curl" in sess.get("unloggedExercises", []), sess.get("unloggedExercises")
        assert sess["setCount"] == 3 and sess["volumeLb"] == 140 * 15, (sess["setCount"], sess["volumeLb"])
        assert any(r["exId"] == "barbell-bench-press" and r["text"].startswith("Heaviest yet: 140 lb") for r in sess["prs"]), sess["prs"]
        recap = await page.evaluate("(id) => workoutLogRecap(window.__rw.state.SESS.find(s => s.id === id))", sess["id"])
        assert "No work logged for Barbell curl" in recap and "missed work isn’t added" in recap, recap
        await page.evaluate("() => document.getElementById('sheet')?.remove()")
        assert await page.evaluate("() => !window.__rw.state.ACTIVE")

        # History, session detail, Progress milestones and the shared text agree.
        await page.goto(BASE + "/#history"); await page.wait_for_timeout(300)
        assert await page.get_by_role("link", name="Full body").count() >= 2
        search = page.get_by_role("searchbox", name="Find a workout")
        await search.fill("spin bike")
        await expect(page.locator("#historyMatches")).to_have_text("1 workout found")
        await expect(page.locator("[data-history-day]:visible")).to_have_count(1)
        await search.fill("no matching workout")
        await expect(page.locator("#historyMatches")).to_have_text("No workouts match your search.")
        await search.clear()
        old_day = page.locator("[data-history-day]").last
        share_day = old_day.locator('[data-act="shareDay"]')
        date = await share_day.get_attribute("data-date")
        await share_day.click()
        await expect(page.locator("#shareDayDate")).to_have_value(date)
        text = await page.locator("#shareText").input_value()
        assert "135 lb" in text and "140 lb" not in text, text
        await page.locator("#sheet").get_by_role("button", name="Close", exact=True).click()
        await page.goto(BASE + f"/#session/{sess['id']}"); await page.wait_for_timeout(400)
        detail = await page.locator("main").inner_text()
        assert "140" in detail and "Spin bike" in detail, detail[:500]
        await page.goto(BASE + "/#progress"); await page.wait_for_timeout(400)
        await page.wait_for_function("()=>{const d=document.querySelector('.progress-more');if(d)d.open=true;return !!d}"); ms = await page.locator("section[aria-labelledby=msHd]").inner_text()
        assert "This week: 1 workout," in ms and "Heaviest yet: 140 lb × 8" in ms, ms
        share = await page.evaluate("(id) => sessionText(window.__rw.state.SESS.find(s => s.id === id))", sess["id"])
        assert "140 lb × 8 reps" in share and ("10:00" in share or "10 min" in share), share[:600]

        # Optional future recommendation: today's sets at 8 and 7 reps do not earn an increase yet.
        hint = await page.evaluate("() => window.RWProgression.suggest(window.__rw.state.SESS, 'barbell-bench-press', {sets:2, reps:'6-8'}, 'jp', Date.now())")
        assert hint is None, hint
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: one-tap start, optional check-in, mixed strength/cardio logging with blanks and an untouched exercise; exact saved session, explained recap, record, history, session detail, milestones, share text and a conservative next step")

asyncio.run(main())
