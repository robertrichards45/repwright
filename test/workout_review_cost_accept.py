"""No unsolicited AI review; tab and private-feedback changes do not duplicate a workout review."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        events=[]; response_allowed=asyncio.Event(); requested=asyncio.Event()
        response_summary="One set was logged."
        async def route(request):
            url=request.request.url
            if not url.startswith(BASE+"/"): return await request.abort()
            if url.endswith("/api/health"):
                return await request.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if url.endswith("/api/ai"):
                events.append(request.request.post_data_json)
                requested.set()
                await response_allowed.wait()
                return await request.fulfill(json={"json":{"summary":response_summary,"highlights":[],"nextTime":[]}})
            if request.request.method=="POST": return await request.abort()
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
        # Finishing with automatic reviews enabled starts a legitimate mock
        # request. Saving private reflection while that response is pending
        # must not change the training evidence or trigger another request.
        await second.close()
        response_allowed.clear()
        requested.clear()
        response_summary="A completed bench press set was recorded."
        workout_id="fixture-private-review"
        private_note="Private only: my unshared workout reflection"
        await page.goto(BASE+"/#settings")
        await auto.check()
        await expect(auto).to_be_checked()
        await page.evaluate("""async id=>{
          const t=Date.now()-60000;
          await RWDB.put('kv','active',{id,name:'Review with private feedback',start:t,swaps:[],
            exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              sets:[{id:'done',t:'n',w:'65',r:'8',u:'lb',done:true,at:t+30000}]}]});
        }""",workout_id)
        await page.goto(BASE+"/#train")
        await page.reload()
        await page.locator('[data-act="finishW"]').first.click()
        await expect(page.get_by_role("dialog")).to_contain_text("Workout complete")
        await asyncio.wait_for(requested.wait(),timeout=8)
        assert len(events)==2,events
        section=page.get_by_role("region",name="Private workout feedback",exact=True)
        await section.locator('select[name="effort"]').select_option("6")
        await section.locator('textarea[name="note"]').fill(private_note)
        await section.get_by_role("button",name="Save workout feedback",exact=True).click()
        await expect(section.get_by_role("status")).to_have_text("Workout feedback saved.")
        assert len(events)==2,events
        before=await page.evaluate("id=>RWDB.get('sessions',id)",workout_id)
        assert before["coachReview"]["status"]=="pending",before
        assert before["overallFeedback"]=={"version":1,"effort":6,"note":private_note},before
        response_allowed.set()
        await expect(page.get_by_text(response_summary,exact=True)).to_be_visible()
        after=await page.evaluate("id=>RWDB.get('sessions',id)",workout_id)
        assert after["coachReview"]["status"]=="ready" and after["coachReview"]["summary"]==response_summary,after
        assert after["overallFeedback"]==before["overallFeedback"],after
        await page.goto(BASE+"/#session/"+workout_id)
        await page.reload()
        await expect(page.get_by_text(response_summary,exact=True)).to_be_visible()
        await expect(section.locator('textarea[name="note"]')).to_have_value(private_note)
        # The held automatic review above added exactly one request, even
        # after publishing and reloading, never a retry caused by reflection.
        assert len(events)==2,events
        assert all(private_note not in str(event) and "overallFeedback" not in str(event) for event in events),events
        await page.goto(BASE+"/#settings")
        await expect(auto).to_be_checked()
        await browser.close()
    print("PASS Chromium: manual-only review avoids duplicate tab requests; private recap capture preserves one held automatic review without resending.")

asyncio.run(main())
