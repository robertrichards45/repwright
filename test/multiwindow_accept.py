"""Chromium acceptance for two open windows of the app (RW-16.03, RW-42.03): no lost sets, no duplicate
sessions, no resurrected workouts, and typing is never clobbered. Synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright, expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
STORED = "async () => { const a = await RWDB.get('kv','active'); return a ? a.exercises.flatMap(e => e.sets.filter(s => s.done).map(s => [e.name, s.w, s.r])) : null; }"

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        errors = []
        a = await ctx.new_page(); b = await ctx.new_page()
        for pg in (a, b):
            pg.set_default_timeout(8000); pg.on("pageerror", lambda e: errors.append(str(e)))
        await a.goto(BASE + "/#today"); await b.goto(BASE + "/#today"); await a.wait_for_timeout(500)

        # Window A starts a workout; window B, already open, picks it up.
        await a.get_by_role("button", name="Start blank workout", exact=True).click()
        for name, slug in [("Barbell bench press", "barbell-bench-press"), ("Barbell curl", "barbell-curl")]:
            await a.get_by_role("button", name="Add exercise", exact=True).click()
            await a.locator("#pickSafe").uncheck(); await a.locator("#pickQ").fill(name)
            await a.locator(f'#pickList [data-pick="{slug}"]').first.click(); await a.wait_for_timeout(150)
            await a.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}"); card=a.locator(".exc").filter(has=a.get_by_role("button",name=name,exact=True))
            for _ in range(2 if slug=="barbell-bench-press" else 1):
                await card.get_by_role("button",name="Add set",exact=True).click()
        await b.wait_for_timeout(500)
        assert await b.evaluate("() => window.__rw.state.ACTIVE?.exercises.length") == 2, "B did not pick up A's workout"

        async def log(pg, ei, si, w, r):
            await pg.goto(BASE + "/#train"); await pg.wait_for_timeout(250)
            await pg.locator(f'input[data-ei="{ei}"][data-si="{si}"][data-in="w"]').fill(w)
            await pg.locator(f'input[data-ei="{ei}"][data-si="{si}"][data-in="r"]').fill(r)
            await pg.locator(f'[data-act=doneSet][data-ei="{ei}"][data-si="{si}"]').click(); await pg.wait_for_timeout(250)
            sk = pg.get_by_role("button", name="Skip", exact=True)
            if await sk.count(): await sk.first.click(); await pg.wait_for_timeout(100)

        # Alternate logging between windows: nothing is lost.
        await log(a, 0, 0, "135", "8")
        await b.wait_for_timeout(400)
        await log(b, 0, 1, "135", "7")
        await a.wait_for_timeout(400)
        await log(a, 1, 0, "60", "10")
        await b.wait_for_timeout(400)
        stored = await a.evaluate(STORED)
        assert sorted(stored) == sorted([["Barbell bench press", "135", "8"], ["Barbell bench press", "135", "7"], ["Barbell curl", "60", "10"]]), stored
        for pg in (a, b):
            assert sorted(await pg.evaluate("() => window.__rw.state.ACTIVE.exercises.flatMap(e => e.sets.filter(s => s.done).map(s => [e.name, s.w, s.r]))")) == sorted(stored)

        # Typing in B is not clobbered by a save in A; B catches up when the person leaves the field.
        await b.goto(BASE + "/#train"); await b.wait_for_timeout(250)
        field = b.locator('input[data-ei="1"][data-si="1"][data-in="w"]')
        await field.click(); await field.type("6")
        await log(a, 0, 2, "135", "6")
        await b.wait_for_timeout(400)
        assert await field.input_value() == "6", "typing was clobbered"
        await b.keyboard.type("5"); await field.blur(); await b.wait_for_timeout(500)
        done = await b.evaluate("() => window.__rw.state.ACTIVE.exercises[0].sets.filter(s => s.done).length")
        assert done == 3, f"B missed A's third set after blur: {done}"

        # A finishes; B sees it and cannot resurrect the workout or create a duplicate session.
        await a.goto(BASE + "/#train"); await a.wait_for_timeout(200)
        await _finish_tap(a, a.locator("[data-act=finishW]").first); await a.wait_for_timeout(900)
        await a.evaluate("() => document.getElementById('sheet')?.remove()")
        await b.wait_for_timeout(600)
        assert await b.evaluate("() => window.__rw.state.ACTIVE") is None, "B still shows a finished workout"
        await b.goto(BASE + "/#train"); await b.wait_for_timeout(300)
        assert await b.locator("[data-act=finishW]").count() == 0
        assert await a.evaluate("async () => (await RWDB.get('kv','active')) ?? null") is None
        sessions = await a.evaluate("async () => (await RWDB.all('sessions')).map(x => x[1])")
        assert len(sessions) == 1, len(sessions)
        assert sum(1 for e in sessions[0]["exercises"] for s in e["sets"] if s.get("done")) == 4
        # Merge rules: both windows' edits to different sets survive; a set removed elsewhere stays removed;
        # the same field edited in both keeps this window's latest value.
        m = await a.evaluate("""() => {
          const base = {id:'w', exercises:[{uid:'e', sets:[{id:'1', r:'8'}, {id:'2', r:''}, {id:'3', r:''}]}]};
          const mine = {id:'w', exercises:[{uid:'e', sets:[{id:'1', r:'8'}, {id:'2', r:'7'}, {id:'3', r:''}]}]};
          const theirs = {id:'w', exercises:[{uid:'e', sets:[{id:'1', r:'9'}, {id:'2', r:''}]}, {uid:'f', sets:[]}]};
          const both = mergeEdits(base, {id:'w', note:'mine'}, {id:'w', note:'theirs'});
          return [mergeEdits(base, mine, theirs), both.note]; }""")
        assert m[0]["exercises"][0]["sets"] == [{"id": "1", "r": "9"}, {"id": "2", "r": "7"}], m
        assert [e["uid"] for e in m[0]["exercises"]] == ["e", "f"] and m[1] == "mine", m

        # Finishing in one window while the other is mid-edit: the edit does not bring the workout back.
        await a.goto(BASE + "/#today"); await a.wait_for_timeout(300)
        await a.get_by_role("button", name="Start blank workout", exact=True).click(); await a.wait_for_timeout(200)
        await a.get_by_role("button", name="Add exercise", exact=True).click()
        await a.locator("#pickSafe").uncheck(); await a.locator("#pickQ").fill("Barbell curl")
        await a.locator('#pickList [data-pick="barbell-curl"]').first.click(); await a.wait_for_timeout(200)
        await a.get_by_role("button",name="Add set",exact=True).click()
        await log(a, 0, 0, "60", "10")
        await b.wait_for_timeout(500); await b.goto(BASE + "/#train"); await b.wait_for_timeout(300)
        field = b.locator('input[data-ei="0"][data-si="1"][data-in="r"]')
        await field.click(); await field.type("9")
        await _finish_tap(a, a.locator("[data-act=finishW]").first); await a.wait_for_timeout(900)
        await a.evaluate("() => document.getElementById('sheet')?.remove()")
        await field.blur(); await b.wait_for_timeout(600)
        unfinished=await a.evaluate("()=>RWDB.get('kv','active')")
        if unfinished:
            # Either Finish wins atomically, or its stale attempt leaves the
            # newer workout in Train with no History entry. Review and retry.
            assert not await a.evaluate("id=>RWDB.get('sessions',id)",unfinished["id"])
            assert unfinished["exercises"][0]["sets"][1]["r"]=="9"
            await a.reload()
            await _finish_tap(a, a.locator("[data-act=finishW]").first)
            await a.wait_for_function("async()=>!(await RWDB.get('kv','active'))")
            await a.evaluate("() => document.getElementById('sheet')?.remove()")
            await b.wait_for_timeout(600)
        assert await a.evaluate("async () => (await RWDB.get('kv','active')) ?? null") is None, "workout resurrected"
        assert await b.evaluate("() => window.__rw.state.ACTIVE") is None
        assert await a.evaluate("async () => (await RWDB.all('sessions')).length") == 2
        # Persist a revision the active screen has not received before Finish.
        await a.goto(BASE + "/#today")
        await a.get_by_role("button",name="Start blank workout",exact=True).click()
        await a.get_by_role("button",name="Add exercise",exact=True).click()
        await a.locator("#pickSafe").uncheck()
        await a.locator("#pickQ").fill("Barbell curl")
        await a.locator('#pickList [data-pick="barbell-curl"]').first.click()
        await log(a,0,0,"60","9")
        # Saving a whole-workout note must not overwrite a simultaneous set
        # update or force the athlete to discard what they were typing.
        await a.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await a.get_by_role("button",name="Workout notes",exact=True).click()
        note_form=a.locator("#workoutNotesForm")
        note=note_form.locator("textarea")
        await note.fill("Warm-up felt smooth")
        await b.evaluate("""async()=>{
          const current=await RWDB.get('kv','active');
          current.exercises[0].sets[0].feedback={effort:'right',note:'Steady last rep'};
          await RWDB.put('kv','active',current);
        }""")
        await expect(note).to_have_value("Warm-up felt smooth")
        await note_form.get_by_role("button",name="Save notes",exact=True).click()
        await expect(note_form).to_have_count(0)
        await expect(a.locator("[data-set-feedback]")).to_contain_text("Steady last rep")
        combined=await a.evaluate("()=>RWDB.get('kv','active')")
        assert combined["workoutNote"]=="Warm-up felt smooth"
        assert combined["exercises"][0]["sets"][0]["feedback"]["note"]=="Steady last rep"

        # A newer edit to the actual note is different: keep it, show an
        # explicit conflict, and leave the stale editor's draft available.
        await a.get_by_role("button",name="Edit workout notes",exact=True).click()
        await note.fill("My overlapping edit")
        await b.evaluate("""async()=>{
          const current=await RWDB.get('kv','active');
          current.workoutNote='Note saved elsewhere';
          await RWDB.put('kv','active',current);
        }""")
        await note_form.get_by_role("button",name="Save notes",exact=True).click()
        await expect(a.get_by_role("status").filter(has_text="Your notes weren’t saved")).to_be_visible()
        await expect(note).to_have_value("My overlapping edit")
        assert await a.evaluate("async()=>(await RWDB.get('kv','active')).workoutNote")=="Note saved elsewhere"
        await note_form.get_by_role("button",name="Cancel",exact=True).click()
        await a.wait_for_function("()=>window.__rw.state.ACTIVE?.workoutNote==='Note saved elsewhere'")
        saved_id=await a.evaluate("""async()=>{
          const current=await RWDB.get('kv','active');
          current.workoutNote='Newer note from the stored workout';
          await RWDB.put('kv','active',current);
          return current.id;
        }""")
        assert await a.evaluate("()=>window.__rw.state.ACTIVE.workoutNote")=="Note saved elsewhere"
        await _finish_tap(a, a.locator("[data-act=finishW]").first)
        await a.wait_for_timeout(500)
        unchanged=await a.evaluate("()=>RWDB.get('kv','active')")
        assert unchanged and unchanged["id"]==saved_id and unchanged["workoutNote"]=="Newer note from the stored workout"
        assert not await a.evaluate("id=>RWDB.get('sessions',id)",saved_id)
        await a.reload()
        await _finish_tap(a, a.locator("[data-act=finishW]").first)
        await a.wait_for_function("async id=>!!(await RWDB.get('sessions',id))",arg=saved_id)
        result=await a.evaluate("id=>RWDB.get('sessions',id)",saved_id)
        assert result["workoutNote"]=="Newer note from the stored workout"
        assert not await a.evaluate("()=>RWDB.get('kv','active')")
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: two windows — a workout started in one appears in the other; alternating sets are all kept; typing is never overwritten and catches up on blur; finishing in one window clears the other with one saved session and no resurrection, even mid-edit; field-level merge keeps both windows' edits")

asyncio.run(main())
