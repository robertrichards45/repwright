"""A blank workout can be filled by "Let Coach build today's workout" (Workout for today: focus, time, feeling,
reviewed before anything is added), and Coach's "build me a chest workout for today" opens the same builder with
the focus and time set. Nothing is added or started before the person taps Add or Start; the saved plan never
changes. Synthetic data, no AI, all non-loopback traffic blocked."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
GYM = ["bb", "rk", "bn", "db", "cb", "mc", "pb", "lp"]

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        async def local(r):
            if not r.request.url.startswith(BASE + "/"): return await r.abort()
            if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True, "ai":False, "passcode":False})
            return await r.continue_()
        await ctx.route("**/*", local)
        page = await ctx.new_page(); page.set_default_timeout(10000); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#train"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate("""async (gym)=>{const st=(await RWDB.get('kv','state'))||JSON.parse(JSON.stringify(window.__rw.state.S));
          Object.assign(st,{welcomeDismissed:true}); Object.assign(st.profile,{goals:['muscle'],experience:'intermediate',equipment:gym,limits:[]});
          Object.assign(st.settings,{aiConsent:false,guideAutoStart:false,readinessCheckIn:false,units:"lb"}); await RWDB.put('kv','state',st);}""", GYM)
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE + "/#train")
        # 1. Blank workout → Let Coach build today's workout → Add to this workout
        await page.locator('[data-act="startEmpty"]').first.click()
        await page.wait_for_function("()=>!!window.__rw.state.ACTIVE")
        wid = await page.evaluate("()=>window.__rw.state.ACTIVE.id")
        card = page.locator(".blank-build")
        await expect(card).to_contain_text("Let Coach build today’s workout")
        await card.locator('[data-act="blankBuild"]').click()
        dialog = page.get_by_role("dialog", name="Workout for today")
        await dialog.get_by_role("group", name="Focus").get_by_role("button", name="Upper", exact=True).click()
        await dialog.get_by_role("group", name="Time available").get_by_role("button", name="30 min", exact=True).click()
        await page.get_by_role("button", name="Build my workout").click()
        await expect(page.get_by_role("region", name="Today's workout")).to_be_visible()
        check(await page.evaluate("()=>window.__rw.state.ACTIVE.exercises.length") == 0, "nothing is added before Add")
        # Seed two actual movements from the reviewed draft with saved loads. The
        # capped exercise must be held; an in-range weight should still be prefilled.
        capped, in_range = await page.evaluate("""async gym=>{
          const raw = new Map(RW.EX_RAW.map(([name,,,,pattern])=>[name,pattern]));
          const strength=[...document.querySelectorAll('.today-preview .builder-ex > span')]
            .map(row=>row.firstChild.textContent.trim()).filter(name=>raw.has(name)&&!['cardio','mobility'].includes(raw.get(name)))
            .map(name=>({id:name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')}));
          const [capped,inRange]=strength;
          const state=window.__rw.state.S;
          state.guidedLoads={...state.guidedLoads,__custom__:{
            [capped.id]:{weight:300,unit:'lb'},[inRange.id]:{weight:100,unit:'lb'}}};
          await RWDB.put('kv','gymProfiles',[{id:'home',label:'Home',equipment:gym,
            loadLimits:[capped,inRange].map(ex=>({exerciseId:ex.id,basis:'',weight:250,unit:'lb'}))}]);
          return [capped.id,inRange.id];
        }""", GYM)
        await page.get_by_role("button", name="Add to this workout").click()
        await page.wait_for_function("()=>window.__rw.state.ACTIVE.exercises.length>0")
        active = await page.evaluate("()=>({id:window.__rw.state.ACTIVE.id,n:window.__rw.state.ACTIVE.exercises.length,name:window.__rw.state.ACTIVE.name})")
        check(active["id"] == wid and active["n"] >= 3, "the exercises are added to the same blank workout: %s" % active)
        saved = await page.evaluate("async()=>(await RWDB.get('kv','active'))?.exercises?.length||0")
        check(saved == active["n"], "the filled workout is saved on the device")
        loads=await page.evaluate("""async ids=>{
          const workout=await RWDB.get('kv','active');
          return ids.map(id=>workout.exercises.find(ex=>ex.exId===id).sets
            .filter(set=>set.t==='n').map(set=>set.w));
        }""",[capped,in_range])
        check(loads[0] and all(weight=="" for weight in loads[0]), "over-limit saved weights are held")
        check(loads[1] and all(weight=="100" for weight in loads[1]), "in-range saved weights remain available")
        await expect(page.locator(".blank-build")).to_have_count(0)
        # A workout with exercises can't be refilled.
        await page.evaluate("()=>sheet('<button id=tw data-act=todayWorkout>x</button>')"); await page.locator("#tw").click()
        await expect(page.get_by_role("dialog", name="Workout for today")).to_have_count(0)
        check(True, "a workout that already has exercises isn't replaced")
        await page.evaluate("async()=>{window.__rw.state.ACTIVE=null; await RWDB.del('kv','active');}")
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S&&!window.__rw.state.ACTIVE")
        # 2. Coach: "build me a 30 minute chest workout for today"
        await page.goto(BASE + "/#coach")
        await page.locator("#coachIn").fill("build me a 30 minute chest workout for today"); await page.locator("#coachIn").press("Enter")
        dialog = page.get_by_role("dialog", name="Workout for today")
        await expect(dialog).to_be_visible()
        await expect(dialog.get_by_role("group", name="Muscles").get_by_role("button", name="Chest", exact=True)).to_have_attribute("aria-pressed", "true")
        await expect(dialog.get_by_role("group", name="Time available").get_by_role("button", name="30 min", exact=True)).to_have_attribute("aria-pressed", "true")
        await expect(page.get_by_role("region", name="Today's workout")).to_be_visible()
        check(await page.evaluate("()=>!window.__rw.state.ACTIVE"), "Coach opens the reviewed workout; nothing starts before Start")
        check(not errors, "no page errors: %s" % errors)
        await browser.close()
        print("PASS Blank workout can be filled by Coach's workout for today, and Coach builds one on request")

asyncio.run(main())
