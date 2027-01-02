"""Browser acceptance for the local V2.1 candidate. Use a fresh local origin with test data."""
import asyncio
import os

from playwright.async_api import async_playwright, expect


BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")


async def submit(page, text):
    await page.get_by_role("button", name="Type check-in", exact=True).click()
    await page.locator("#guideInput").fill(text)
    await page.locator("#guideForm").get_by_role("button", name="Send").click()


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            executable_path=CHROMIUM,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        async def local_only(route):
            if route.request.url.startswith(BASE + "/"):
                await route.continue_()
            else:
                await route.abort()

        await context.route("**/*",local_only)
        page = await context.new_page()
        page.set_default_timeout(8000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.goto(BASE)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Spin bike")
        await page.locator('#pickList [data-pick="spin-bike-steady"]').click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        # Questions are off by default. This journey explicitly exercises mid-workout feedback.
        await expect(page.locator("#guideEffort")).not_to_be_checked()
        await expect(page.locator("#guideEachSetFeedback")).not_to_be_checked()
        await page.locator("#guideEffort").check()
        await page.locator("#guideStart").click()
        async def coach_turn(words):
            await page.locator("#liveCoachText").fill(words)
            await page.locator("#liveCoachSend").click()

        # Phase cards have their own table rows; count only working exercise sets.
        work_rows = '.exc[id^="ex-"] tbody tr'
        panel_requests = []
        page.on("request", lambda request: panel_requests.append(request.url)
                if request.url.startswith(BASE + "/api/") and request.method == "POST" else None)
        for width in (320, 390, 430):
            await page.set_viewport_size({"width": width, "height": 844})
            button = page.locator("#thumbbar").get_by_role("button", name="Talk to Coach", exact=True)
            await expect(button).to_be_visible()
            assert (await button.bounding_box())["height"] >= 44
            assert await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
        await page.locator("#thumbbar").get_by_role("button",name="Talk to Coach",exact=True).click()
        await coach_turn("Why should I flatten my back?")
        await expect(page.locator("#liveCoachStatus")).to_contain_text("General questions need an internet connection")
        await coach_turn("I did ten minutes")
        await expect(page.locator("#liveCoachStatus")).to_contain_text("10 minutes")
        await expect(page.locator(work_rows + ".done")).to_have_count(0)
        await page.locator("#liveCoachCancel").click()
        await expect(page.locator("#liveCoachPending")).to_be_hidden()
        await expect(page.locator(work_rows + ".done")).to_have_count(0)
        await coach_turn("I did ten minutes")
        await page.locator("#liveCoachConfirm").click()
        await expect(page.locator("#liveCoachPending")).to_be_hidden()
        await expect(page.locator(work_rows + ".done")).to_have_count(1)
        assert not panel_requests, panel_requests
        await page.locator("#liveCoachClose").click()
        await expect(page.locator("#guidedStatus")).to_be_visible()
        await expect(page.locator('input[data-in="min"]').first).to_have_value("10")
        await page.reload()
        await expect(page.locator(work_rows + ".done")).to_have_count(1)

        await submit(page, "add another set")
        second = await context.new_page()
        await second.goto(BASE + "/#train")
        await second.locator('input[data-in="dist"]').first.fill("1.25")
        await second.wait_for_function("""async () => {
          const active = await window.RWDB.get('kv','active');
          return active?.exercises[0]?.sets[0]?.dist === '1.25';
        }""")
        await page.locator('[data-act="guideConfirm"]').click()
        await expect(page.locator("#guidedStatus")).to_contain_text("changed")
        await expect(page.locator(work_rows)).to_have_count(3)
        await page.reload()
        await expect(page.locator('input[data-in="dist"]').first).to_have_value("1.25")
        await second.close()

        await submit(page, "undo my last set")
        await page.locator('[data-act="guideConfirm"]').click()
        await expect(page.locator(work_rows + ".done")).to_have_count(0)
        await page.reload()
        await expect(page.locator(work_rows + ".done")).to_have_count(0)

        await submit(page,"I did ten minutes")
        await page.locator('[data-act="guideConfirm"]').click()
        await expect(page.locator(work_rows + ".done")).to_have_count(1)
        remaining = await page.locator(work_rows + ":not(.done)").count()
        assert remaining > 0
        for index in range(remaining):
            if await page.locator('#timer [data-d="skip"]').is_visible():
                await page.locator('#timer [data-d="skip"]').click()
            await page.locator("#thumbbar").get_by_role("button",name="Talk to Coach",exact=True).click()
            await coach_turn("I did ten minutes")
            await expect(page.locator("#liveCoachStatus")).to_contain_text("10 minutes")
            await page.locator("#liveCoachConfirm").click()
            await expect(page.locator(work_rows + ".done")).to_have_count(index + 2)
            if index == remaining - 1:
                await expect(page.locator("#liveCoachFeedbackQuestion")).to_contain_text("How did that exercise feel overall?")
                await expect(page.locator("#liveCoachFeedbackQuestion")).to_contain_text("Overall exercise feedback")
                await page.locator("#liveCoachFeedbackText").fill("It felt too hard")
                await page.get_by_role("button",name="Save feedback",exact=True).click()
                await expect(page.locator("#liveCoachStatus")).to_contain_text("I saved how that felt")
                await expect(page.locator("#liveCoachFeedback")).to_be_hidden()
            await page.locator("#liveCoachClose").click()
        await page.wait_for_function("""async () => {
          const active = await window.RWDB.get('kv','active');
          return active?.exercises[0]?.feedback?.effort === 'hard';
        }""")
        await page.get_by_role("button",name="Edit feedback",exact=True).click()
        await page.get_by_role("button",name="Tell the coach",exact=True).click()
        await page.get_by_role("button",name="Talk to Coach",exact=True).click()
        await expect(page.locator("#liveCoachFeedbackQuestion")).to_contain_text("How did that exercise feel overall?")
        second = await context.new_page()
        await second.goto(BASE + "/#train")
        await second.locator('input[data-in="hr"]').first.fill("156")
        await second.wait_for_function("""async () => {
          const active = await window.RWDB.get('kv','active');
          return active?.exercises[0]?.sets[0]?.hr === '156';
        }""")
        await page.locator("#liveCoachFeedbackText").fill("It felt easy.")
        await page.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Your answer wasn’t saved")
        await page.locator("#liveCoachClose").click()
        await page.reload()
        await expect(page.locator('input[data-in="hr"]').first).to_have_value("156")
        assert await page.evaluate("""async () => {
          const active = await window.RWDB.get('kv','active');
          return active?.exercises[0]?.feedback?.effort === 'hard';
        }""")
        await second.close()
        await submit(page,"finish my workout")
        await page.locator('[data-act="guideConfirm"]').click()
        await expect(page.get_by_role("heading",name="Workout complete")).to_be_visible()
        await expect(page.locator("[data-workout-review]")).to_contain_text(f"You logged {remaining + 1} cardio entries")
        assert not panel_requests, panel_requests
        await page.goto(BASE + "/#history")
        await expect(page.get_by_text("Workout",exact=True)).to_be_visible()
        scans = 0
        async def mock_ai(route):
            nonlocal scans
            scans += 1
            date = ("2026-12-03","2026-12-04")[scans - 1]
            await route.fulfill(json={"json":{"sections":[{"section":1,"workouts":[{
                "name":"Bike workout " + str(scans), "date":date,
                "exercises":[{"name":"Spin bike — steady","kind":"cardio","sets":[{"min":20}]}]
            }]}]}})

        await context.route("**/api/health",lambda route: route.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False}))
        await context.route("**/api/ai",mock_ai)
        await page.reload()
        await page.get_by_role("button", name="Add past workout", exact=True).click()
        await expect(page.locator("#pastImage")).to_have_attribute("multiple", "")
        def picture(name, color):
            return {"name":name,"mimeType":"image/svg+xml","buffer":(
                f'<svg xmlns="http://www.w3.org/2000/svg" width="90" height="80">'
                f'<rect width="90" height="80" fill="{color}"/></svg>'
            ).encode()}

        await page.locator("#pastImage").set_input_files([
            picture("one.svg","red"),picture("repeated.svg","red"),picture("two.svg","blue")
        ])
        await page.locator("#cYes").click()
        await expect(page.locator("#pastStatus")).to_contain_text("1 repeated screenshots skipped.")
        await expect(page.locator('input[data-field="date"]').nth(1)).to_have_value("2026-12-04")
        assert scans == 2
        await page.locator("#pastSave").click()
        await expect(page.get_by_text("Bike workout 2",exact=True)).to_be_visible()
        second = await context.new_page()
        await second.goto(BASE + "/#history")
        await expect(second.get_by_text("Bike workout 2",exact=True)).to_be_visible()
        reads = 0

        async def mock_race(route):
            nonlocal reads
            reads += 1
            await route.fulfill(json={"json":{"sections":[{"section":1,"workouts":[{
                "name":"Intervals from screenshot", "date":"2026-12-05",
                "exercises":[{"name":"Spin bike — steady","kind":"cardio","sets":[
                    {"hr":130,"dist":0.3,"interval":{"work":30,"recovery":60}},
                    {"hr":140,"dist":0.6,"interval":{"work":30,"recovery":60}},
                ]}]
            }]}]}})

        await context.unroute("**/api/ai",mock_ai)
        await context.route("**/api/ai",mock_race)
        for tab in (page, second):
            await tab.get_by_role("button", name="Add past workout", exact=True).click()
            await tab.locator("#pastImage").set_input_files(picture("race.svg","green"))
            await expect(tab.locator("#pastStatus")).to_contain_text("Found 1 workout and 1 exercise")
            await tab.locator('[data-ex-index="0"] summary').click()
            await tab.locator('[data-field="distanceMode"]').select_option("cumulative")
            await tab.locator('[data-field="distanceUnit"]').select_option("mi")
        assert reads == 2
        await asyncio.gather(page.locator("#pastSave").click(),second.locator("#pastSave").click())
        for tab in (page,second):
            await expect(tab.locator("#sheet")).to_have_count(0)
        imported = await page.evaluate("""async () => (await window.RWDB.all('sessions'))
          .map(([,session]) => session).filter(session => session.name === 'Intervals from screenshot')""")
        assert len(imported) == 1
        exercise = imported[0]["exercises"][0]
        assert exercise["distanceMode"] == "cumulative" and exercise["distanceUnit"] == "mi"
        assert [entry["dist"] for entry in exercise["sets"]] == ["0.3","0.6"]
        assert [entry["hr"] for entry in exercise["sets"]] == [130,140]
        assert [entry["min"] for entry in exercise["sets"]] == [1.5,1.5]
        await page.reload()
        await page.get_by_role("button", name="Add past workout", exact=True).click()
        await page.locator("#pastImage").set_input_files(picture("renamed.svg","green"))
        await expect(page.locator("#pastStatus")).to_contain_text("already imported")
        assert reads == 2
        await page.locator("#sheet").get_by_role("button",name="Cancel",exact=True).click()

        await context.unroute("**/api/ai",mock_race)
        delayed_started = asyncio.Event()
        release_delayed = asyncio.Event()
        requests = []

        async def mock_review(route):
            prompt = route.request.post_data_json["prompt"]
            requests.append(prompt)
            # One review per log across tabs (cross-tab lock): the tab holding the lock re-reviews the
            # corrected log, so the summary follows the log content, not the tab that asked.
            stale = route.request.frame.page == page and '"lastReading":"0.6 mi"' in prompt
            if route.request.frame.page == page:
                delayed_started.set()
                await release_delayed.wait()
            summary = "Delayed review for the old workout log." if stale else "Review of the corrected workout log."
            await route.fulfill(json={"json":{"summary":summary}})

        async def open_review(tab, title):
            await tab.goto(BASE + "/#history")
            await tab.get_by_role("link",name=title).click()
            await expect(tab.get_by_role("heading",name=title,exact=True)).to_be_visible()

        await context.route("**/api/ai",mock_review)
        for tab in (page,second):
            await open_review(tab,"Intervals from screenshot")
        await page.get_by_role("button",name="Analyze workout").click()
        await asyncio.wait_for(delayed_started.wait(),timeout=8)
        await second.get_by_text("Cardio distance settings",exact=True).click()
        await second.locator('[data-distance-field="distanceUnit"]').select_option("km")
        await second.wait_for_timeout(500)
        assert len(requests) == 1, "the second tab started a duplicate review while one was in flight"
        release_delayed.set()
        await expect(page.locator("[data-workout-review]")).to_contain_text("Review of the corrected workout log.")
        await expect(page.locator("[data-workout-review]")).not_to_contain_text("Delayed review")
        await expect(second.locator("[data-workout-review]")).to_contain_text("Review of the corrected workout log.")
        assert len(requests) == 2
        assert '"lastReading":"0.6 mi"' in requests[0]
        assert '"lastReading":"0.6 km"' in requests[1]

        delayed_started.clear()
        release_delayed.clear()
        for tab in (page,second):
            await open_review(tab,"Bike workout 1")
        await page.get_by_role("button",name="Analyze workout").click()
        await asyncio.wait_for(delayed_started.wait(),timeout=8)
        await second.get_by_role("button",name="Delete",exact=True).click()
        await expect(second.get_by_role("heading",name="History",exact=True)).to_be_visible()
        release_delayed.set()
        await expect(page.get_by_role("heading",name="History",exact=True)).to_be_visible()
        await expect(page.get_by_text("Bike workout 1",exact=True)).to_have_count(0)
        assert len(requests) == 3

        await page.evaluate("""async () => {
          const now = Date.now();
          const exercise = {uid:'next-bike',exId:'elliptical',name:'Elliptical',kind:'cardio',
            target:{sets:1,reps:'20 min',rest:0},sets:[{id:'bike-set',t:'n',min:'',w:'',u:'lb',r:'',dist:'',done:false}]};
          await window.RWDB.put('sessions','previous-bike', {
            id:'previous-bike',name:'Prior ride',start:now-86400000,end:now-85440000,
            exercises:[{...exercise,feedback:{effort:'hard',stoppedEarly:true},
              sets:[{id:'prior-bike-set',t:'n',done:true,min:'16'}]}],source:'repwright',
          });
          await window.RWDB.put('kv','active', {
            id:'next-ride',name:'Next ride',start:now,exercises:[exercise],swaps:[],
          });
        }""")
        await page.goto(BASE + "/#train")
        await page.reload()
        await expect(page.locator("#ex-next-bike .tgt")).to_contain_text("20 min")
        await page.get_by_role("button",name="Review target",exact=True).click()
        await expect(page.locator("#sheet")).to_contain_text("You stopped at 16:00 last time.")
        await expect(page.locator("#ex-next-bike .tgt")).to_contain_text("20 min")
        await second.reload()
        await open_review(second,"Prior ride")
        await second.get_by_role("button",name="Edit feedback",exact=True).click()
        await second.locator('#exerciseFeedbackForm input[name="minutes"]').fill("14")
        await second.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(second.locator("[data-workout-review]")).to_contain_text("Review of the corrected workout log.")
        await page.get_by_role("button",name="Use for this workout",exact=True).click()
        await expect(page.get_by_text("Recent workout feedback changed. Check the latest suggestion.",exact=True)).to_be_visible()
        await expect(page.locator("#ex-next-bike .tgt")).to_contain_text("20 min")
        await page.get_by_role("button",name="Review target",exact=True).click()
        await expect(page.locator("#sheet")).to_contain_text("You stopped at 14:00 last time.")
        await page.get_by_role("button",name="Use for this workout",exact=True).click()
        await expect(page.locator("#ex-next-bike .tgt")).to_contain_text("14 min")
        await page.reload()
        await expect(page.locator("#ex-next-bike .tgt")).to_contain_text("14 min")
        await page.get_by_role("button",name="Undo target change",exact=True).click()
        await expect(page.locator("#ex-next-bike .tgt")).to_contain_text("20 min")
        assert len(requests) == 4

        await page.evaluate("""async () => {
          const now = Date.now(), programId = 'review-plan', exId = 'barbell-bench-press';
          const name = 'Barbell bench press';
          await window.RWDB.put('programs',programId,{id:programId,name:'Weekly review plan',weeksTotal:1,
            blocks:[{name:'Build',weeks:[1],days:[{dow:1,name:'Bench',items:[
              {exId,ex:name,kind:'main',sets:2,reps:'8–12',rest:60,load:'225 lb'},
              {exId:'spin-bike-intervals',ex:'Spin bike — intervals',kind:'cardio',sets:6,reps:'30 seconds hard',rest:60},
            ]}]}]});
          const state = await window.RWDB.get('kv','state');
          await window.RWDB.put('kv','state',{...state,activeProgramId:programId,
            profile:{...state.profile,equipment:['bb','bn','rk','bk']},
            startDate:new Date(now - new Date(now).getTimezoneOffset()*60000).toISOString().slice(0,10)});
          for (const day of [1,4]) {
            const id = 'weekly-' + day, start = now-day*86400000;
            await window.RWDB.put('sessions',id,{id,programId,wk:1,dow:1,name:'Weekly bench ' + day,start,end:start+3600000,
              exercises:[{uid:id,exId,name,kind:'strength',sets:Array.from({length:2},(_,i)=>({
                id:id+'-'+i,t:'n',done:true,w:'135',u:'lb',r:'12',rpe:'7',
              }))}],source:'repwright',setCount:2,volumeLb:3240});
          }
        }""")
        await page.goto(BASE + "/#review")
        await page.reload()
        await page.get_by_role("button",name="Review increase",exact=True).click()
        await expect(page.locator('#reviewLoad input')).to_have_value("140")
        await second.reload()
        await open_review(second,"Weekly bench 1")
        await second.get_by_role("button",name="Add feedback",exact=True).click()
        await second.locator('#exerciseFeedbackForm select[name="effort"]').select_option("pain")
        await second.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(second.locator("[data-workout-review]")).to_contain_text("Review of the corrected workout log.")
        await page.get_by_role("button",name="Confirm load",exact=True).click()
        await expect(page.get_by_text("The weekly recommendation changed. Check your latest workout log or plan.",exact=True)).to_be_visible()
        await expect(page.get_by_role("button",name="Review increase",exact=True)).to_have_count(0)
        assert await page.evaluate("""async () => !(await window.RWDB.get('kv','state')).guidedLoads?.['review-plan']?.['barbell-bench-press']""")

        await second.get_by_role("button",name="Edit feedback",exact=True).click()
        await second.locator('#exerciseFeedbackForm select[name="effort"]').select_option("right")
        await second.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(second.locator("[data-workout-review]")).to_contain_text("Review of the corrected workout log.")
        await page.reload()
        await page.get_by_role("button",name="Review increase",exact=True).click()
        await second.evaluate("""async () => {
          const state = await window.RWDB.get('kv','state');
          await window.RWDB.put('kv','state',{...state, settings:{...state.settings,sound:false},
            guidedLoads:{...state.guidedLoads,'other-plan':{row:{weight:100,unit:'lb'}}}});
        }""")
        await page.get_by_role("button",name="Confirm load",exact=True).click()
        await expect(page.get_by_text("Saved 140 lb for future workouts",exact=False)).to_be_visible()
        current = await page.evaluate("""async () => {
          const state = await window.RWDB.get('kv','state');
          return [state.settings.sound,state.guidedLoads['other-plan'].row.weight,state.guidedLoads['review-plan']['barbell-bench-press'].weight];
        }""")
        assert current == [False,100,140]
        await page.get_by_role("button",name="Undo",exact=True).click()
        await expect(page.get_by_role("button",name="Review increase",exact=True)).to_be_visible()

        await page.goto(BASE + "/#plan")
        await page.get_by_role("button",name="Share Weekly review plan",exact=True).click()
        plan_text = await page.locator("#shareText").input_value()
        assert "6 rounds · Work 0:30 (hard) · Recovery 1:00" in plan_text
        assert "225 lb" not in plan_text
        await page.locator("#sheet").get_by_role("button",name="Close",exact=True).click()
        await open_review(page,"Weekly bench 1")
        await page.get_by_role("button",name="Share workout",exact=True).click()
        assert "135 lb × 12 reps" in await page.locator("#shareText").input_value()
        await page.locator("#sheet").get_by_role("button",name="Close",exact=True).click()
        await open_review(page,"Intervals from screenshot")
        await page.get_by_role("button",name="Share workout",exact=True).click()
        workout_text = await page.locator("#shareText").input_value()
        assert "Avg. heart rate 140 bpm" in workout_text
        assert "Final logged cumulative distance: 0.6 km" in workout_text
        assert "Recovery 1:00" in workout_text
        assert not errors, errors
        await browser.close()
        print("PASS Chromium at phone widths 320/390/430: workout and plan share previews, guided feedback, screenshot deduplication and target revalidation")


if __name__ == "__main__":
    asyncio.run(main())
