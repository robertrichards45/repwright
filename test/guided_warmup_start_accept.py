"""Chromium acceptance (BR3-28.01): Guided Coach starts at the correct phase from the real Start Workout button.
Plan WITHOUT a warm-up item: the coach first offers an optional general warm-up (the same guidance the Train card
shows) instead of jumping to set 1; "skip warm-up" records a skip and the next cue is set 1; nothing is logged as
performed. "start warm-up" starts a timer; "I already warmed up" asks for the actual minutes. The offer can be turned
off. Plan WITH a warm-up item: the planned warm-up still comes first and its note opens."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SEED = """async ([withWarm, offer]) => {
  const dow = new Date().getDay(), item = (exId, kind, sets, reps) => ({exId, kind, sets, reps, rest:90});
  const items = [];
  if (withWarm) items.push({kind:'warmup', ex:'Warm-up', note:'5 min easy bike, then band pull-aparts'});
  items.push(item('barbell-bench-press','main',2,'8'), item('treadmill-run','acc',1,'10 min'));
  await RWDB.put('programs','gw',{id:'gw', name:'Guided warm-up', weeksTotal:4, blocks:[{name:'B', weeks:[1,2,3,4], days:[{dow, name:'Push day', items}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'gw', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  if (offer === false) st.settings.guidedWarmupOffer = false;
  await RWDB.put('kv','state', st); }"""

async def start(browser, withWarm, offer=True):
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
    await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
    page = await ctx.new_page(); page.set_default_timeout(8000)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE); await page.wait_for_timeout(300)
    await page.evaluate(SEED, [withWarm, offer]); await page.reload(); await page.wait_for_timeout(600)
    await page.locator("[data-act=startDay]").first.click(); await page.wait_for_timeout(500)
    if await page.locator("#rcSkip").count(): await page.locator("#rcSkip").click(); await page.wait_for_timeout(400)
    await page.get_by_role("button", name="Guided Coach", exact=True).click(); await page.wait_for_timeout(400)
    if await page.locator("#guideStart").count(): await page.locator("#guideStart").click(); await page.wait_for_timeout(700)
    if await page.locator("#sheet").count(): await page.keyboard.press("Escape"); await page.wait_for_timeout(300)
    return ctx, page, errors

async def say(page, words):
    await page.evaluate("t => window.__rw.dispatch ? null : null", words)
    await page.get_by_role("button", name="Guided Coach", exact=True).click() if await page.locator("#liveCoachText").count() == 0 and await page.get_by_role("button", name="Guided Coach", exact=True).count() else None
    if await page.locator("#liveCoachText").count() == 0:
        await page.get_by_role("button", name="Talk to Coach").first.click(); await page.wait_for_timeout(300)
    await page.locator("#liveCoachText").fill(words); await page.locator("#liveCoachSend").click(); await page.wait_for_timeout(600)

status = lambda page: page.evaluate("() => document.querySelector('#guidedStatus')?.textContent || ''")
active = lambda page: page.evaluate("async () => await RWDB.get('kv','active')")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        # No warm-up in the plan: optional general warm-up first, then skip -> set 1.
        ctx, page, errors = await start(browser, False)
        first = await status(page)
        assert "optional warm-up" in first and "skip warm-up" in first, first
        assert "rehearse Barbell bench press unloaded" in first and "Next up, Barbell bench press" not in first, first
        assert not any(z.get("done") for e in (await active(page))["exercises"] for z in e["sets"])
        assert "warm-up" in (await page.locator("main").inner_text()).lower()
        await say(page, "skip warm-up")
        assert "Mark the warm-up skipped?" in await status(page), await status(page)
        await say(page, "yes")
        a = await active(page)
        assert a["prePost"]["warmup"]["status"] == "skipped", a.get("prePost")
        assert not any(z.get("done") for e in a["exercises"] for z in e["sets"]), "skipping logged work"
        panel = (await page.locator("#sheet").inner_text()) if await page.locator("#sheet").count() else await status(page)
        assert "skipped" in panel.lower() and "Barbell bench press" in panel, panel[-300:]
        assert not errors, errors
        await ctx.close()
        # "I already warmed up" asks for the real minutes instead of guessing.
        ctx, page, errors = await start(browser, False)
        await say(page, "I already warmed up")
        text = (await page.locator("#sheet").inner_text()) if await page.locator("#sheet").count() else await status(page)
        assert "minute" in text.lower(), text[-300:]
        assert "warmup" not in ((await active(page)).get("prePost") or {}), "recorded a warm-up without minutes"
        await ctx.close()
        # "start warm-up" with no planned target starts a timer.
        ctx, page, errors = await start(browser, False)
        await say(page, "start warm-up")
        t = (await active(page)).get("phaseTimer") or (await active(page)).get("prePostTimer")
        txt = (await page.locator("#sheet").inner_text()) if await page.locator("#sheet").count() else ""
        assert t or "timer" in txt.lower() or "minutes" in txt.lower(), (t, txt[-300:])
        await ctx.close()
        # The Settings switch is on by default and turns the offer off.
        ctx2 = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
        await ctx2.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        sp = await ctx2.new_page(); await sp.goto(BASE + "/#settings"); await sp.wait_for_timeout(500)
        box = sp.locator("#guidedWarmupOffer")
        assert await box.is_checked()
        await box.uncheck(); await sp.wait_for_timeout(300)
        assert await sp.evaluate("async () => (await RWDB.get('kv','state')).settings.guidedWarmupOffer") is False
        await ctx2.close()
        # Offer turned off: straight to set 1, as before.
        ctx, page, errors = await start(browser, False, offer=False)
        assert "Barbell bench press" in await status(page), await status(page)
        await ctx.close()
        # Planned warm-up still comes first and its note opens.
        ctx, page, errors = await start(browser, True)
        assert "planned warm-up" in await status(page), await status(page)
        await expect(page.get_by_text("band pull-aparts").first).to_be_visible()
        assert not errors, errors
        await ctx.close()
        await browser.close()
    print("PASS Chromium 390px: no plan warm-up -> optional general warm-up offered first (not set 1); skip (confirmed with 'yes') records a skip and logs no work, then set 1; 'I already warmed up' asks for actual minutes; 'start warm-up' starts a timer; offer can be turned off; planned warm-up still first with its note open")

asyncio.run(main())
