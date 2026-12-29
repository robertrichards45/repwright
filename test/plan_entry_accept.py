"""Building a new plan is one tap from Plan, Train and Today (rest day or no plan), and Coach's "build me a new plan"
or "I want a new workout plan" opens the Builder without changing the current plan. Train also offers Workout for
today next to Blank workout. Synthetic data, no AI, all non-loopback traffic blocked."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390, "height":844}, service_workers="block")
        async def local(r):
            if not r.request.url.startswith(BASE + "/"): return await r.abort()
            if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True, "ai":False, "passcode":False})
            return await r.continue_()
        await ctx.route("**/*", local)
        page = await ctx.new_page(); page.set_default_timeout(10000); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate("async()=>{const st=(await RWDB.get('kv','state'))||JSON.parse(JSON.stringify(window.__rw.state.S)); st.welcomeDismissed=true; await RWDB.put('kv','state',st);}")
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        # No plan: Today offers Build a plan
        await page.goto(BASE + "/#today")
        await page.locator(".today-work a[href='#build']").click()
        await page.wait_for_function("()=>location.hash==='#build'"); check(True, "Today without a plan: Build a plan opens the Builder")
        # A plan: seed one, then Plan and Train both show New plan
        await page.evaluate("""async()=>{await RWDB.put('programs','pp',{id:'pp',name:'Test plan',weeksTotal:4,blocks:[{name:'A',weeks:[1,2,3,4],days:[{dow:(new Date().getDay()+3)%7,name:'Upper A',items:[{exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:3,reps:'8',load:'',rest:120}]}]}]});
          const st=await RWDB.get('kv','state'); const d=new Date(); d.setDate(d.getDate()-((d.getDay()+6)%7)); Object.assign(st,{imported:true,activeProgramId:'pp',startDate:new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,10)}); await RWDB.put('kv','state',st);}""")
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        before = await page.evaluate("async()=>JSON.stringify(await RWDB.get('programs','pp'))")
        await page.goto(BASE + "/#plan")
        await expect(page.locator(".plan-overview a[href='#build']")).to_have_text("New plan")
        await page.goto(BASE + "/#train")
        await page.locator(".train-tools [data-act='newPlanChoice']").click()
        choice = page.locator("#sheet")
        await expect(choice.locator("a[href='#build']")).to_contain_text("Build it with Coach")
        await expect(choice.locator("a[href='#myplan/new']")).to_contain_text("Build it myself")
        await choice.locator("a[href='#build']").click()
        await page.wait_for_function("()=>location.hash==='#build'")
        await page.goto(BASE + "/#workouts")
        await expect(page.locator(".train-tools [data-act='todayWorkout']")).to_have_text("Workout for today")
        check(True, "Plan shows New plan; Train's New plan offers Coach or build-it-yourself; Workouts offers Workout for today")
        await page.goto(BASE + "/#today")
        await expect(page.locator(".today-work a[href='#build']")).to_have_text("New plan")
        check(True, "Today on a rest day shows New plan")
        for said in ("build me a new plan", "I want a new workout plan"):
            await page.goto(BASE + "/#coach")
            await page.locator("#coachIn").fill(said); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("()=>location.hash==='#build'")
            check(True, f"Coach: “{said}” opens the Builder")
        check(await page.evaluate("async()=>JSON.stringify(await RWDB.get('programs','pp'))") == before, "the current plan is unchanged")
        check(not errors, "no page errors: %s" % errors)
        await browser.close()
        print("PASS New plan is one tap from Today, Train, Plan and Coach")

asyncio.run(main())
