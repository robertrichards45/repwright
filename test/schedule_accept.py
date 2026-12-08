"""Chromium acceptance for Not today: reviewed move to an open day (tomorrow is already planned, so it is not offered), rest day and undo (RW-P58.01, PR #55 reviewed moves). Synthetic plan, external hosts blocked."""
import asyncio, datetime, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
FIXED_NOW = datetime.datetime(2026, 12, 7, 12, tzinfo=datetime.timezone.utc)
TODAY = (FIXED_NOW.date().weekday() + 1) % 7
TOMORROW = (TODAY + 1) % 7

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
        await browser.close()
    print("PASS Chromium 390px: Not today -> reviewed move to the first open day (planned tomorrow not offered), undo, rest day; plan and history unchanged; persists on reload")
asyncio.run(main())
