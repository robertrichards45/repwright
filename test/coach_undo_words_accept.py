"""Universal undo: saying or typing "undo that" to Coach reverses Coach's latest saved change exactly like its Undo
button, refuses an unsaved review, and never reaches back past the latest exchange. Synthetic plan, no AI consent,
all non-loopback traffic blocked."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const dow = new Date().getDay();
  await RWDB.put('programs','pu',{id:'pu', name:'Undo plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[{dow, name:'Upper A', items:[
    {exId:'barbell-bench-press', ex:'Barbell bench press', kind:'main', sets:3, reps:'8', load:'185 lb', rest:120}]}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'pu', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  Object.assign(st.settings, {coachAutoApply:false, units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st); }"""
BLOCKS = "async () => JSON.stringify((await RWDB.get('programs','pu')).blocks)"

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
        original = await page.evaluate(BLOCKS)
        await page.goto(BASE + "/#coach")
        field = page.locator("#coachIn")
        answers = page.locator("#chat .msg.a")
        async def say(text):
            i = await answers.count()
            await field.fill(text); await field.press("Enter")
            await expect(answers.nth(i)).to_be_visible()
            return answers.nth(i)

        # Nothing to undo yet
        r = await say("undo that")
        await expect(r).to_contain_text("I don’t have a recent Coach change to undo")
        check(await page.evaluate(BLOCKS) == original, "undo with nothing to undo changes nothing")

        # An unsaved review can't be undone
        card = await say("Make the third set of barbell bench press 195 lb today")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        r = await say("undo that")
        await expect(r).to_contain_text("isn’t saved yet")
        check(await page.evaluate(BLOCKS) == original, "undo before saving changes nothing")

        # Save it, then undo by words
        card = await say("Make the third set of barbell bench press 195 lb today")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        check(await page.evaluate(BLOCKS) != original, "the Coach change saved")
        r = await say("Please undo that.")
        await expect(r).to_contain_text("Undone.")
        await page.wait_for_function("async (o) => JSON.stringify((await RWDB.get('programs','pu')).blocks) === o", arg=original)
        check(True, "undo by words restored the exact earlier plan")
        check(await page.locator('[data-act="coachChangeUndo"]').count() == 0, "the change's Undo button is gone after undoing")

        # A second undo doesn't reach back further
        r = await say("undo")
        await expect(r).to_contain_text("I don’t have a recent Coach change to undo")
        check(await page.evaluate(BLOCKS) == original, "a second undo changes nothing")

        # "Take that back" works the same way
        card = await say("Make the third set of barbell bench press 195 lb today")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        r = await say("take that back")
        await expect(r).to_contain_text("Undone.")
        await page.wait_for_function("async (o) => JSON.stringify((await RWDB.get('programs','pu')).blocks) === o", arg=original)
        check(True, "“take that back” restored the earlier plan")

        # Another request in between ends the exchange: an older saved change is never reversed
        card = await say("Make the third set of barbell bench press 195 lb today")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        saved = await page.evaluate(BLOCKS)
        card = await say("Make the second set of barbell bench press 10 reps today")
        await card.locator('[data-act="coachChangeCancel"]').click()
        await expect(answers.last).to_contain_text("didn’t change anything")
        r = await say("undo that")
        await expect(r).to_contain_text("I don’t have a recent Coach change to undo")
        check(await page.evaluate(BLOCKS) == saved, "undo after another request left the earlier saved change alone")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("coach_undo_words_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
