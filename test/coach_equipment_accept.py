"""Equipment personalization: Coach updates the saved equipment in the fitness profile when the person says they got or
lost gear ("I just bought a pull-up bar", "my treadmill broke"). It shows the list before and after, saves only on yes,
"no" saves nothing, "undo that" puts the old list back, and one-workout words ("I only have dumbbells today") never touch
the saved list. Synthetic records, no AI consent, all non-loopback traffic blocked."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  Object.assign(st, {imported:true, welcomeDismissed:true});
  st.profile = {...st.profile, equipment:['db', 'bn', 'tm']};
  Object.assign(st.settings, {units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st); }"""
GEAR = "async () => (await RWDB.get('kv','state')).profile.equipment"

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
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today")
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.reload()
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE + "/#coach")
        field = page.locator("#coachIn")
        answers = page.locator("#chat .msg.a")
        async def say(text):
            i = await answers.count()
            await field.fill(text); await field.press("Enter")
            await expect(answers.nth(i)).to_be_visible()
            return answers.nth(i)
        original = ["db", "bn", "tm"]

        r = await say("I just bought a pull-up bar")
        await expect(r).to_contain_text("add Pull-up bar to your saved equipment")
        check(await page.evaluate(GEAR) == original, "nothing saves before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: added Pull-up bar")
        check(await page.evaluate(GEAR) == ["db", "bn", "tm", "pb"], "the pull-up bar is in the saved profile")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(GEAR) == original, "undo put the old list back")

        r = await say("my treadmill broke")
        await expect(r).to_contain_text("remove Treadmill from your saved equipment")
        r = await say("no")
        await expect(r).to_contain_text("didn’t change anything")
        check(await page.evaluate(GEAR) == original, "no saves nothing")
        r = await say("my treadmill broke")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: removed Treadmill")
        check(await page.evaluate(GEAR) == ["db", "bn"], "the treadmill is gone from the saved profile")

        r = await say("I just bought dumbbells")
        await expect(r).to_contain_text("already lists Dumbbells")
        check(await page.evaluate(GEAR) == ["db", "bn"], "gear already listed changes nothing")
        # Without a workout open this may get a question or no chat bubble at all; only the saved list matters here.
        await field.fill("I only have dumbbells today"); await field.press("Enter")
        await page.wait_for_timeout(1500)
        check(await page.evaluate(GEAR) == ["db", "bn"], "one-workout equipment words never touch the saved list")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("coach_equipment_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
