"""An athlete can repair missed check-in notes in History without changing the recorded set."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
        posts = []
        async def route(r):
            if not r.request.url.startswith(BASE + "/"):
                return await r.abort()
            if r.request.method == "POST":
                posts.append(r.request.url)
                return await r.abort()
            return await r.continue_()
        await ctx.route("**/*",route)
        page = await ctx.new_page()
        errors = []
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE)
        await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
        await page.evaluate("""async () => {
          const now=Date.now()-60000;
          await RWDB.put('sessions','repair',{id:'repair',name:'Past session',source:'repwright',
            start:now,end:now+32000,setCount:2,volumeLb:2025,prs:[],
            coachReview:{status:"ready",summary:"Prior saved review."},exercises:[{uid:'bench',
              name:'Bench press',kind:'strength',sets:[{id:'one',t:'n',r:'8',w:'135',u:'lb',done:true},
              {id:'two',t:'n',r:'7',w:'135',u:'lb',done:true}]}]});
        }""")
        await page.goto(BASE + "/#session/repair")
        await page.reload()
        await expect(page.get_by_role("heading",name="Past session")).to_be_visible()
        await page.get_by_text("Log or edit set feedback",exact=True).click()
        edit = page.get_by_role("button",name="Bench press, set 2 feedback")
        await edit.click()
        await expect(page.get_by_role("heading",name="Bench press · Set 2 feedback")).to_be_visible()
        await page.locator("#exerciseFeedbackForm textarea").fill("Too hard after rep six; missed voice check-in")
        await page.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(page.locator("[data-set-feedback]")).to_contain_text("missed voice check-in")
        baseline = await page.evaluate("() => RWDB.get('sessions','repair')")
        assert baseline["exercises"][0]["sets"][1]["feedback"]["effort"] == "hard"
        assert baseline["exercises"][0]["sets"][1]["r"] == "7" and baseline["volumeLb"] == 2025
        assert not baseline["exercises"][0]["sets"][0].get("feedback")
        assert baseline["coachReview"] == {"status":"stale","summary":"Prior saved review."}
        await page.get_by_text("Previous AI review, before feedback was edited",exact=True).click()
        await expect(page.get_by_text("Prior saved review.",exact=True)).to_be_visible()

        # A stale editor cannot overwrite a workout changed by another tab.
        await page.get_by_text("Log or edit set feedback",exact=True).click()
        await edit.click()
        await page.evaluate("""async () => {
          const w=await RWDB.get('sessions','repair');w.exercises[0].sets[0].r='9';
          await RWDB.put('sessions','repair',w);
        }""")
        await page.locator("#exerciseFeedbackForm textarea").fill("This stale draft must not replace the note")
        await page.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(page.get_by_text("The set changed. Your feedback wasn’t saved.",exact=True)).to_be_visible()
        saved = await page.evaluate("() => RWDB.get('sessions','repair')")
        assert saved["exercises"][0]["sets"][0]["r"] == "9"
        assert saved["exercises"][0]["sets"][1]["feedback"] == baseline["exercises"][0]["sets"][1]["feedback"]
        assert not posts, posts
        assert not errors, errors
        await browser.close()
    print("PASS History: repair only the exact recorded set, keep metrics, reject stale edits; no AI requests.")

asyncio.run(main())
