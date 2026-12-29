"""Finding and editing a workout after it's saved (tester report 2026-12-29: "once he saves a workout, he can't go back
and edit it ... it's also hard to find it to view it and edit"). Workouts lists saved and finished workouts, each with a
visible Edit, also while a workout is in progress. A finished workout opens on one screen where its name, date, notes,
exercises and sets can all change; what isn't touched stays exactly as logged; a bad value saves nothing; records are
recalculated; Undo puts it back; unsaved edits survive the app closing. Synthetic data on this device only."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
READY = "()=>window.__brLaunch?.isReady?.()!==false && !!window.RWMyWorkouts && !!window.__rw?.state.S"
SEED = """async()=>{const day=864e5,at=n=>{const d=new Date(Date.now()-n*day);d.setHours(9,30,0,0);return +d;};
  const set=(id,w,r,x={})=>({id,t:'n',w,u:'lb',r,rpe:'8',min:'',dist:'',done:true,at:at(2),...x});
  const s=(id,n,name,exercises)=>({id,name,start:at(n),end:at(n)+45*60e3,source:'repwright',workoutNote:'',prs:[],exercises,volumeLb:0,setCount:3});
  await RWDB.put('sessions','fin1',s('fin1',2,'Push day',[{uid:'a',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[set('s1','185','8'),set('s2','185','7',{rir:1}),set('s3','225','6')]},
    {uid:'b',exId:'treadmill-run',name:'Treadmill run',kind:'cardio',distanceUnit:'mi',sets:[{id:'c1',t:'n',w:'',u:'',r:'',min:20,dist:'2 mi',hr:'140',done:true}]}]));
  await RWDB.put('sessions','fin2',s('fin2',5,'Leg day',[{uid:'c',exId:'leg-press',name:'Leg press',kind:'strength',sets:[set('l1','300','10')]}]));
  const m=RWMyWorkouts.save(null,{name:'Upper A',note:'',exercises:[{exId:'barbell-bench-press',rest:90,note:'',rows:[{t:'n',w:'100',u:'lb',r:'8'}]}]},{known:()=>true});
  await RWDB.updateMyWorkouts(()=>m.value);}"""


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        await ctx.route("**/*", lambda r: r.abort() if not r.request.url.startswith(BASE + "/") else r.continue_())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        async def go(hash):
            await page.goto(BASE + "/" + hash); await page.wait_for_function(READY, timeout=45000); await page.wait_for_timeout(300)
        async def reopen(hash):
            await page.goto("about:blank"); await go(hash)
        stored = lambda i="fin1": page.evaluate("id=>RWDB.get('sessions',id)", i)
        toast = page.locator(".toast")

        await go("#today")
        await page.evaluate(SEED)

        # 1. Both kinds are on the Workouts tab, each with a button that says Edit.
        await reopen("#workouts")
        await expect(page.locator(".finished-workouts .myw-item")).to_have_count(2)
        await expect(page.locator(".finished-workouts .myw-item").first).to_contain_text("Push day")
        await page.get_by_role("link", name="Edit Upper A").click()
        await expect(page.locator("h1")).to_have_text("Edit workout")
        await page.get_by_role("textbox", name=re.compile("^Reps for set 1 of")).fill("10")
        await page.get_by_role("button", name="Save workout", exact=True).click()
        await page.wait_for_function("()=>location.hash==='#workouts'")
        assert (await page.evaluate("async()=>RWMyWorkouts.ordered(await RWDB.get('kv','myWorkouts'))[0].exercises[0].rows[0].r")) == "10"
        print("  ok Workouts lists saved and finished workouts with Edit; a saved workout edits and saves")

        # 2. A finished workout: change a set, add and remove sets, add and remove exercises, rename, note.
        before = await stored()
        await page.locator(".finished-workouts .myw-item").first.get_by_role("link", name=re.compile("^View Push day")).click()
        await page.locator("#sessionEdit").click()
        await expect(page.locator(".sess-edit .myw-ex")).to_have_count(2)
        ex = page.locator(".sess-edit .myw-ex")
        await page.get_by_role("textbox", name="Weight for set 3 of Barbell bench press").fill("205")
        await ex.first.get_by_role("button", name=re.compile("^Add a set")).click()
        await page.get_by_role("textbox", name="Reps for set 4 of Barbell bench press").fill("5")
        await page.get_by_role("button", name="Remove set 1 of Barbell bench press").click()
        await page.get_by_role("textbox", name=re.compile("^Distance for set 1 of Treadmill")).fill("2.5")
        await page.get_by_label("Workout name").fill("Push day A")
        await page.get_by_label("Workout notes").fill("Felt strong")
        await page.locator('[data-se="addEx"]').click()
        sh = page.locator("#sheet"); await sh.locator("#pickQ").fill("leg press")
        box = sh.locator("#pickSafe")
        if await box.count() and await box.is_checked(): await box.uncheck()
        await sh.locator("[data-pick]").filter(has_text=re.compile("^Leg press", re.I)).first.click(); await sh.locator("#pickDone").click()
        await expect(ex).to_have_count(3)

        # A missing number says which set and saves nothing.
        await page.get_by_role("button", name="Save changes").click()
        await expect(toast.last).to_contain_text(re.compile("Leg press.*set 1.*reps", re.I))
        assert await stored() == before

        # 3. The app closes before saving: the edits are still there.
        await reopen("#editworkout/fin1")
        await expect(page.locator(".sess-edit")).to_contain_text("Picked up where you left off")
        assert await page.get_by_label("Workout name").input_value() == "Push day A"
        assert await page.get_by_role("textbox", name=re.compile("^Distance for set 1 of Treadmill")).input_value() == "2.5"
        await page.get_by_role("textbox", name=re.compile("^Weight for set 1 of Leg press")).fill("270")
        await page.get_by_role("textbox", name=re.compile("^Reps for set 1 of Leg press")).fill("12")
        await page.get_by_role("button", name="Save changes").click()
        await page.wait_for_function("()=>location.hash==='#session/fin1'")
        now = await stored()
        b = now["exercises"][0]["sets"]
        assert [(z["w"], z["r"]) for z in b] == [("185", "7"), ("205", "6"), ("205", "5")], b
        assert b[0] == before["exercises"][0]["sets"][1], "an untouched set stays exactly as logged"
        c = now["exercises"][1]["sets"][0]
        assert c["dist"] == "2.5 mi" and c["min"] == 20 and c["hr"] == "140", c
        assert [(z["w"], z["r"]) for z in now["exercises"][2]["sets"]] == [("270", "12")]
        assert now["name"] == "Push day A" and now["workoutNote"] == "Felt strong" and now["setCount"] == 5
        assert now["volumeLb"] >= 185 * 7 + 205 * 11 and now["start"] == before["start"] and now["end"] == before["end"]
        assert "_t" not in str(now) and "'_d'" not in str(now)
        await expect(page.locator("h1").first).to_have_text("Push day A")
        print("  ok a finished workout's sets, exercises, name and note change; untouched sets stay; closing the app keeps edits")

        # 4. Undo restores it exactly (records are recalculated, so compare what was logged).
        await toast.get_by_role("button", name="Undo").click()
        await expect(page.locator("h1").first).to_have_text("Push day")
        back = await stored()
        assert back["exercises"] == before["exercises"] and back["name"] == before["name"], back
        print("  ok Undo puts the workout back")

        # 5. Moving the date; a future date is refused; removing an exercise; Cancel changes nothing.
        await go("#editworkout/fin2")
        old = await stored("fin2")
        await page.evaluate("()=>{const el=document.querySelector('[data-sw=date]');const d=new Date(Date.now()+3*864e5);el.value=d.toLocaleDateString('en-CA');el.dispatchEvent(new Event('input',{bubbles:true}));}")
        await page.get_by_role("button", name="Save changes").click()
        await expect(toast.last).to_contain_text("future")
        assert await stored("fin2") == old
        want = await page.evaluate("()=>{const el=document.querySelector('[data-sw=date]');const d=new Date(Date.now()-6*864e5);el.value=d.toLocaleDateString('en-CA');el.dispatchEvent(new Event('input',{bubbles:true}));return el.value;}")
        await page.get_by_role("button", name="Save changes").click()
        await page.wait_for_function("()=>location.hash==='#session/fin2'")
        moved = await stored("fin2")
        assert await page.evaluate("t=>new Date(t).toLocaleDateString('en-CA')", moved["start"]) == want
        assert moved["end"] - moved["start"] == old["end"] - old["start"]
        await page.locator("#sessionEdit").click()
        await page.get_by_label("Workout name").fill("Nope")
        await page.get_by_role("button", name="Cancel").click()
        await page.wait_for_function("()=>location.hash==='#session/fin2'")
        assert (await stored("fin2"))["name"] == "Leg day"
        await page.locator("#sessionEdit").click()
        assert await page.get_by_label("Workout name").input_value() == "Leg day"
        print("  ok the date moves with its length kept, a future date is refused, and Cancel changes nothing")

        # 5b. Holds keep the format logging and History use: a plank's own seconds, a wall sit's "30s" (Codex P2 on #1323).
        await page.evaluate("""async()=>{const b=await RWDB.get('sessions','fin2');await RWDB.put('sessions','fin3',{...b,id:'fin3',name:'Core',start:Date.now()-9*864e5,end:Date.now()-9*864e5+6e5,
          exercises:[{uid:'p',exId:'front-plank',name:'Front plank',kind:'time',sets:[{id:'p1',t:'n',w:'',u:'lb',r:'',sec:'40',done:true}]},
            {uid:'w',exId:'wall-sit',name:'Wall sit',kind:'time',sets:[{id:'w1',t:'n',w:'',u:'lb',r:'30s',done:true}]},
            {uid:'c',exId:'farmer-carry',name:'Farmer carry',kind:'carry',sets:[{id:'f1',t:'n',w:'50',u:'lb',r:'40 m',done:true}]}]});}""")
        await reopen("#editworkout/fin3")
        plank, wall = (page.get_by_role("textbox", name=re.compile(f"^Seconds for set 1 of {n}")) for n in ("Front plank", "Wall sit"))
        assert [await plank.input_value(), await wall.input_value()] == ["40", "30"]
        await plank.fill("55"); await wall.fill("45")
        await page.get_by_role("textbox", name=re.compile("^Weight for set 1 of Farmer")).fill("60")
        await page.get_by_role("button", name="Add a set to Wall sit").click()
        await page.get_by_role("button", name="Save changes").click()
        await page.wait_for_function("()=>location.hash==='#session/fin3'")
        core = [[(z.get("sec"), z["r"], z["w"]) for z in e["sets"]] for e in (await stored("fin3"))["exercises"]]
        assert core == [[("55", "", "")], [(None, "45s", ""), (None, "45s", "")], [(None, "40 m", "60")]], core
        await expect(page.locator(".session-detail")).to_contain_text("55 s"); await expect(page.locator(".session-detail")).to_contain_text("45s")

        # 5c. A built workout logged as done records holds as time, not reps.
        await page.evaluate("""async()=>{const m=RWMyWorkouts.save(await RWDB.get('kv','myWorkouts'),{name:'Holds',note:'',exercises:['front-plank','wall-sit'].map(exId=>({exId,rest:60,note:'',rows:[{t:'n',w:'',r:'50'}]}))},{known:()=>true});await RWDB.updateMyWorkouts(()=>m.value);}""")
        await reopen("#workouts"); await page.get_by_role("link", name="Edit Holds").click()
        await expect(page.get_by_role("textbox", name=re.compile("^Seconds for set 1 of Front plank"))).to_have_value("50")
        await page.get_by_role("button", name="Save and log as done").click()
        await page.wait_for_function("()=>location.hash.startsWith('#session/past-')")
        held = await page.evaluate("async()=>(await RWDB.get('sessions',location.hash.slice(9))).exercises.map(e=>[e.exId,e.kind,e.sets[0].sec||e.sets[0].r])")
        assert held == [["front-plank", "time", "50"], ["wall-sit", "time", "50s"]], held
        print("  ok planks, wall sits and carries keep their time and distance format")

        # 6. While training, the saved and finished workouts are still there to view and edit.
        await go("#workouts"); await page.get_by_role("button", name="Start Upper A").click()
        await page.wait_for_function("()=>location.hash==='#train'")
        await go("#workouts")
        await expect(page.get_by_role("link", name="Back to Upper A")).to_be_visible()
        await expect(page.get_by_role("link", name="Edit Upper A")).to_be_visible()
        await expect(page.get_by_role("button", name="Start Upper A")).to_have_count(0)
        await expect(page.locator(".finished-workouts .myw-item")).to_have_count(3)
        assert await page.evaluate("()=>document.documentElement.scrollWidth<=innerWidth")
        print("  ok a workout in progress doesn't hide the list")
        shot = os.environ.get("SHOTS")
        if shot:
            await page.screenshot(path=f"{shot}/training.png")
            await page.evaluate("async()=>{await RWDB.del('kv','active').catch(()=>{});}")
            await go("#editworkout/fin1"); await page.screenshot(path=f"{shot}/edit.png")
            await go("#session/fin1"); await page.screenshot(path=f"{shot}/session.png")
        assert not errors, errors
        await browser.close()
    print("PASS saved and finished workouts are easy to find and fully editable")


if __name__ == "__main__":
    asyncio.run(main())
