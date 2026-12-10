"""Chromium acceptance for Not today: reviewed move to an open day (tomorrow is already planned, so it is not offered), rest day and undo (RW-P58.01, PR #55 reviewed moves). Synthetic plan, external hosts blocked."""
import asyncio, datetime, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
FIXED_NOW = datetime.datetime(2026, 12, 7, 12, tzinfo=datetime.timezone.utc)
TODAY = (FIXED_NOW.date().weekday() + 1) % 7
TOMORROW = (TODAY + 1) % 7

async def coach_night_shift_move(browser, mode):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
        timezone_id="UTC",locale="en-US",service_workers="block")
    blocked=[]; errors=[]
    async def route(r):
        url=r.request.url.split("?",1)[0]
        if not url.startswith(BASE+"/") or r.request.method!="GET":
            blocked.append(url)
            return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await ctx.route("**/*",route)
    page=await ctx.new_page()
    page.set_default_timeout(5000)
    page.on("pageerror",lambda err:errors.append(str(err)))
    await page.clock.set_fixed_time("2026-12-09T12:00:00Z" if mode=="daytime" else "2026-12-10T01:30:00Z")
    try:
        await page.goto(BASE+"/#today")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate("""async()=>{
          const s=window.__rw.state.S;
          Object.assign(s.settings,{workoutDayStart:'03:00',aiConsent:false,guideAutoStart:false});
          Object.assign(s,{activeProgramId:'night-shift',startDate:'2026-12-07',dayOverrides:{},missedDismissed:{}});
          delete s.pause;
          await RWDB.put('kv','state',s);
          await RWDB.put('programs','night-shift',{id:'night-shift',name:'Night shift plan',weeksTotal:3,blocks:[
            {name:'Synthetic Wednesday only',weeks:[1,2,3],days:[{dow:3,name:'Wednesday strength session',items:[
              {exId:'barbell-bench-press',kind:'main',sets:3,reps:'8',rest:120}]}]}]});
        }""")
        await page.reload()
        hero=page.locator(".hero")
        await expect(hero.locator("h1")).to_have_text("Wednesday strength session")
        await page.goto(BASE+"/#settings")
        await expect(page.get_by_label("Start of workout day",exact=True)).to_have_value("03:00")
        await page.goto(BASE+"/#today")
        await expect(hero.locator("h1")).to_have_text("Wednesday strength session")
        read=lambda:page.evaluate("""async()=>({
          state:await RWDB.get('kv','state'), plan:await RWDB.get('programs','night-shift'),
          active:await RWDB.get('kv','active')??null, history:await RWDB.all('sessions')})""")
        before=await read()
        await page.locator("[data-act=notToday]").click()
        await page.locator("[data-act=moveTomorrow]").click()
        dialog=page.get_by_role("dialog",name="Move today’s workout?",exact=True)
        selector=dialog.locator("#moveWorkoutDate")
        await expect(selector).to_have_value("2026-12-10")
        assert await read()==before
        await dialog.get_by_role("button",name="Cancel",exact=True).click()
        await page.goto(BASE+"/#coach")
        phrase="Can you reschedule my workout today to tomorrow?" if mode=="tomorrow" else "Move today’s workout to Thursday just once"
        await page.locator("#coachIn").fill(phrase)
        await page.get_by_role("button",name="Send",exact=True).click()
        await expect(dialog).to_contain_text("Wednesday strength session")
        await expect(selector).to_have_value("2026-12-10")
        assert await read()==before
        if mode=="rollover":
            await page.clock.set_fixed_time("2026-12-10T03:00:01Z")
        await dialog.get_by_role("button",name="Move this workout",exact=True).click()
        if mode=="rollover":
            await expect(page.locator(".toast")).to_contain_text("schedule changed")
            assert await read()==before
        else:
            await expect(page.locator(".toast")).to_contain_text("Wednesday strength session moved to Thu, Dec 10")
            after=await read()
            assert after=={**before,"state":{**before["state"],"dayOverrides":{
                "2026-12-09":{"type":"rest","reason":"moved","wk":1,"dow":3,"to":"2026-12-10"},
                "2026-12-10":{"type":"moved","wk":1,"dow":3,"from":"2026-12-09"}},
                "missedDismissed":{"2026-12-07":[3]}}},after
            await page.clock.set_fixed_time("2026-12-10T03:00:01Z")
            await page.goto(BASE+"/#today")
            await page.reload()
            await expect(hero.locator("h1")).to_have_text("Wednesday strength session")
            assert await read()==after
        assert not blocked and not errors,(blocked,errors)
    finally:
        await ctx.close()
    print("PASS exact Coach move on configured workout day:",mode)


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, timezone_id="UTC", locale="en-US")
        await context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await context.new_page(); page.set_default_timeout(8000)
        await page.clock.set_fixed_time(FIXED_NOW)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.evaluate("""async ([today, tomorrow]) => {
          const id = 'sched-plan', item = ex => ({exId:ex, kind:'main', sets:3, reps:'5', rest:120});
          await window.RWDB.put('programs', id, {id, name:'Schedule plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[
            {dow:today, name:'Day A', items:[item('barbell-back-squat')]}, {dow:tomorrow, name:'Day B', items:[item('barbell-bench-press')]}]}]});
          const s = await window.RWDB.get('kv','state'); const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
          await window.RWDB.put('kv','state', {...s, imported:true, activeProgramId:id, startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10)});
        }""", [TODAY, TOMORROW])
        await page.reload()
        hero = page.locator(".hero")
        await expect(hero.locator("h1")).to_have_text("Day A")
        await page.locator("[data-act=notToday]").click()
        await page.locator("[data-act=moveTomorrow]").click()
        sheet = page.locator("#sheet")
        await expect(sheet).to_contain_text("Move today’s workout?")
        tomorrow_iso = (FIXED_NOW.date() + datetime.timedelta(days=1)).isoformat()
        options = await sheet.locator("select option").evaluate_all("o => o.map(x => x.value)")
        assert options and tomorrow_iso not in options, f"an already planned day was offered: {options}"
        await sheet.get_by_role("button", name="Move this workout", exact=True).click()
        moved_to = datetime.date.fromisoformat(options[0])
        await expect(page.locator(".toast")).to_contain_text(f"Day A moved to {moved_to.strftime('%a, %b')} {moved_to.day}")
        await expect(hero.locator("h1")).to_have_text("Day B")
        await expect(hero).to_contain_text("TOMORROW")
        await expect(hero).to_contain_text("Today’s session was moved.")
        assert await page.evaluate("async () => (await window.RWDB.all('sessions')).length") == 0
        await hero.locator("[data-act=undoToday]").click()
        await expect(hero.locator("h1")).to_have_text("Day A")
        await expect(hero).not_to_contain_text("was moved")
        await page.locator("[data-act=notToday]").click()
        await page.locator("[data-act=restToday]").click()
        await expect(hero.locator("h1")).to_have_text("Day B")
        await expect(hero).to_contain_text("Rest day by choice.")
        prog = await page.evaluate("async () => (await window.RWDB.get('programs','sched-plan')).blocks[0].days.map(d => d.dow)")
        assert prog == [TODAY, TOMORROW], prog
        await page.reload()
        await expect(hero.locator("h1")).to_have_text("Day B")
        assert not errors, errors
        for mode in ("named","tomorrow","rollover","daytime"):
            await coach_night_shift_move(browser,mode)
        await browser.close()
    print("PASS Chromium 390px: Not today -> reviewed move to the first open day (planned tomorrow not offered), undo, rest day; plan and history unchanged; persists on reload")
asyncio.run(main())
