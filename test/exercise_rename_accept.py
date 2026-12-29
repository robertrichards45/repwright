"""Your own name for an exercise (owner, 2026-12-29: "if I find the leg press, but I know it as chicken squats ... I wanna
be able to change the name so that I know what I'm looking for later on, in the AI should recognize the name change").
Rename from the exercise page; the name shows in the library, the picker and the builder; search finds it by either
name; Coach is told both names and a tool call using the athlete's name resolves to the same exercise; Undo and "Use
the standard name" put it back. Real app and IndexedDB, mocked AI, external hosts blocked."""
import asyncio, json, os, re
from playwright.async_api import async_playwright, expect
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
TOOLS = lambda calls: "```beyondrep-tools\n" + json.dumps({"calls": calls}) + "\n```"
LP = "leg-press-standard-stance"


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        reply = {"text": ""}; prompts = []

        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE + "/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": True, "provider": "openai", "passcode": False})
            if "/api/ai" in u:
                prompts.append(r.request.post_data or ""); return await r.fulfill(json={"text": reply["text"]})
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_function(READY)
        await page.evaluate(SEED, True)
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai'});
          const p=RWWorkoutLibrary.materializeProgram(RWWorkoutLibrary.listCatalog()[0].id,{newId:'rename-plan'});
          await RWDB.put('programs',p.id,p);s.activeProgramId=p.id;s.startDate=new Date(Date.now()-2*864e5).toISOString().slice(0,10);
          await RWDB.put('kv','state',s);await RWDB.del('kv','active');}""")
        await page.reload(); await page.wait_for_function(READY)

        # 1. Rename from the exercise page.
        await page.goto(BASE + "/#library/exercises"); await page.wait_for_timeout(500)
        safe = page.locator("#libSafe")
        if await safe.count() and await safe.is_checked(): await safe.uncheck(); await page.wait_for_timeout(300)
        await page.locator("#libQ, input[type=search]").first.fill("leg press")
        await page.locator(f'.lib-item[data-ex="{LP}"]').first.click()
        sheet = page.locator("#sheet")
        await sheet.get_by_role("button", name="Rename").click()
        await sheet.locator("#exRenameIn").fill("Chicken squats")
        await sheet.get_by_role("button", name="Save name").click()
        await expect(page.locator(".toast")).to_contain_text("is now “Chicken squats” for you")
        assert (await page.evaluate("async()=>(await RWDB.get('kv','state')).exerciseNames"))[LP] == "Chicken squats"
        row = page.locator(f'.lib-item[data-ex="{LP}"]').first
        await expect(row).to_contain_text("Chicken squats")
        await page.locator("#libQ, input[type=search]").first.fill("chicken")
        await expect(page.locator(f'.lib-item[data-ex="{LP}"]')).to_have_count(1)
        print("  ok renamed from the exercise page; the library shows it and finds it by the new name")

        # 2. The picker and the builder use it.
        await page.goto(BASE + "/#workouts"); await page.wait_for_timeout(400)
        await page.locator(".my-workouts").get_by_role("link", name="New workout").click()
        await page.get_by_role("button", name="Add exercises").click()
        box = sheet.locator("#pickSafe")
        if await box.count() and await box.is_checked(): await box.uncheck()
        await sheet.locator("#pickQ").fill("chicken")
        pick = sheet.locator(f'[data-pick="{LP}"]')
        await expect(pick).to_contain_text("Chicken squats")
        await pick.click(); await sheet.locator("#pickDone").click()
        await expect(page.locator(".myw-ex-name").first).to_have_text("Chicken squats")
        await page.goto(BASE + "/#workouts"); await page.wait_for_timeout(300)
        await page.locator(".myw-resume").get_by_role("button", name="Discard").click()
        print("  ok the exercise picker finds it by the new name and the builder shows it")

        # 3. Coach is told both names, and a tool call with the athlete's name lands on the same exercise.
        await page.goto(BASE + "/#coach"); await page.locator("#coachIn").wait_for()
        day = await page.evaluate("async()=>{const p=await RWDB.get('programs','rename-plan');return ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][p.blocks[0].days[0].dow];}")
        reply["text"] = TOOLS([{"tool": "plan_edit", "scope": "program", "days": [{"day": day, "mode": "append", "items": [{"exercise": "Chicken squats", "sets": 3, "reps": "10", "rest": 90}]}]}])
        n = await page.locator("#chat .msg.a").count()
        await page.locator("#coachIn").fill("add chicken squats to my first day, 3 sets of 10"); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=15000)
        await page.wait_for_timeout(600)
        assert any("“Chicken squats” = Leg press" in x for x in prompts), "Coach wasn't told the athlete's name"
        card = page.locator("#chat .cc-card").last
        if await card.locator("[data-act=coachChangeConfirm]").count():
            await card.locator("[data-act=coachChangeConfirm]").click(); await page.wait_for_timeout(800)
        ids = await page.evaluate("async()=>{const p=await RWDB.get('programs','rename-plan');return p.blocks.flatMap(b=>b.days.flatMap(d=>d.items.map(i=>i.exId||i.ex)));}")
        assert LP in ids or "Leg press — standard stance" in ids, (ids, (await page.locator("#chat").inner_text())[-500:])
        print("  ok Coach gets both names and a plan change naming 'Chicken squats' adds the leg press")

        # 3b. Coach can rename too (Codex P1), through a review card; and the names reach Coach with Nutrition off (P2).
        await page.evaluate("async()=>{const S=window.__rw.state.S;S.settings.nutritionOn=false;await RWDB.put('kv','state',JSON.parse(JSON.stringify(S)));}")
        await page.reload(); await page.wait_for_function(READY); await page.goto(BASE + "/#coach"); await page.locator("#coachIn").wait_for()
        prompts.clear()
        reply["text"] = TOOLS([{"tool": "profile", "exerciseName": {"exercise": "Barbell bench press", "name": "Flat bench"}}])
        n = await page.locator("#chat .msg.a").count()
        await page.locator("#coachIn").fill("call the bench press flat bench from now on"); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=15000)
        await page.wait_for_timeout(500)
        assert any("“Chicken squats” = Leg press" in x for x in prompts), "with Nutrition off Coach wasn't told the athlete's name"
        cc = page.locator("#chat .cc-card").last
        await expect(cc).to_contain_text("Flat bench")
        names = await page.evaluate("async()=>(await RWDB.get('kv','state')).exerciseNames")
        assert names.get("barbell-bench-press") is None, names
        if await cc.locator("[data-act=coachChangeConfirm]").count():
            await cc.locator("[data-act=coachChangeConfirm]").click()
        await page.wait_for_function("async()=>((await RWDB.get('kv','state')).exerciseNames||{})['barbell-bench-press']==='Flat bench'", timeout=8000)
        print("  ok Coach renames an exercise through a review card; with Nutrition off Coach still gets the names")

        # Every Coach tool takes the athlete's name: a history read finds the exercise instead of "no exercise with that name".
        prompts.clear()
        reply["text"] = TOOLS([{"tool": "read", "kind": "exercise", "args": {"exercise": "Chicken squats"}}])
        n = await page.locator("#chat .msg.a").count()
        await page.locator("#coachIn").fill("what do you know about my chicken squats?"); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=20000)
        await page.wait_for_timeout(800)
        assert not any("no exercise with that name" in x.lower() for x in prompts), "Coach's read didn't know the athlete's name"
        assert len(prompts) >= 2 and "Leg press" in prompts[-1], len(prompts)
        reply["text"] = "ok"

        # 3c. A finished workout and its editor show the athlete's name; saving keeps the logged exercise as it was.
        await page.evaluate("""async lp=>{const t=Date.now()-864e5;await RWDB.put('sessions','own1',{id:'own1',name:'Legs',start:t,end:t+3e6,source:'repwright',workoutNote:'',prs:[],volumeLb:0,setCount:1,
          exercises:[{uid:'l',exId:lp,name:'Leg press',kind:'strength',sets:[{id:'x',t:'n',w:'300',u:'lb',r:'10',done:true}]}]});}""", LP)
        await page.goto("about:blank"); await page.goto(BASE + "/#editworkout/own1"); await page.wait_for_function(READY)
        await expect(page.locator(".sess-edit .myw-ex-name")).to_have_text("Chicken squats")
        await page.get_by_role("textbox", name="Reps for set 1 of Chicken squats").fill("12")
        await page.get_by_role("button", name="Save changes").click()
        await expect(page.locator(".session-exercise h3")).to_have_text("Chicken squats")
        saved = await page.evaluate("async()=>(await RWDB.get('sessions','own1')).exercises[0]")
        assert (saved["exId"], saved["name"], saved["sets"][0]["r"]) == (LP, "Leg press", "12"), saved
        print("  ok finished workouts and their editor show the athlete's name")

        # 4. Back to the standard name.
        await page.goto(BASE + "/#library/exercises"); await page.wait_for_timeout(400)
        safe = page.locator("#libSafe")
        if await safe.count() and await safe.is_checked(): await safe.uncheck(); await page.wait_for_timeout(300)
        await page.locator("#libQ, input[type=search]").first.fill("chicken")
        await page.locator(f'.lib-item[data-ex="{LP}"]').first.click()
        await sheet.get_by_role("button", name="Change your name for it").click()
        await sheet.get_by_role("button", name="Use the standard name").click()
        await expect(page.locator(".toast")).to_contain_text("uses its standard name again")
        assert not (await page.evaluate("async()=>(await RWDB.get('kv','state')).exerciseNames")).get(LP)
        print("  ok 'Use the standard name' puts it back")
        assert not errors, errors
        await b.close()
        print("PASS exercise_rename_accept")

asyncio.run(main())
