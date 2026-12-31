"""Manual and Coach editing stay in step: an exercise added by hand in the Plan editor is found by Coach, a Coach
change shows in the Plan editor right away, a hand edit after a Coach change keeps "undo that" from overwriting it,
and an editor left open without changes doesn't block Coach while one with unsaved changes still does. Synthetic
plan, no AI consent, all non-loopback traffic blocked."""
import asyncio, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SRC = open(os.path.join(os.path.dirname(__file__), "coach_add_remove_exercise_accept.py")).read()
SEED = SRC.split('SEED = """')[1].split('"""')[0]
DAYS = """async () => (await RWDB.get('programs','pa')).blocks.flatMap(b => b.days.map(d => [b.weeks, d.dow, d.items.map(i => i.exId), d.name]))"""
# The plan starts on this week's Monday, so a date's plan week counts Mondays from there.
WEEK = """(offset) => { const t = new Date(); t.setHours(0,0,0,0); const start = new Date(t);
  start.setDate(start.getDate() - ((start.getDay()+6)%7)); t.setDate(t.getDate() + offset);
  return Math.floor(Math.round((t - start) / 86400000) / 7) + 1; }"""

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
        today = await page.evaluate("new Date().getDay()")
        nxt = (today + 1) % 7
        wk_next = await page.evaluate(WEEK, 1)
        field = page.locator("#coachIn")
        answers = page.locator("#chat .msg.a")
        async def coach():
            await page.goto(BASE + "/#coach"); await expect(field).to_be_visible()
        async def say(text):
            i = await answers.count()
            await field.fill(text); await field.press("Enter")
            await expect(answers.nth(i)).to_be_visible()
            return answers.nth(i)
        async def editor(wk, dow):
            await page.goto(f"{BASE}/#edit/{wk}:{dow}")
            await expect(page.locator("[data-act=edSave]")).to_be_visible()
        def items_on(days, dow, wk):
            return [d[2] for d in days if d[1] == dow and wk in d[0]][0]

        # 1. An exercise added by hand is saved, and Coach finds it by name
        await editor(wk_next, nxt)
        await page.locator("[data-act=edAdd]").click()
        safe = page.locator("#pickSafe")
        if await safe.count() and await safe.is_checked(): await safe.uncheck()
        await page.locator("#pickQ").fill("face pull")
        await page.locator('[data-pick="face-pull-cable"]').click()
        # The picker stays open to add several at once (owner request 2026-12-29); Done closes it.
        await page.locator("#pickDone").click()
        await expect(page.locator("main")).to_contain_text("Face pull")
        await page.locator("[data-act=edSave]").click()
        await page.wait_for_function("async () => (await RWDB.get('programs','pa')).blocks.some(b => b.days.some(d => d.items.some(i => i.exId === 'face-pull-cable')))")
        days = await page.evaluate(DAYS)
        check("face-pull-cable" in items_on(days, nxt, wk_next), "the hand-added exercise was saved to the plan")
        await coach()
        r = await say("Remove face pulls")
        await expect(r).to_contain_text("Should I remove Face pull")
        await r.locator('[data-act="coachChoice"]', has_text="All future workouts").click()
        card = answers.last
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        check(not any("face-pull-cable" in d[2] for d in days), "Coach removed the exercise that was added by hand")

        # 2. A Coach change shows in the Plan editor without a reload
        card = await say("Add 3 sets of 12 face pulls to tomorrow's workout")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        await editor(wk_next, nxt)
        await expect(page.locator("main")).to_contain_text("Face pull")
        check(True, "the Plan editor shows Coach's addition right away")

        # 3. A hand edit after the Coach change: "undo that" won't overwrite it
        await page.locator("#ed_name").fill("Lower A by hand")
        await page.locator("[data-act=edSave]").click()
        await page.wait_for_function("async (dow) => (await RWDB.get('programs','pa')).blocks.some(b => b.days.some(d => d.dow === dow && d.name === 'Lower A by hand'))", arg=nxt)
        before = await page.evaluate(DAYS)
        await coach()
        r = await say("undo that")
        await expect(r).to_contain_text("Nothing was undone")
        await expect(r).to_contain_text("Your plan changed after that edit")
        check(await page.evaluate(DAYS) == before, "the hand edit and Coach's addition both stayed")

        # 4. An editor opened and left without changes doesn't block Coach
        await editor(wk_next, nxt)
        await coach()
        card = await say("Remove face pulls from tomorrow's workout")
        if await card.locator('[data-act="coachChoice"]').count():
            await card.locator('[data-act="coachChoice"]').first.click(); card = answers.last
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        check("face-pull-cable" not in items_on(days, nxt, wk_next), "Coach saved after an untouched editor was left open")

        # 5. An editor left with an unsaved change still blocks Coach, and the draft is kept
        await editor(wk_next, nxt)
        await page.locator("[data-act=edDel]").last.click()
        await coach()
        before = await page.evaluate(DAYS)
        card = await say("Add 3 sets of 12 face pulls to tomorrow's workout")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Save or cancel the plan edit you have open first")
        check(await page.evaluate(DAYS) == before, "an unsaved hand edit blocks Coach and nothing changed")

        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("manual_coach_sync_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
