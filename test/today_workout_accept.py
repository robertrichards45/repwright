"""Workout for today (builder directive §18, adaptive daily workout): one session from the time available,
a focus or Auto (from what was trained recently) and how the athlete feels. It fits the chosen time, respects
kept-out exercises, starts only on Start, and never changes the saved plan. Synthetic data, no network."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
GYM = ["bb", "rk", "bn", "db", "cb", "mc", "pb", "lp"]

async def seed(page, hours_ago_lower=None, hours_ago_upper=None, avoid=()):
    await page.evaluate("""async ([lo, up, avoid, gym])=>{const {S}=window.__rw.state;
      Object.assign(S.profile,{goals:['muscle'],experience:'intermediate',daysPerWeek:4,sessionMin:45,equipment:gym,limits:[],avoid:'',noBodyweight:false,activities:[],onlyActivities:false,noWeights:false});
      S.avoidExercises=avoid; await RWDB.put('kv','state',S);
      for (const k of await RWDB.keys('sessions')) await RWDB.del('sessions',k);
      const add=async (id,h,exId,name)=>{const t=Date.now()-h*36e5;await RWDB.put('sessions',id,{id,name,start:t,end:t+3e6,exercises:[{exId,name,kind:'strength',sets:[{id:'a',t:'n',w:'100',u:'lb',r:'8',done:true}]}],prs:[]});};
      if (lo!=null) await add('lo',lo,'back-squat','Back squat');
      if (up!=null) await add('up',up,'barbell-bench-press','Barbell bench press');}""",
      [hours_ago_lower, hours_ago_upper, list(avoid), GYM])
    await page.reload(); await page.wait_for_function("()=>!!window.__rw?.state.S")

async def build(page, minutes=None, focus=None, feeling=None):
    await page.evaluate("""()=>sheet('<button id=twOpen data-act=todayWorkout>Open</button>')"""); await page.locator("#twOpen").click()
    dialog = page.get_by_role("dialog", name="Workout for today")
    if minutes: await dialog.get_by_role("group", name="Time available").get_by_role("button", name=f"{minutes} min", exact=True).click()
    if focus: await page.get_by_role("dialog", name="Workout for today").get_by_role("group", name="Focus").get_by_role("button", name=focus, exact=True).click()
    if feeling: await page.get_by_role("dialog", name="Workout for today").get_by_role("group", name="How you feel").get_by_role("button", name=feeling, exact=True).click()
    await page.get_by_role("button", name="Build my workout").click()
    preview = page.get_by_role("region", name="Today's workout")
    await expect(preview).to_be_visible()
    return preview

async def main():
    errors = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(10000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/"); await page.wait_for_function("()=>!!window.__rw?.state.S")

        # Auto focus follows recent training.
        await seed(page, hours_ago_lower=20)
        preview = await build(page)
        await expect(preview.get_by_role("heading", name="Upper body")).to_be_visible()
        await expect(preview).to_contain_text("Your legs were trained more recently")
        await seed(page, hours_ago_upper=20)
        await expect((await build(page)).get_by_role("heading", name="Lower body")).to_be_visible()
        await seed(page, hours_ago_lower=20, hours_ago_upper=22)
        await expect((await build(page)).get_by_role("heading", name="Conditioning & core")).to_be_visible()
        await seed(page)
        await expect((await build(page)).get_by_role("heading", name="Full body", exact=True)).to_be_visible()

        # Every time option fits; tired lowers the work; kept-out exercises never appear.
        await seed(page, avoid=["barbell-bench-press"])
        for minutes in (10, 15, 20, 30, 45, 60):
            preview = await build(page, minutes=minutes, focus="Upper")
            est = int((await preview.locator(".row.between .small").first.inner_text()).split()[1])
            assert 0 < est <= minutes, (minutes, est)
            assert "Barbell bench press" not in await preview.inner_text()
        preview = await build(page, minutes=30, focus="Full body", feeling="Tired")
        await expect(preview).to_contain_text("Feeling tired: fewer sets")
        assert "2 × " in await preview.inner_text()

        # Where you're training: a saved gym's equipment or bodyweight only, for this workout only.
        await page.evaluate("""async()=>{await RWDB.put('kv','gymProfiles',[{id:'hotel',label:'Hotel gym',equipment:['db','bn']}]);}""")
        preview = await build(page, minutes=30, focus="Full body")
        await page.evaluate("()=>closeSheet()")
        await page.evaluate("""()=>sheet('<button id=twOpen data-act=todayWorkout>Open</button>')"""); await page.locator("#twOpen").click()
        await page.get_by_role("group", name="Where you're training").get_by_role("button", name="Hotel gym").click()
        await page.get_by_role("button", name="Build my workout").click()
        hotel = await page.get_by_role("region", name="Today's workout").inner_text()
        ids = await page.evaluate("()=>[...document.querySelectorAll('.today-preview .builder-ex>span')].map(s=>s.firstChild.textContent.trim())")
        codes = await page.evaluate("(names)=>names.map(n=>RW.EX_RAW.find(r=>r[0]===n)?.[3]||'')", ids)
        assert ids and all(any(set(opt.split('+')) <= {'db','bn','bw',''} for opt in c.split('|')) for c in codes), (ids, codes)
        await page.get_by_role("group", name="Where you're training").get_by_role("button", name="Bodyweight only").click()
        await page.get_by_role("button", name="Build my workout").click()
        names = await page.evaluate("()=>[...document.querySelectorAll('.today-preview .builder-ex>span')].map(s=>s.firstChild.textContent.trim())")
        codes = await page.evaluate("(names)=>names.map(n=>RW.EX_RAW.find(r=>r[0]===n)?.[3]||'')", names)
        assert names and all(any(set(opt.split('+')) <= {'bw',''} for opt in c.split('|')) for c in codes), (names, codes)
        profile_eq = await page.evaluate("async()=>(await RWDB.get('kv','state')).profile.equipment")
        assert "bb" in profile_eq
        await page.get_by_role("group", name="Where you're training").get_by_role("button", name="Usual equipment").click()
        preview = await build(page, minutes=30, focus="Full body", feeling="Tired")
        await expect(preview).to_contain_text("Feeling tired: fewer sets")

        # Starting creates the workout; the saved plan is untouched.
        before = await page.evaluate("async()=>JSON.stringify(await RWDB.all('programs'))")
        names = await preview.locator(".builder-ex>span").evaluate_all("els=>els.map(e=>e.firstChild.textContent.trim())")
        await preview.get_by_role("button", name="Start this workout").click()
        await page.wait_for_function("async()=>!!(await RWDB.get('kv','active'))")
        active = await page.evaluate("async()=>{const a=await RWDB.get('kv','active');return {name:a.name, ex:a.exercises.map(e=>e.name), adaptive:a.adaptive}}")
        assert active["name"] == "Today · Full body" and active["ex"] == names, active
        assert active["adaptive"] == {"focus": "full", "minutes": 30, "feeling": "tired", "where": "usual"}, active
        assert await page.evaluate("async()=>JSON.stringify(await RWDB.all('programs'))") == before
        await page.evaluate("()=>todayWorkoutSheet()")
        await expect(page.get_by_role("dialog", name="Workout for today")).to_have_count(0)
        await browser.close()
    assert not errors, errors
    print("PASS Workout for today: auto focus from recent training, every time fits, tired lowers work, kept-out respected, starts without changing the plan")

asyncio.run(main())
