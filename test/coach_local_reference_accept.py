"""Narrow typed Coach glossary and timer status use local data, not provider advice."""
import asyncio
import os
import re
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,locale="en-US")
        sent=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if any(r.request.url.endswith("/api/"+part) for part in ("ai","voice","guided-voice","live-coach")):
                sent.append(r.request.post_data_json)
                return await r.fulfill(json={"text":"Fixture personalized answer."})
            await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        page.set_default_timeout(8000)
        errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        await page.goto(BASE+"/#coach")
        async def ask(text,want,local=True):
            field=page.locator("#coachIn")
            await field.fill(text)
            await expect(field).to_have_value(text)
            await field.press("Enter")
            reply=page.locator("#chat .msg.a").last
            await expect(reply).to_contain_text(want)
            if local:
                await expect(reply).to_contain_text("On-device answer")
            else:
                await expect(reply).not_to_contain_text("On-device answer")
        await ctx.set_offline(True)
        await page.wait_for_timeout(350)
        await ask("What does RPE stand for?", "RPE means rate of perceived exertion")
        await ask("Define RIR.", "how many more good-form reps")
        await ask("What’s a deload?", "a planned period of easier training")
        await ask("What is a warm up set?", "BeyondRep excludes warm-up sets from strength volume and records")
        await ask("How much rest is left?", "There isn’t an active workout.")
        assert sent==[]
        await ctx.set_offline(False)
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await expect(page.get_by_role("button",name="Add exercise",exact=True)).to_be_visible()
        await page.evaluate("location.hash='coach'")
        await expect(page.locator("#coachIn")).to_be_visible()
        await ctx.set_offline(True)
        await page.wait_for_timeout(350)
        await ask("Rest timer status", "No rest timer is running.")
        await page.locator("#coachIn").fill("Start rest for 30 seconds")
        await page.get_by_role("button",name="Send",exact=True).click()
        await page.get_by_role("button",name="Confirm rest").click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Rest is running")
        before=await page.evaluate("async()=>RWDB.get('kv','active')")
        await ask("How long is left on the rest timer?", re.compile(r"Rest timer: (?:[1-9]|[12][0-9]|30) seconds? remaining"))
        await ask("How long has my workout been running?", re.compile(r"It’s been \d+:\d+ since this workout started, including rest"))
        assert await page.evaluate("async()=>RWDB.get('kv','active')")==before and sent==[]
        await ctx.set_offline(False)
        await page.goto(BASE+"/#settings")
        await page.get_by_label("Allow AI features to send the needed data to OpenAI").check()
        await page.goto(BASE+"/#coach")
        await ask("What does RPE mean for my knees?", "Fixture personalized answer.",local=False)
        assert len(sent)==1 and sent[0]["task"]=="coach" and errors==[]
        await browser.close()
    print("PASS Chromium: exact workout terms and timer readbacks work offline without changing state; personalized questions keep normal Coach routing.")

if __name__=="__main__":
    asyncio.run(main())
