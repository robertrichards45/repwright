"""Chromium acceptance: My workouts (build your own workout, like Strong templates). From Train: build a named
workout from the exercise library with sets, weights, reps, a warm-up set and rest; reorder; save; it lists on Train;
Start opens a live workout with exactly those sets filled in; editing renames it; Duplicate and Delete work; a finished
session can be saved as a workout. Synthetic data on this device only; external hosts blocked."""
import asyncio, os, json
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
def ok(label): print("  ok", label)

async def add_exercise(page, query, name, exid):
    await page.get_by_role("button", name="Add exercises").click()
    sh = page.locator("#sheet")
    await sh.locator("#pickQ").fill(query)
    box = sh.locator("#pickSafe")
    if await box.count() and await box.is_checked(): await box.uncheck()
    await sh.locator(f'[data-pick="{exid}"]').click()
    await expect(page.locator(".myw-ex-name", has_text=name)).to_be_visible()

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(**({"executable_path": CHROMIUM} if CHROMIUM else {}))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        await ctx.route("**/*", lambda r: r.abort() if not r.request.url.startswith(BASE + "/") else r.continue_())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#train")
        await page.wait_for_function("()=>window.__brLaunch?.isReady?.()!==false && !!window.RWMyWorkouts", timeout=45000)
        await page.wait_for_timeout(400)
        tabs = page.get_by_role("navigation", name="Ways to train")
        await expect(tabs.get_by_role("link", name="My plan")).to_have_attribute("aria-current", "page")
        await expect(page.locator(".my-workouts")).to_have_count(0)
        await tabs.get_by_role("link", name="My workouts").click()
        await expect(tabs.get_by_role("link", name="My workouts")).to_have_attribute("aria-current", "page")
        await expect(page.locator(".train-schedule")).to_have_count(0)
        ok("Train has two tabs: My plan and My workouts")
        mine = page.locator(".my-workouts")
        await expect(mine).to_contain_text("Build your own workout once")
        await mine.get_by_role("link", name="New workout").click()
        await expect(page.get_by_role("heading", name="New workout")).to_be_visible()
        await page.get_by_label("Workout name").fill("Push Day")
        await add_exercise(page, "bench press", "Barbell bench press", "barbell-bench-press")
        await add_exercise(page, "lateral raise", "Dumbbell lateral raise", "dumbbell-lateral-raise")
        ok("built a workout from the library")

        bench = page.locator(".myw-ex").filter(has=page.locator(".myw-ex-name", has_text="Barbell bench press"))
        await bench.get_by_label("Weight for set 1 of Barbell bench press").fill("135")
        await bench.get_by_label("Reps for set 1 of Barbell bench press").fill("10")
        await bench.get_by_role("button", name="Set 1: working set, tap for a warm-up set").click()
        await bench.get_by_label("Weight for set 2 of Barbell bench press").fill("185")
        await bench.get_by_label("Reps for set 2 of Barbell bench press").fill("8")
        await bench.get_by_role("button", name="Add set").click()
        await expect(bench.get_by_label("Weight for set 4 of Barbell bench press")).to_have_value("185")
        await bench.get_by_label("Rest between sets for Barbell bench press").select_option("180")
        raise_ = page.locator(".myw-ex").filter(has=page.locator(".myw-ex-name", has_text="Dumbbell lateral raise"))
        await raise_.get_by_role("button", name="Remove set 3").click()
        await expect(raise_.locator(".myw-set")).to_have_count(2)
        await raise_.get_by_role("button", name="Move Dumbbell lateral raise up").click()
        await expect(page.locator(".myw-ex-name").first).to_have_text("Dumbbell lateral raise")
        await page.locator(".myw-ex").first.get_by_role("button", name="Move Dumbbell lateral raise down").click()
        ok("sets, a warm-up set, weights, reps, rest, removing a set and reordering")

        await page.get_by_role("button", name="Save workout").click()
        await expect(page).to_have_url(BASE + "/#train/mine")
        await expect(mine).to_contain_text("Push Day")
        await expect(mine).to_contain_text("2 exercises · 5 sets")
        saved = json.loads(await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','myWorkouts'))"))
        w = saved["list"][0]
        assert [e["exId"] for e in w["exercises"]] == ["barbell-bench-press", "dumbbell-lateral-raise"], w
        assert w["exercises"][0]["rows"][0] == {"t": "w", "w": "135", "r": "10"} and w["exercises"][0]["rest"] == 180, w
        ok("saved and listed on Train")

        await mine.get_by_role("button", name="Start Push Day").click()
        await page.wait_for_function("()=>!!window.__rw?.state.ACTIVE")
        act = json.loads(await page.evaluate("()=>JSON.stringify(window.__rw.state.ACTIVE)"))
        assert act["name"] == "Push Day", act["name"]
        b = act["exercises"][0]
        assert b["exId"] == "barbell-bench-press" and [(s["t"], s["w"], s["r"]) for s in b["sets"]] == [("w","135","10"),("n","185","8"),("n","",""),("n","185","8")], b["sets"]
        assert len(act["exercises"][1]["sets"]) == 2
        await expect(page.locator(".logger h1")).to_have_text("Push Day")
        ok("Start opens a live workout with those exact sets")
        await page.evaluate("async()=>{await RWDB.del('kv','active')}"); await page.goto(BASE + "/#train/mine"); await page.reload(); await page.wait_for_timeout(600)
        await expect(mine).to_contain_text("Done today")

        await mine.get_by_role("link", name="Edit Push Day").click()
        await page.get_by_label("Workout name").fill("Push A")
        await page.get_by_role("button", name="Save workout").click()
        await expect(mine).to_contain_text("Push A")
        await mine.get_by_role("link", name="Edit Push A").click()
        await page.get_by_role("button", name="Duplicate").click()
        await expect(page.get_by_label("Workout name")).to_have_value("Push A (copy)")
        await page.get_by_role("button", name="Delete").click()
        await page.locator("#sheet").get_by_role("button", name="Delete workout").click()
        await expect(page).to_have_url(BASE + "/#train/mine")
        await expect(mine.locator(".myw-item")).to_have_count(1)
        ok("rename, duplicate and delete")

        # A finished session can become a saved workout.
        await page.evaluate("""async()=>{const t=Date.now()-864e5;await RWDB.put('sessions','s-myw',{id:'s-myw',source:'repwright',name:'Leg day',start:t,end:t+3600e3,swaps:[],
          exercises:[{uid:'a',exId:'back-squat',name:'Back squat',kind:'strength',sets:[{id:'1',t:'n',w:'225',u:'lb',r:'5',done:true},{id:'2',t:'n',w:'225',u:'lb',r:'5',done:true}]}]})}""")
        await page.goto(BASE + "/#session/s-myw"); await page.reload(); await page.wait_for_timeout(600)
        await page.get_by_role("button", name="Save as my workout").click()
        await expect(page.get_by_label("Workout name")).to_have_value("Leg day")
        await expect(page.get_by_label("Weight for set 2 of Back squat")).to_have_value("225")
        await page.get_by_role("button", name="Save workout").click()
        await expect(mine).to_contain_text("Leg day")
        ok("a finished session saved as a workout")

        # Build my own plan from the saved workouts: Push A on Monday and Thursday, Leg day on Tuesday, 6 weeks.
        await page.locator(".myw-plan-card").get_by_role("link", name="Build my own plan").click()
        await expect(page.get_by_role("heading", name="Build my own plan")).to_be_visible()
        await page.get_by_label("Plan name").fill("My PPL")
        await page.get_by_label("How many weeks").select_option("6")
        await page.get_by_label("Workout on Monday").select_option(label="Push A")
        await page.get_by_label("Workout on Tuesday").select_option(label="Leg day")
        await page.get_by_label("Workout on Thursday").select_option(label="Push A")
        await expect(page.locator(".myplan-days")).to_contain_text("3 training days a week")
        await page.get_by_role("button", name="Save plan").click()
        await expect(page).to_have_url(BASE + "/#train")
        plan = json.loads(await page.evaluate("()=>JSON.stringify(window.__rw.state.PROGS?.[window.__rw.state.S.activeProgramId]||null)"))
        assert plan and plan["name"] == "My PPL" and plan["weeksTotal"] == 6, plan and plan.get("name")
        days = plan["blocks"][0]["days"]
        assert [(d["dow"], d["name"]) for d in days] == [(1, "Push A"), (2, "Leg day"), (4, "Push A")], days
        b = days[0]["items"][0]
        assert b["exId"] == "barbell-bench-press" and b["sets"] == 4 and b["rest"] == 180, b
        assert [r["w"] for r in b["setTargets"]["rows"]] == ["135", "185", "", "185"], b.get("setTargets")
        sched = page.locator(".train-schedule")
        await expect(sched).to_contain_text("Push A"); await expect(sched).to_contain_text("Leg day")
        ok("built my own 6-week plan from saved workouts; it's the active plan with the sets and weights carried over")
        await sched.locator('[data-act="startDay"][data-dow="1"]').click()
        sh = page.locator("#sheet")
        await expect(sh).to_contain_text("Quick check-in")
        await sh.locator("#rcSkip").click()
        await page.wait_for_function("()=>!!window.__rw?.state.ACTIVE")
        act = json.loads(await page.evaluate("()=>JSON.stringify(window.__rw.state.ACTIVE)"))
        b = act["exercises"][0]
        assert [(x["t"], x["w"], x["r"]) for x in b["sets"]] == [("w","135","10"),("n","185","8"),("n","",""),("n","185","8")], b["sets"]
        ok("starting Monday from the plan fills in the same sets and weights")
        assert not errors, errors
        await browser.close()

asyncio.run(main())
