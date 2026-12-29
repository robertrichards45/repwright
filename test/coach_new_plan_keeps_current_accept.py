"""A plan Coach builds doesn't quietly replace the athlete's current plan (owner report: "just because I'm having Coach
build me a plan doesn't mean that's a plan I want to use right now"). With a plan active, a new plan Coach wants to
start shows two choices: Save, keep <current> (saves it for later, current plan untouched) and Save and switch to it.
A plan saved for later has one plain Save plan button. Real app and IndexedDB, mocked AI, external hosts blocked."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
TOOLS = lambda calls: "```beyondrep-tools\n" + json.dumps({"calls": calls}) + "\n```"
PLAN = lambda name, start: {"tool": "plan_create", "name": name, "weeks": 4, "start": start,
    "days": [{"day": "tuesday", "name": "Push", "items": [{"exercise": "Barbell bench press", "sets": 4, "reps": "6"}]},
             {"day": "friday", "name": "Pull", "items": [{"exercise": "Seated cable row", "sets": 4, "reps": "10"}]}]}


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        reply = {"text": ""}

        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE + "/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": True, "provider": "openai", "passcode": False})
            if "/api/ai" in u: return await r.fulfill(json={"text": reply["text"]})
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_function(READY)
        await page.evaluate(SEED, True)
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai'});
          const p=RWWorkoutLibrary.materializeProgram(RWWorkoutLibrary.listCatalog()[0].id,{newId:'current-plan'});p.name='My current plan';
          await RWDB.put('programs',p.id,p);s.activeProgramId=p.id;s.startDate=new Date().toISOString().slice(0,10);await RWDB.put('kv','state',s);
          await RWDB.del('kv','active');}""")  # the shared seed has a workout in progress; plans can't switch mid-workout
        await page.reload(); await page.wait_for_function(READY)
        current = await page.evaluate("async()=>{const s=await RWDB.get('kv','state');return {id:s.activeProgramId,name:(await RWDB.get('programs',s.activeProgramId))?.name}}")
        assert current["id"], current
        await page.goto(BASE + "/#coach"); await page.locator("#coachIn").wait_for()

        async def ask(words, call):
            reply["text"] = TOOLS([call])
            n = await page.locator("#chat .cc-card").count()
            await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
            await expect(page.locator("#chat .cc-card")).to_have_count(n + 1, timeout=15000)
            return page.locator("#chat .cc-card").last
        active = lambda: page.evaluate("async()=>(await RWDB.get('kv','state')).activeProgramId")
        saved = lambda name: page.evaluate("async n=>(await RWDB.all('programs')).some(([,p])=>p?.name===n)", name)

        # Coach wanted to start it, the athlete keeps their plan.
        card = await ask("build me a push pull plan", PLAN("Push Pull A", "now"))
        await expect(card).to_contain_text(f"replaces {current['name']}")
        keep = card.get_by_role("button", name=f"Save, keep {current['name']}")
        switch = card.get_by_role("button", name="Save and switch to it")
        await expect(keep).to_be_visible(); await expect(switch).to_be_visible()
        await keep.click()
        await expect(card).to_contain_text("Saved", timeout=10000)
        assert await saved("Push Pull A") and await active() == current["id"], await active()
        await page.goto(BASE + "/#train"); await page.wait_for_timeout(600)
        assert await active() == current["id"]
        print("  ok a plan Coach wanted to start is saved for later with 'Save, keep <plan>'; the current plan stays, Train included")

        # Switching is the card's main, plainly named button.
        await page.goto(BASE + "/#coach"); await page.locator("#coachIn").wait_for()
        card = await ask("build me another one and start it now", PLAN("Push Pull B", "now"))
        await card.get_by_role("button", name="Save and switch to it").click()
        await expect(card).to_contain_text("Saved", timeout=10000)
        new_id = await active()
        assert new_id != current["id"] and await page.evaluate("async id=>(await RWDB.get('programs',id))?.name", new_id) == "Push Pull B"
        print("  ok 'Save and switch to it' makes the new plan active")

        # Saved for later: one plain button, nothing switches.
        card = await ask("make me a plan for later", PLAN("Push Pull C", "later"))
        await expect(card.get_by_role("button", name="Save plan", exact=True)).to_be_visible()
        await expect(card.get_by_role("button", name="Save and switch to it")).to_have_count(0)
        await expect(card).to_contain_text("Saved for later")
        await card.get_by_role("button", name="Save plan", exact=True).click()
        await expect(card).to_contain_text("Saved", timeout=10000)
        assert await saved("Push Pull C") and await active() == new_id
        print("  ok a plan saved for later has one 'Save plan' button and leaves the active plan alone")
        assert not errors, errors
        await b.close()
        print("PASS coach_new_plan_keeps_current_accept")

asyncio.run(main())
