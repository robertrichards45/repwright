"""No unsolicited AI review; tab and private-feedback changes do not duplicate a workout review."""
import asyncio
import os
import re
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
                payload=request.request.post_data_json
                events.append(payload)
                requested.set()
                await response_allowed.wait()
                if payload.get("task")=="coach":
                    return await request.fulfill(json={"text":"Cloud fallback is not a factual local workout recap."})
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
        # A normal Coach query is answered from logged evidence even when a
        # cloud provider is available and consent is enabled.
        events.clear()
        local_ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        await local_ctx.route("**/*",route)
        local=await local_ctx.new_page()
        local.set_default_timeout(8000)
        await local.goto(BASE+"/#settings")
        await local.get_by_label("Allow AI features to send the needed data to OpenAI").check()
        await local.get_by_label("Automatically request AI workout reviews").uncheck()
        marker="Unshared whole-workout reflection fixture"
        await local.evaluate("""async note=>{
          const now=Date.now(), h={start:now-1800000,end:now-300000,source:'repwright',volumeLb:1625,setCount:4,prs:[]};
          const bench=(r,id)=>({id,t:'n',w:'125',u:'lb',r:String(r),done:true});
          await RWDB.put('sessions','exact-latest-recap',{...h,id:'exact-latest-recap',name:'Latest finish fixture',
            overallFeedback:{version:1,effort:7,note},exercises:[
              {uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',
                target:{sets:3,reps:'8-10'},sets:[bench(8,'b1'),bench(5,'b2')]},
              {uid:'bike',exId:'stationary-bike',kind:'cardio',name:'Stationary bike',
                target:{sets:1,reps:'12 min'},sets:[{id:'bike-1',t:'n',done:true,min:'8'}],
                feedback:{effort:'hard',stoppedEarly:true,note:'A separate private exercise note'}},
              {uid:'row',exId:'rowing-machine',kind:'cardio',name:'Rowing machine',
                target:{sets:1,reps:'5 min'},sets:[{id:'row-1',t:'n',done:true,min:'5'}]}
            ]});
          // More recently started, but finished earlier; never pick by array
          // order or start time for an explicit request about the last workout.
          await RWDB.put('sessions','earlier-finish-recap',{...h,id:'earlier-finish-recap',
            start:now-700000,end:now-500000,name:'Earlier finish decoy',setCount:1,
            exercises:[{uid:'decoy',exId:'lat-pulldown',name:'Lat pulldown',kind:'strength',sets:[bench(10,'decoy')]}]});
        }""",marker)
        await local.goto(BASE+"/#coach")
        await local.reload()

        async def local_ask(text):
            await local.locator("#coachIn").fill(text)
            await local.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()
            return local.locator("#chat .msg.a").last

        def check_private(text):
            assert marker not in text and "A separate private exercise note" not in text,text
            assert not events,events

        completed=await local_ask("How did I do?")
        await expect(completed).to_contain_text("2 working sets and 2 cardio entries")
        await expect(completed).to_contain_text("On-device answer")
        await expect(completed).to_contain_text("1 set below the 8-rep target minimum")
        await expect(completed).to_contain_text("2 of 3 planned sets logged")
        await expect(completed).to_contain_text("You reported stopping early")
        await expect(completed).to_contain_text(re.compile(r"8:00 logged.*12:00 target.*4:00 short"))
        await expect(completed).to_contain_text("meeting the 5:00 time target")
        recap=await completed.inner_text()
        assert "Stationary bike" in recap and "Earlier finish decoy" not in recap
        check_private(recap)

        await local.evaluate("""async()=>{
          const start=Date.now()-20000;
          await RWDB.put('kv','active',{id:'unfinished-review-fixture',name:'Ongoing workout fixture',start,swaps:[],
            exercises:[{uid:'ongoing',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              target:{sets:2,reps:'8'},sets:[{id:'a',t:'n',w:'95',r:'8',u:'lb',done:true},
                {id:'b',t:'n',done:false,w:'',r:''}]}]});
        }""")
        await local.reload()
        ongoing=await local_ask("How did I do?")
        await expect(ongoing).to_contain_text("in progress")
        await expect(ongoing).to_contain_text("1 working set")
        current=await ongoing.inner_text()
        assert "Latest finish fixture" not in current and "Stationary bike" not in current,current
        check_private(current)
        assert await local.evaluate("async()=>!(await RWDB.get('sessions','unfinished-review-fixture'))")

        explicit=await local_ask("How did my last workout go?")
        await expect(explicit).to_contain_text("Latest finish fixture")
        await expect(explicit).to_contain_text("1 set below the 8-rep target minimum")
        check_private(await explicit.inner_text())
        await expect(local.locator("#chat")).not_to_contain_text(marker)

        # Completion-only is a valid newest record, but cannot be graded
        # from older sets. A latest-finish tie must not pick a record at all.
        await local.evaluate("""async()=>{
          const now=Date.now();
          await RWDB.put('sessions','mark-only-review',{id:'mark-only-review',name:'Mark-only latest fixture',
            start:now-60000,end:now-1000,source:'repwright',completionOnly:true,exercises:[],setCount:0,prs:[]});
        }""")
        marked=await local_ask("How did I do in my last workout?")
        await expect(marked).to_contain_text("Mark-only latest fixture")
        marked_text=await marked.inner_text()
        assert "No working sets or cardio details were logged." in marked_text,marked_text
        assert "8-rep" not in marked_text and "Stationary bike" not in marked_text,marked_text
        check_private(marked_text)
        await local.evaluate("""async()=>{
          const newest=await RWDB.get('sessions','mark-only-review');
          await RWDB.put('sessions','same-finish-review',{...newest,id:'same-finish-review',name:'Tied finish fixture'});
        }""")
        tied=await local_ask("How did my last workout go?")
        await expect(tied).to_contain_text(re.compile(r"(?:two|more than one|multiple) workouts.*(?:same|share|match)",re.I))
        tie_text=await tied.inner_text()
        assert "Mark-only latest fixture" not in tie_text and "Tied finish fixture" not in tie_text,tie_text
        check_private(tie_text)

        # Past Workouts can mark a date done without recording a finish time.
        # Recognize that latest day, but never invent an order within it.
        await local.evaluate("""async()=>{
          for(const [id,s] of await RWDB.all('sessions')){
            const day=new Date(s.start);day.setDate(day.getDate()-2);
            await RWDB.put('sessions',id,{...s,start:+day,end:s.end==null?null:s.end-2*86400000});
          }
          const day=new Date();day.setHours(0,0,0,0);
          await RWDB.put('sessions','date-only-mark',{id:'date-only-mark',name:'Saved day only fixture',
            start:+day,dateOnly:true,source:'past-workout',completionOnly:true,exercises:[],setCount:0,prs:[]});
        }""")
        date_only=await local_ask("How did my last workout go?")
        await expect(date_only).to_contain_text("Saved day only fixture")
        await expect(date_only).to_contain_text("No working sets or cardio details were logged.")
        check_private(await date_only.inner_text())
        await local.evaluate("""async()=>{
          const prior=await RWDB.get('sessions','date-only-mark');
          await RWDB.put('sessions','same-dated-mark',{...prior,id:'same-dated-mark',name:'Unordered date fixture'});
        }""")
        unordered=await local_ask("How did my last workout go?")
        await expect(unordered).to_contain_text("their finish order isn’t recorded")
        assert "Saved day only fixture" not in await unordered.inner_text()
        check_private(await unordered.inner_text())
        await local_ctx.close()
        await browser.close()
    print("PASS Chromium: manual-only review avoids duplicate tab requests; private feedback preserves one held automatic review, and local Coach reports only exact workout evidence.")

asyncio.run(main())
