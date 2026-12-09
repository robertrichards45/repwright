"""Chromium acceptance for readiness check-in, time budget and equipment deferral (RW-P47/P48/P49).
Run against a local server: PORT=3187 node server.js; REPWRIGHT_CHROMIUM=... python test/session_adjust_accept.py
Uses a fresh browser context, synthetic data and blocks every external host."""
import asyncio, datetime, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
DOW = (datetime.date.today().weekday() + 1) % 7

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        async def local_only(route):
            await (route.continue_() if route.request.url.startswith(BASE + "/") else route.abort())
        await context.route("**/*", local_only)
        page = await context.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.evaluate("""async (dow) => {
          const id = 'adj-plan';
          await window.RWDB.put('programs', id, {id, name:'Adjust plan', weeksTotal:1, blocks:[{name:'Build', weeks:[1], days:[{dow, name:'Lower', items:[
            {exId:'barbell-back-squat', kind:'main', sets:4, reps:'5', rest:180},
            {exId:'leg-press', kind:'acc', sets:3, reps:'10', rest:90},
            {exId:'lying-leg-curl', kind:'acc', sets:3, reps:'12', rest:60},
            {exId:'standing-calf-raise', kind:'acc', sets:3, reps:'12', rest:60}]}]}]});
          const s = await window.RWDB.get('kv','state');
          await window.RWDB.put('kv','state', {...s, imported:true, activeProgramId:id, startDate:new Date(Date.now() - new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)});
        }""", DOW)
        await page.reload()

        # 1. Skip leaves the plan untouched.
        await page.locator("[data-act=startDay]").first.click()
        await expect(page.locator(".sheet h3")).to_have_text("Quick check-in")
        await page.locator("#rcSkip").click()
        await expect(page).to_have_url(BASE + "/#train")
        active = await page.evaluate("async () => (await window.RWDB.get('kv','active'))")
        assert [len(e["sets"]) for e in active["exercises"]] == [4, 3, 3, 3], active
        assert "readiness" not in active
        await page.evaluate("async () => { await window.RWDB.del('kv','active'); }")
        await page.goto(BASE + "/#today"); await page.reload()

        # 2. Urgent symptom: no workout starts unless the athlete overrides.
        await page.locator("[data-act=startDay]").first.click()
        await page.locator("#rcText").fill("feeling dizzy and light headed")
        await page.locator("#rcGo").click()
        await expect(page.locator(".sheet h3")).to_have_text("Don’t train today")
        await page.locator("#rdStop").click()
        assert await page.evaluate("async () => !(await window.RWDB.get('kv','active'))")

        # 3. Low readiness applies conservative changes, keeps the main lift, and can be undone.
        await page.locator("[data-act=startDay]").first.click()
        await expect(page.locator("#rcText")).to_have_value("feeling dizzy and light headed")   # today's answers reused
        await page.locator("#rcText").fill("")
        await page.locator("label.chip", has_text="Poor").click()
        await page.locator("label.chip", has_text="Very sore").click()
        await page.locator("#rcGo").click()
        await expect(page.locator(".sheet h3")).to_have_text("Take it easier today")
        await page.locator("#rdUse").click()
        await expect(page).to_have_url(BASE + "/#train")
        active = await page.evaluate("async () => (await window.RWDB.get('kv','active'))")
        assert [len(e["sets"]) for e in active["exercises"]] == [4, 2, 2, 2], active
        assert active["readiness"]["applied"] is True
        assert active["exercises"][1]["plannedValues"]["sets"] == 3
        assert active["exercises"][0]["planned"] == "barbell-back-squat"
        await expect(page.locator("text=Adjusted today")).to_contain_text("Check-in")

        # 4. Typed Coach requests: defer an occupied station, then fit the time budget.
        await page.get_by_role("button", name="Guided Coach", exact=True).click()
        await page.locator("#guideStart").click()
        async def say(words):
            await page.locator("#liveCoachText").fill(words)
            await page.locator("#liveCoachSend").click()
        if await page.locator("#liveCoachText").count() == 0:
            await page.get_by_role("button", name="Talk to Coach").first.click()
        await say("the squat rack is taken")
        await expect(page.locator("#liveCoachStatus")).to_contain_text("to the end")
        await page.locator("#liveCoachConfirm").click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Moved")
        order = await page.evaluate("async () => (await window.RWDB.get('kv','active')).exercises.map(e => e.exId)")
        assert order[-1] == "barbell-back-squat" and order[0] == "leg-press", order
        await say("skip for now")
        await page.locator("#liveCoachConfirm").click()
        await say("I need to leave in fifteen minutes")
        # The existing short-on-time proposal opens for review in place of the Coach panel.
        await expect(page.locator(".sheet h3")).to_contain_text("15 minutes")
        assert await page.evaluate("async () => (await window.RWDB.get('kv','active')).exercises.every(e => !e.skipped)"), "nothing changes before Accept"
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: check-in skip/urgent/ease/undo data, Coach defer, time budget proposal")

asyncio.run(main())
