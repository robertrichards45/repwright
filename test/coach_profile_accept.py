"""Profile personalization: Coach updates goals, movement limits and exercises to avoid in the fitness profile ("my main
goal is fat loss now", "avoid knee stress", "my knees are fine now", "never give me burpees"). It says what changes,
saves only on yes, "no" saves nothing, "undo that" puts the old value back, and one-workout words ("avoid knee stress
today") never touch the profile. Synthetic records, no AI consent, all non-loopback traffic blocked."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  Object.assign(st, {imported:true, welcomeDismissed:true});
  st.profile = {...st.profile, goals:['muscle', 'general'], limits:[], avoid:''};
  Object.assign(st.settings, {units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st); }"""
PROFILE = "async () => { const p = (await RWDB.get('kv','state')).profile; return [p.goals, p.limits, p.avoid]; }"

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
        original = [["muscle", "general"], [], ""]

        r = await say("my main goal is fat loss now")
        await expect(r).to_contain_text("fat loss your main goal in place of build muscle")
        check(await page.evaluate(PROFILE) == original, "nothing saves before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: main goal now Fat loss")
        check(await page.evaluate(PROFILE) == [["fatloss", "muscle", "general"], [], ""], "fat loss is the main goal")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(PROFILE) == original, "undo put the old goals back")

        r = await say("avoid knee stress")
        await expect(r).to_contain_text("knee stress to the movement limits")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: movement limits now Knee stress")
        check(await page.evaluate(PROFILE) == [["muscle", "general"], ["knee"], ""], "knee stress is a saved limit")
        r = await say("my knees are fine now")
        await expect(r).to_contain_text("remove knee stress from the movement limits")
        r = await say("yes")
        check(await page.evaluate(PROFILE) == original, "the knee limit is gone")

        r = await say("never give me burpees")
        await expect(r).to_contain_text("add burpee to the exercises your plans avoid")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: exercises to avoid now burpee")
        check(await page.evaluate(PROFILE) == [["muscle", "general"], [], "burpee"], "burpees are on the avoid list")
        r = await say("don't give me lunges anymore")
        await expect(r).to_contain_text("That leaves out")
        r = await say("no")
        await expect(r).to_contain_text("didn’t change anything")
        check(await page.evaluate(PROFILE) == [["muscle", "general"], [], "burpee"], "no saves nothing")

        # One-workout words may get another answer or none; only the saved profile matters here.
        await field.fill("avoid knee stress today"); await field.press("Enter")
        await page.wait_for_timeout(1500)
        check(await page.evaluate(PROFILE) == [["muscle", "general"], [], "burpee"], "one-workout words never touch the profile")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("coach_profile_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
