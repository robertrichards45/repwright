"""No unsolicited AI workout review when opted out; a manual review is not doubled across Chromium tabs."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        events=[]; response_allowed=asyncio.Event()
        async def route(request):
            url=request.request.url
            if not url.startswith(BASE+"/"): return await request.abort()
            if url.endswith("/api/health"):
                return await request.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if url.endswith("/api/ai"):
                events.append(request.request.post_data_json)
                await response_allowed.wait()
                return await request.fulfill(json={"json":{"summary":"One set was logged.","highlights":[],"nextTime":[]}})
            return await request.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        await page.goto(BASE+"/#settings")
        await page.get_by_label("Allow AI features to send the needed data to OpenAI").check()
        auto=page.get_by_label("Automatically request AI workout reviews")
        await expect(auto).to_be_checked()
        await auto.uncheck()
        await page.evaluate("""async () => {
          const t=Date.now()-86400000;
          await RWDB.put('sessions','fixture-cost-review',{id:'fixture-cost-review',name:'Synthetic review',start:t,end:t+20000,
            source:'repwright',volumeLb:80,setCount:1,prs:[],coachReview:{status:'pending',provider:'openai'},
            exercises:[{uid:'e',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              sets:[{id:'s',t:'n',w:'10',r:'8',u:'lb',done:true}]}]});
        }""")
        await page.reload()
        await expect(auto).not_to_be_checked()
        await page.goto(BASE+"/#session/fixture-cost-review")
        second=await ctx.new_page()
        await second.goto(BASE+"/#session/fixture-cost-review")
        review=page.get_by_role("button",name="Analyze workout")
        other=second.get_by_role("button",name="Analyze workout")
        await expect(review).to_be_visible()
        await expect(other).to_be_visible()
        assert events==[],events
        await review.click()
        await expect(page.get_by_text("Coach is preparing more feedback",exact=False)).to_be_visible()
        await other.click()
        await second.wait_for_timeout(250)
        assert len(events)==1,events
        response_allowed.set()
        await expect(page.get_by_text("One set was logged.",exact=True)).to_be_visible()
        await page.reload()
        await expect(page.get_by_text("One set was logged.",exact=True)).to_be_visible()
        assert len(events)==1,events
        await browser.close()
    print("PASS Chromium: manual-only review preserves local recap and a second tab cannot duplicate the paid request.")

asyncio.run(main())
