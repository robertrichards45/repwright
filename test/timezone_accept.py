"""Chromium acceptance for time zone / daylight-saving handling (RW-P58.06). Runs the app in America/New_York
across the 2026 spring-forward (Mar 8) and fall-back (Nov 1) changes. Synthetic data, external hosts blocked."""
import asyncio, os, re
from datetime import date
def monday(m, d, now_month):
    return date(2026 if m <= now_month else 2025, m, d).weekday() == 0
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def open_at(browser, when, tz="America/New_York"):
    context = await browser.new_context(viewport={"width": 390, "height": 844}, timezone_id=tz, locale="en-US")
    await context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
    page = await context.new_page(); page.set_default_timeout(8000)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.clock.set_fixed_time(when)
    await page.goto(BASE); await page.wait_for_timeout(500)
    return context, page, errors

async def chart_labels(page, fig):
    await page.goto(BASE + "/#progress"); await page.wait_for_timeout(500)
    return await page.eval_on_selector_all(f"#{fig} .bv", "els => els.map(e => e.title)")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)

        # 1. Spring forward: every weekly chart bar starts on a Monday, and a late-Sunday workout
        #    before the change stays in its own week.
        ctx, page, errors = await open_at(browser, "2026-03-18T12:00:00")
        await page.evaluate("""async () => {
          const t = new Date(2026, 2, 1, 23, 30).getTime();   // Sun Mar 1, 23:30 local (EST)
          await RWDB.put('sessions','tz1',{id:'tz1',name:'Late Sunday',start:t,end:t+30*60e3,setCount:3,volumeLb:100,exercises:[],prs:[]});
          const u = new Date(2026, 2, 8, 23, 30).getTime();   // Sun Mar 8, 23:30 local (EDT, after the change)
          await RWDB.put('sessions','tz2',{id:'tz2',name:'Late Sunday 2',start:u,end:u+30*60e3,setCount:3,volumeLb:100,exercises:[],prs:[]});
        }""")
        await page.reload(); await page.wait_for_timeout(500)
        titles = await chart_labels(page, "consFig")
        assert len(titles) == 12, titles
        for t in titles:
            m, d = map(int, re.match(r"(\d+)/(\d+)", t).groups())
            assert monday(m, d, 3), f"bar label not a Monday: {t} in {titles}"
        counts = {t.split(":")[0]: int(re.search(r": (\d+)", t).group(1)) for t in titles}
        assert counts["2/23"] == 1 and counts["3/2"] == 1 and counts["3/9"] == 0, counts
        assert not errors, errors
        await ctx.close()

        # 2. Weekly check-in range across spring forward ends on Sunday, not Saturday.
        ctx, page, errors = await open_at(browser, "2026-03-04T12:00:00")
        await page.goto(BASE + "/#checkin"); await page.wait_for_timeout(400)
        text = await page.inner_text("main")
        assert re.search(r"Mar 2\s*[–-]\s*Mar 8", text), text[:300]
        await ctx.close()

        # 3. Fall back: labels are still Mondays and the week of the change is one week.
        ctx, page, errors = await open_at(browser, "2026-11-11T12:00:00")
        titles = await chart_labels(page, "volFig")
        labels = [t.split(":")[0] for t in titles]
        for l in labels:
            m, d = map(int, l.split("/"))
            assert monday(m, d, 11), labels
        assert "10/26" in labels and "11/2" in labels and "11/9" in labels, labels
        assert not errors, errors
        await ctx.close()

        # 4. A different zone (UTC+13 and UTC-10) renders Today without errors and with a Monday-based week.
        for tz in ["Pacific/Auckland", "Pacific/Honolulu"]:
            ctx, page, errors = await open_at(browser, "2026-04-05T09:00:00", tz)
            await page.goto(BASE + "/#progress"); await page.wait_for_timeout(400)
            titles = await page.eval_on_selector_all("#consFig .bv", "els => els.map(e => e.title)")
            for t in titles:
                m, d = map(int, re.match(r"(\d+)/(\d+)", t).groups())
                assert monday(m, d, 4), (tz, titles)
            assert not errors, (tz, errors)
            await ctx.close()
        await browser.close()
    print("PASS Chromium: New York spring-forward and fall-back weeks start on Monday, late-Sunday workouts stay in their week, check-in range ends Sunday; Auckland and Honolulu render Monday weeks")

asyncio.run(main())
