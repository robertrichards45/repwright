"""Integrated manual + Coach editing of the same Nutrition diary across two windows: a food typed on the Nutrition screen
is the one Coach changes, the Nutrition screen shows Coach's change, a manual correction made after Coach's change is
never overwritten by Coach's undo, and a Coach proposal whose food was deleted in the other window before the yes saves
nothing and is checked again against the latest diary. Synthetic records, no AI consent, all non-loopback traffic blocked."""
import asyncio, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SETUP = """async () => {
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  Object.assign(st, {imported:true, welcomeDismissed:true});
  Object.assign(st.settings, {units:'lb', nutritionOn:true, aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st); }"""
TODAY = """async () => { const d = new Date();
  const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  return ((await RWDB.get('meals', key)) || []).map(e => [e.name, e.cal, e.protein ?? null]); }"""

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True, service_workers="block")
        blocked = []
        async def loopback(r):
            if not r.request.url.startswith(BASE + "/"):
                blocked.append(r.request.url); return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True, "ai":False, "passcode":False})
            return await r.continue_()
        await ctx.route("**/*", loopback)
        errors = []
        ready = "()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S"
        fuel = await ctx.new_page(); fuel.set_default_timeout(8000)
        fuel.on("pageerror", lambda e: errors.append(str(e)))
        await fuel.goto(BASE + "/#today"); await fuel.wait_for_function(ready)
        await fuel.evaluate(SETUP); await fuel.reload(); await fuel.wait_for_function(ready)
        await fuel.goto(BASE + "/#fuel")

        coach = await ctx.new_page(); coach.set_default_timeout(8000)
        coach.on("pageerror", lambda e: errors.append(str(e)))
        await coach.goto(BASE + "/#coach"); await coach.wait_for_function(ready)
        field = coach.locator("#coachIn")
        answers = coach.locator("#chat .msg.a")
        async def say(text):
            await coach.bring_to_front()
            i = await answers.count()
            await field.fill(text); await field.press("Enter")
            await expect(answers.nth(i)).to_be_visible()
            return answers.nth(i)
        async def show_fuel():
            await fuel.bring_to_front()
            await fuel.goto(BASE + "/#today"); await fuel.goto(BASE + "/#fuel")

        # A food typed on the Nutrition screen is the one Coach changes.
        await fuel.bring_to_front()
        await fuel.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await fuel.locator("[data-act=manualFood]").first.click()
        for k, v in {"name":"Turkey sandwich", "cal":"400", "protein":"30", "carbs":"40", "fat":"12"}.items():
            await fuel.locator(f"#mf_{k}").fill(v)
        await fuel.locator("[data-act=saveManual]").click()
        await expect(fuel.get_by_role("button", name="Edit Turkey sandwich", exact=True)).to_be_visible()
        check(await fuel.evaluate(TODAY) == [["Turkey sandwich", 400, 30]], "the manual entry is saved")
        r = await say("I only ate half of that")
        await expect(r).to_contain_text("Turkey sandwich")
        await expect(r).to_contain_text("200 calories")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: Turkey sandwich is now 200 calories")
        check(await fuel.evaluate(TODAY) == [["Turkey sandwich", 200, 15]], "Coach halved the manually typed food")

        # The Nutrition screen already open in the other window shows Coach's change without reopening it, and a manual
        # correction after it wins over Coach's undo.
        await fuel.bring_to_front()
        await expect(fuel.locator(".fuel-journal .li").filter(has_text="Turkey sandwich").locator(".num")).to_have_text("200")
        await fuel.get_by_role("button", name="Edit Turkey sandwich", exact=True).click()
        dialog = fuel.get_by_role("dialog", name="Correct manual food entry", exact=True)
        calories = dialog.get_by_role("textbox", name="Calories", exact=True)
        await expect(calories).to_have_value("200")
        await calories.fill("250")
        await dialog.get_by_role("button", name="Save correction", exact=True).click()
        await expect(dialog).to_have_count(0)
        check(await fuel.evaluate(TODAY) == [["Turkey sandwich", 250, 15]], "the manual correction saved")
        r = await say("undo that")
        await expect(r).to_contain_text("changed after that")
        check(await fuel.evaluate(TODAY) == [["Turkey sandwich", 250, 15]], "Coach's undo never overwrites the later manual correction")

        # A change from the other window never erases a meal description typed here and not yet saved; the journal
        # catches up once the description is cleared.
        await show_fuel()
        await fuel.locator("#mealText").fill("2 eggs and toast")
        await coach.evaluate("""async () => { const d = new Date();
          const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
          await RWDB.put('meals', key, [...(await RWDB.get('meals', key)), {id:'apple', name:'Apple', cal:95, src:'manual'}]); }""")
        await fuel.bring_to_front()
        await fuel.evaluate("() => window.dispatchEvent(new Event('focus'))")
        await fuel.wait_for_timeout(300)
        await expect(fuel.locator("#mealText")).to_have_value("2 eggs and toast")
        await expect(fuel.get_by_role("button", name="Edit Apple", exact=True)).to_have_count(0)
        await fuel.locator("#mealText").fill("")
        await fuel.evaluate("() => { document.activeElement?.blur(); window.dispatchEvent(new Event('focus')); }")
        await expect(fuel.get_by_role("button", name="Edit Apple", exact=True)).to_be_visible()

        # A Coach proposal whose food is deleted in the other window before the yes saves nothing.
        r = await say("remove the turkey sandwich from my food log")
        await expect(r).to_contain_text("remove it")
        await show_fuel()
        await fuel.locator(".fuel-journal .li").filter(has_text="Turkey sandwich").locator("[data-act=delFood]").click()
        await expect(fuel.get_by_role("button", name="Edit Turkey sandwich", exact=True)).to_have_count(0)
        check(await fuel.evaluate(TODAY) == [["Apple", 95, None]], "the food was deleted on the Nutrition screen")
        r = await say("yes")
        await expect(r).to_contain_text("Nothing was saved because the records changed")
        await expect(answers.last).to_contain_text("couldn’t find")
        check(await fuel.evaluate(TODAY) == [["Apple", 95, None]], "the stale Coach proposal changed nothing")

        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("coach_manual_food_sync_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
