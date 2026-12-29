"""Owner report: asking Coach to swap machine curls for hammer curls was refused as 'nearly the same movement', and Coach
then tried other exercises, some not in the plan. When the athlete names the replacement it's their choice: the swap
goes to review and saves. Real app and IndexedDB, mocked AI (the AI sends exactly the swap asked for), hosts blocked."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
TOOLS = lambda calls: "```beyondrep-tools\n" + json.dumps({"calls": calls}) + "\n```"


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        reply = {"text": "", "calls": 0}

        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE + "/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": True, "provider": "openai", "passcode": False})
            if "/api/ai" in u:
                reply["calls"] += 1; reply.setdefault("sent", []).append(r.request.post_data or "")
                return await r.fulfill(json={"text": reply["text"]})
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_function(READY)
        await page.evaluate(SEED, True)
        dow = await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai'});
          const p=RWWorkoutLibrary.materializeProgram(RWWorkoutLibrary.listCatalog()[0].id,{newId:'arms-plan'});p.name='Arms plan';
          const day=p.blocks[0].days[0];day.items.push({exId:'machine-curl',ex:'Machine curl',sets:3,reps:'12',rest:60});
          await RWDB.put('programs',p.id,p);s.activeProgramId=p.id;s.startDate=new Date().toISOString().slice(0,10);await RWDB.put('kv','state',s);
          await RWDB.del('kv','active');return day.dow}""")
        day = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][dow]
        await page.reload(); await page.wait_for_function(READY)
        await page.goto(BASE + "/#coach"); await page.locator("#coachIn").wait_for()

        reply["text"] = TOOLS([{"tool": "plan_edit", "scope": "program", "days": [{"day": day, "mode": "update", "items": [{"exercise": "Machine curl", "to": "Hammer curl"}]}]}])
        await page.locator("#coachIn").fill("swap my machine curls for hammer curls")
        await page.locator("#coachIn").press("Enter")
        card = page.locator("#chat .cc-card").last
        await expect(card).to_contain_text("Hammer curl", timeout=15000)
        await expect(page.locator("#chat")).not_to_contain_text("nearly the same movement")
        await card.locator("[data-act=coachChangeConfirm]").click()
        await expect(card).to_contain_text("Saved", timeout=10000)
        items = await page.evaluate("async d=>(await RWDB.get('programs','arms-plan')).blocks[0].days.find(x=>x.dow===d).items.map(i=>i.exId)", dow)
        assert "hammer-curl" in items and "machine-curl" not in items, items
        objections = [x for x in reply.get("sent", []) if "nearly the same movement" in x]
        assert not objections, "the trainer's check objected to a swap the athlete asked for"
        print("  ok 'swap my machine curls for hammer curls' goes straight to review and saves; no near-copy objection")
        assert not errors, errors
        await b.close()
        print("PASS coach_close_swap_accept")

asyncio.run(main())
