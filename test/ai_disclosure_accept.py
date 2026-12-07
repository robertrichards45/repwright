"""Chromium acceptance: AI-written content is labelled as AI (RW-02.01). Synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#coach"); await page.wait_for_timeout(500)
        text = await page.locator("main").inner_text()
        assert "is an AI coach" in text and "aren’t medical advice" in text, text[:400]
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        today = await page.locator("main").inner_text()
        assert "Listening during workouts" not in today and ("Mic only on when you talk" in today or "Microphone muted" in today), today[-400:]
        await page.goto(BASE + "/#connect"); await page.wait_for_timeout(300)
        assert "Settings → BeyondRep" in await page.locator("main").inner_text()
        await page.evaluate("""async () => { const t = Date.now() - 86400000;
          await RWDB.put('sessions','r1',{id:'r1',name:'Upper',start:t,end:t+40*60e3,setCount:1,volumeLb:1080,source:'repwright',
            exercises:[{uid:'u',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:1,reps:'8'},sets:[{id:'a',t:'n',w:'135',u:'lb',r:'8',done:true}]}],
            prs:[], coachReview:{status:'ready', summary:'Solid bench session.', highlights:['All sets completed'], nextTime:['Keep 135 lb']}}); }""")
        await page.reload(); await page.wait_for_timeout(400)
        await page.goto(BASE + "/#session/r1"); await page.wait_for_timeout(500)
        review = await page.locator("[data-workout-review]").inner_text()
        assert "Solid bench session." in review and "Written by AI from this workout’s log" in review, review
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: Coach page says it is an AI coach and not medical advice; a finished workout review is labelled as written by AI; mic status never claims always-on listening; Alice steps name BeyondRep")
asyncio.run(main())
