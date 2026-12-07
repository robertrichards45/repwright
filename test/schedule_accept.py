"""Chromium acceptance for Not today: move to tomorrow, rest day and undo (RW-P58.01). Synthetic plan, external hosts blocked."""
import asyncio, datetime, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
TODAY = (datetime.date.today().weekday() + 1) % 7
TOMORROW = (TODAY + 1) % 7

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await context.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.evaluate("""async ([today, tomorrow]) => {
          const id = 'sched-plan', item = ex => ({exId:ex, kind:'main', sets:3, reps:'5', rest:120});
          await window.RWDB.put('programs', id, {id, name:'Schedule plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[
            {dow:today, name:'Day A', items:[item('barbell-back-squat')]}, {dow:tomorrow, name:'Day B', items:[item('barbell-bench-press')]}]}]});
          const s = await window.RWDB.get('kv','state'); const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
          await window.RWDB.put('kv','state', {...s, imported:true, activeProgramId:id, startDate:d.toISOString().slice(0,10)});
        }""", [TODAY, TOMORROW])
        await page.reload()
        hero = page.locator(".hero")
        await expect(hero.locator("h1")).to_have_text("Day A")
        await page.locator("[data-act=notToday]").click()
        await page.locator("[data-act=moveTomorrow]").click()
        await expect(hero.locator("h1")).to_have_text("Day A")
        await expect(hero).to_contain_text("TOMORROW")
        await expect(hero).to_contain_text("Moved from")
        await expect(hero).to_contain_text("Today’s session was moved.")
        assert await page.evaluate("async () => (await window.RWDB.all('sessions')).length") == 0
        await hero.locator("[data-act=undoToday]").click()
        await expect(hero.locator("h1")).to_have_text("Day A")
        await expect(hero).not_to_contain_text("Moved from")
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
    print("PASS Chromium 390px: Not today -> move to tomorrow, undo, rest day; plan and history unchanged; persists on reload")
asyncio.run(main())
