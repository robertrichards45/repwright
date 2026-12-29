"""Chromium acceptance for dumbbell weight basis (RW-P54.03). Synthetic data, external hosts blocked."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await context.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        async def add(name, pick):
            await page.get_by_role("button", name="Add exercise", exact=True).click()
            await page.locator("#pickSafe").uncheck()
            await page.locator("#pickQ").fill(name)
            await page.locator(f'#pickList [data-pick="{pick}"]').click()
        ids = await page.evaluate("() => RW.EX_RAW.map(r => r[0]).filter(n => ['Dumbbell bench press','Suitcase carry (one dumbbell)','Barbell bench press'].includes(n)).map(n => [n, n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')])")
        ids = dict(ids)
        for n in ["Dumbbell bench press", "Suitcase carry (one dumbbell)", "Barbell bench press"]:
            await add(n, ids[n])
        basis = await page.evaluate("async () => (await window.RWDB.get('kv','active')).exercises.map(e => [e.name, e.loadBasis ?? null])")
        assert basis == [["Dumbbell bench press","each"],["Suitcase carry (one dumbbell)",None],["Barbell bench press",None]], basis
        button = page.locator("[data-act=loadBasis]")
        await expect(button).to_have_count(1)
        await expect(button).to_contain_text("EACH")
        await button.click()
        await expect(page.locator("[data-act=loadBasis]")).to_contain_text("TOTAL")
        assert await page.evaluate("async () => (await window.RWDB.get('kv','state')).loadBasis") == {ids["Dumbbell bench press"]: "total"}
        await page.evaluate("""async () => {
          const state=await RWDB.get("kv","state");
          state.settings.guideQuiet=true;
          await RWDB.put("kv","state",state);
        }""")
        await page.locator("[data-act=loadBasis]").click()   # back to EACH, the default
        await expect(page.locator("[data-act=loadBasis]")).to_contain_text("EACH")
        assert await page.evaluate("async () => (await RWDB.get('kv','state')).settings.guideQuiet") is True

        # A stale workout snapshot cannot change the new workout or the saved preference.
        await page.evaluate("""async () => {
          const workout=await RWDB.get("kv","active"), state=await RWDB.get("kv","state");
          const old=JSON.stringify(workout), uid=workout.exercises[0].uid;
          const changed={...workout,workoutNote:"newer saved workout note"};
          await RWDB.put("kv","active",changed);
          const refusal=await RWDB.changeEmptyExerciseLoadBasis(old,uid,state,()=>true);
          if(refusal.ok||refusal.reason!=="changed"||
             JSON.stringify(await RWDB.get("kv","active"))!==JSON.stringify(changed)||
             JSON.stringify(await RWDB.get("kv","state"))!==JSON.stringify(state))
            throw Error("Stale change affected saved workout or settings");
          await RWDB.put("kv","active",workout);
        }""")
        # Prior results remain visible in the convention actually recorded.
        # A 120 lb total entry must not be copied into today's per-hand field.
        await page.evaluate("""async id => {
          const t=Date.now()-86400000;
          await RWDB.put("sessions","different-basis",{id:"different-basis",start:t,end:t+60000,name:"Prior workout",
            exercises:[{uid:"past-dumbbells",exId:id,kind:"strength",name:"Dumbbell bench press",loadBasis:"total",
              sets:[{id:"past-set",t:"n",done:true,r:"10",w:"120",u:"lb"}]}]});
        }""",ids["Dumbbell bench press"])
        await page.reload()
        const_previous = page.locator('[data-act="copyPrev"][data-ei="0"][data-si="0"]')
        await expect(const_previous).to_contain_text("120 total")
        await expect(const_previous).to_be_disabled()
        await expect(page.locator('[data-in="w"][data-ei="0"][data-si="0"]')).to_have_attribute("placeholder","")

        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideEffort").uncheck()
        await page.locator("#guideStart").click()
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("What did I lift last time?")
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("10 reps, 120 pounds total")
        await page.get_by_role("button",name="End guidance",exact=True).click()
        await page.wait_for_function("""async () =>
            (await RWDB.get("kv","active")).guidanceOff===true &&
            window.__rw.state.ACTIVE.guidanceOff===true""")
        await expect(page.locator("#workoutGuidanceToggle")).to_be_focused()

        # The quick sheet is another starting point for the exact same set.
        # It can reuse comparable history, but never a total as per-hand load.
        async def quick_defaults(expected_weight, expected_reps):
            before = await page.evaluate("()=>RWDB.get('kv','active')")
            await page.get_by_role("button",name="Log set",exact=True).click()
            await expect(page.locator("#quickSet [name=weight]")).to_have_value(expected_weight)
            await expect(page.locator("#quickSet [name=reps]")).to_have_value(expected_reps)
            await page.locator("#quickSet").get_by_role("button",name="Cancel",exact=True).click()
            assert before == await page.evaluate("()=>RWDB.get('kv','active')")

        await quick_defaults("", "10")
        await page.evaluate("""async id => {
          const t=Date.now()-43200000;
          await RWDB.put("sessions","same-basis",{id:"same-basis",start:t,end:t+60000,name:"Later workout",
            exercises:[{uid:"later-dumbbells",exId:id,kind:"strength",name:"Dumbbell bench press",loadBasis:"each",
              sets:[{id:"later-set",t:"n",done:true,r:"7",w:"55",u:"lb"}]}]});
        }""", ids["Dumbbell bench press"])
        await page.reload()
        await quick_defaults("55", "7")

        async def use_active_row(limit=None, draft_weight="", draft_reps=""):
            await page.evaluate("""async ([limit,w,r]) => {
              const workout=await RWDB.get("kv","active"), ex=workout.exercises[0];
              if (limit == null) delete ex.workoutLoadLimit;
              else ex.workoutLoadLimit={weight:limit,unit:"lb"};
              Object.assign(ex.sets[0],{w,r,u:"lb"});
              await RWDB.put("kv","active",workout);
            }""",[limit,draft_weight,draft_reps])
            await page.reload()

        await use_active_row(40)
        await quick_defaults("", "7")
        await use_active_row(40, "35", "9")
        await quick_defaults("35", "9")
        await use_active_row()

        # Changing the label must never silently reinterpret an existing 60 lb
        # per-hand entry as 60 lb total. Test a typed draft and a saved set.
        read_exact = """async () => {
          const [workout,state]=await Promise.all([RWDB.get("kv","active"),RWDB.get("kv","state")]);
          return {workout,preferences:state.loadBasis};
        }"""
        load = page.locator('[data-in="w"][data-ei="0"][data-si="0"]')
        reps = page.locator('[data-in="r"][data-ei="0"][data-si="0"]')
        await load.fill("60")
        await reps.fill("10")
        await reps.blur()
        await page.wait_for_function("""async () => {
          const {sets:[row]}=(await RWDB.get("kv","active")).exercises[0];
          return row.w==="60" && row.r==="10";
        }""")
        draft = await page.evaluate(read_exact)
        await button.click()
        await expect(page.locator(".toast")).to_contain_text("Existing weights didn’t change")
        await expect(button).to_contain_text("EACH",timeout=1500)
        assert await page.evaluate(read_exact) == draft
        await page.locator('[data-act="doneSet"][data-ei="0"][data-si="0"]').click()
        await page.wait_for_function("""async () => {
          const workout=await RWDB.get("kv","active");
          return workout.exercises[0].sets[0].done===true;
        }""")
        saved = await page.evaluate(read_exact)
        await button.click()
        await expect(page.locator(".toast")).to_contain_text("Existing weights didn’t change")
        await expect(button).to_contain_text("EACH",timeout=1500)
        assert await page.evaluate(read_exact) == saved

        # Volume counts both hands on per-hand dumbbell work (owner decision), single for barbell.
        db, bb = ids["Dumbbell bench press"], ids["Barbell bench press"]
        vol = await page.evaluate("""([db, bb]) => [
          strengthVolumeLb([{exId:db, kind:'strength', loadBasis:'each', sets:[{t:'n', w:'60', u:'lb', r:'10', done:true}]}]),
          strengthVolumeLb([{exId:db, kind:'strength', loadBasis:'total', sets:[{t:'n', w:'120', u:'lb', r:'10', done:true}]}]),
          strengthVolumeLb([{exId:bb, kind:'strength', sets:[{t:'n', w:'135', u:'lb', r:'5', done:true}]}]),
          strengthVolumeLb([{exId:db, kind:'strength', sets:[{t:'n', w:'60', u:'lb', r:'10', done:true}]}])]""", [db, bb])
        assert vol == [1200, 1200, 675, 1200], vol
        # One-time recalculation of saved history: old dumbbell sessions double, barbell sessions stay.
        await page.evaluate("""async ([db, bb]) => {
          await window.RWDB.put('sessions','old-db',{id:'old-db',name:'Old DB',start:Date.now()-864e5,end:Date.now()-864e5+3e6,volumeLb:600,
            exercises:[{exId:db,name:'Dumbbell bench press',kind:'strength',sets:[{t:'n',w:'60',u:'lb',r:'10',done:true}]}]});
          await window.RWDB.put('sessions','old-bb',{id:'old-bb',name:'Old BB',start:Date.now()-2*864e5,end:Date.now()-2*864e5+3e6,volumeLb:675,
            exercises:[{exId:bb,name:'Barbell bench press',kind:'strength',sets:[{t:'n',w:'135',u:'lb',r:'5',done:true}]}]});
          const s = await window.RWDB.get('kv','state'); delete s.volumeBasisVersion; await window.RWDB.put('kv','state',s); }""", [db, bb])
        await page.reload(); await page.wait_for_timeout(1200)
        got = await page.evaluate("async () => [(await window.RWDB.get('sessions','old-db')).volumeLb, (await window.RWDB.get('sessions','old-bb')).volumeLb, (await window.RWDB.get('kv','state')).volumeBasisVersion, (await window.RWDB.get('sessions','old-db')).exercises[0].sets[0].w]")
        assert got == [1200, 675, 1, '60'], got
        assert await page.evaluate("""async () => {
          const exercise=(await RWDB.get("kv","active")).exercises[0];
          return exercise.loadBasis==="each"&&exercise.sets[0].w==="60"&&exercise.sets[0].done;
        }""")
        await page.reload(); await page.wait_for_timeout(800)
        assert await page.evaluate("async () => (await window.RWDB.get('sessions','old-db')).volumeLb") == 1200, "recalculation runs once"
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: dumbbell exercises show EACH, single-dumbbell and barbell do not, toggle to TOTAL is saved; volume counts both hands; history recalculated once")
asyncio.run(main())
