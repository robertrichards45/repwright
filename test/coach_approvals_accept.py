"""Owner reports 2026-12-29: (1) a workout recap's "Use 25 lb next time" posted a review card in Coach in the background
("if I didn't happen to notice it, I would've never seen it"); (2) "I approve it. I don't see where there's a button"
got "approve the pending card" back. Now the recap button saves in place with which weeks changed and Undo; a typed yes
answers the waiting card (beyondrep_review, the athlete's own words only); a card out of sight shows as a bar with its
own Save and Cancel. Real app and IndexedDB, mocked AI, external hosts blocked."""
import asyncio, json, os, re
from playwright.async_api import async_playwright, expect
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
TOOLS = lambda calls: "```beyondrep-tools\n" + json.dumps({"calls": calls}) + "\n```"
EX = "dumbbell-lateral-raise"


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
        info = await page.evaluate("""async ex=>{
          const s=await RWDB.get('kv','state');Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai'});
          const p=RWWorkoutLibrary.materializeProgram(RWWorkoutLibrary.listCatalog()[0].id,{newId:'recap-plan'});
          const day=p.blocks[0].days[0];day.items.push({exId:ex,ex:'Dumbbell lateral raise',kind:'acc',sets:3,reps:'8-12',load:'20 lb',rest:60});
          for(const blk of p.blocks.slice(1))for(const d of blk.days)if(d.dow===day.dow)d.items.push({exId:ex,ex:'Dumbbell lateral raise',kind:'acc',sets:3,reps:'8-12',load:'20 lb',rest:60});
          await RWDB.put('programs',p.id,p);s.activeProgramId=p.id;s.startDate=new Date(Date.now()-8*864e5).toISOString().slice(0,10);
          await RWDB.put('kv','state',s);await RWDB.del('kv','active');
          const now=Date.now(), sets=[1,2,3].map(i=>({id:'s'+i,t:'n',done:true,w:'20',u:'lb',r:'12',at:now-3e6+i}));
          await RWDB.put('sessions','recap-1',{id:'recap-1',programId:p.id,dow:day.dow,wk:1,source:'repwright',name:day.name,start:now-36e5,end:now-3e6,
            exercises:[{uid:'lr',exId:ex,name:'Dumbbell lateral raise',kind:'strength',target:{sets:3,reps:'8-12',rest:60},sets}]});
          return {dow:day.dow,blocks:p.blocks.length}}""", EX)
        await page.reload(); await page.wait_for_function(READY)
        loads = lambda: page.evaluate("ex=>RWDB.get('programs','recap-plan').then(p=>p.blocks.flatMap(b=>b.days.flatMap(d=>d.items.filter(i=>i.exId===ex).map(i=>i.load))))", EX)

        # 1. The recap button saves right there; no Coach screen, no card to find.
        await page.goto(BASE + "/#session/recap-1")
        use = page.get_by_role("button", name="Use 25 lb next time")
        await expect(use).to_be_visible(timeout=10000)
        await use.click()
        await expect(page.locator(".next-time [data-next-status]")).to_contain_text(re.compile(r"Saved: Dumbbell lateral raise at 25 lb on \w+s, weeks? "))
        assert page.url.endswith("#session/recap-1"), page.url
        # Weeks already past keep their weight; this week onward changes.
        assert "25 lb" in await loads(), await loads()
        await expect(page.locator(".next-time")).to_contain_text("✓ Saved")
        await page.locator(".toast").get_by_role("button", name=re.compile("Undo")).click()
        await expect(page.locator(".toast")).to_contain_text("Undone")
        assert "25 lb" not in await loads(), await loads()
        print("  ok 'Use 25 lb next time' saves in place, says which weeks changed, stays on the recap, and Undo puts it back")

        # 2. A typed yes answers a waiting card through beyondrep_review, in the athlete's own words.
        await page.goto(BASE + "/#coach"); await page.locator("#coachIn").wait_for()
        day = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][info["dow"]]
        async def say(words, text):
            reply["text"] = text
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=15000)
            await page.wait_for_timeout(500)
        await say("set my lateral raises to 25 lb from now on", TOOLS([{"tool": "plan_edit", "scope": "program", "days": [{"day": day, "mode": "update", "items": [{"exercise": "Dumbbell lateral raise", "load": "25 lb"}]}]}]))
        card = page.locator("#chat .cc-card").last
        await expect(card.locator("[data-act=coachChangeConfirm]")).to_be_visible()
        # Coach may not approve with words the athlete didn't type.
        await say("hmm what do you think", TOOLS([{"tool": "review", "decision": "confirm", "agreed": "yes save it"}]))
        assert "25 lb" not in await loads(), await loads()
        await expect(card.locator("[data-act=coachChangeConfirm]")).to_be_visible()
        await say("I approve it. I don't see where there's a button or anything", TOOLS([{"tool": "review", "decision": "confirm", "agreed": "I approve it"}]))
        await expect(card).to_contain_text("Saved", timeout=10000)
        assert "25 lb" in await loads(), await loads()
        print("  ok a typed 'I approve it' saves the waiting card; Coach can't approve with words the athlete didn't type")

        # 2b. The answer counts wherever it sits among the steps, and the other steps wait for it (Codex P2s on #1321).
        await say("make it 28 lb instead", TOOLS([{"tool": "plan_edit", "scope": "program", "days": [{"day": day, "mode": "update", "items": [{"exercise": "Dumbbell lateral raise", "load": "28 lb"}]}]}]))
        card = page.locator("#chat .cc-card").last
        await expect(card.locator("[data-act=coachChangeConfirm]")).to_be_visible()
        await say("not sure yet", TOOLS([{"tool": "navigate", "screen": "fuel"}, {"tool": "review", "decision": "confirm", "agreed": "yes do it"}]))
        assert (await page.evaluate("location.hash")).startswith("#coach"), "a step ran after a failed answer"
        assert "28 lb" not in await loads(), await loads()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("didn't do the other steps")
        reply["text"] = TOOLS([{"tool": "navigate", "screen": "fuel"}, {"tool": "review", "decision": "confirm", "agreed": "yes do it"}])
        await page.locator("#coachIn").fill("yes do it and show me nutrition"); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("()=>location.hash.startsWith('#fuel')", timeout=15000)
        assert "28 lb" in await loads(), await loads()
        await page.goto(BASE + "/#coach"); await page.locator("#coachIn").wait_for()
        print("  ok an answer sent after another step still saves the card first; a failed answer stops the other steps")

        # 3. A waiting card scrolled out of sight shows as a bar with its own Save and Cancel; **bold** renders.
        await say("and make it 30 lb", TOOLS([{"tool": "plan_edit", "scope": "program", "days": [{"day": day, "mode": "update", "items": [{"exercise": "Dumbbell lateral raise", "load": "30 lb"}]}]}]))
        await say("question 0", "Check **Plans → Edit** for it. " + "More detail here. " * 6)
        await expect(page.locator("#chat .msg.a b", has_text="Plans → Edit").first).to_be_visible()
        assert "**" not in await page.locator("#chat .msg.a").last.inner_text()
        # Scroll the waiting card out of sight the way a long chat does: more messages, then scroll to the latest
        # (every scrolling container, since the chat scrolls differently across screen sizes).
        TO_BOTTOM = "()=>{for(const el of [document.scrollingElement,...document.querySelectorAll('*')])if(el&&el.scrollHeight>el.clientHeight+4&&getComputedStyle(el).overflowY!=='visible'||el===document.scrollingElement)el.scrollTop=el.scrollHeight;}"
        OUT = "el=>{const r=el.getBoundingClientRect();return r.bottom<0||r.top>innerHeight}"
        for i in range(1, 30):
            await page.evaluate(TO_BOTTOM); await page.wait_for_timeout(250)
            if await page.locator("#chat .cc-card").last.evaluate(OUT): break
            await say(f"question {i}", "More detail here. " * 8)
        assert await page.locator("#chat .cc-card").last.evaluate(OUT), "card should be out of view here"
        bar = page.locator("#coachPendingBar")
        assert await page.locator("#chat .cc-card").last.evaluate("el=>{const r=el.getBoundingClientRect();return r.bottom<0||r.top>innerHeight}"), "card should be out of view here"
        await expect(bar).to_be_visible()
        await expect(bar).to_contain_text("Waiting for your OK")
        await bar.locator("[data-act=coachPendingConfirm]").click()
        await expect(bar).to_be_hidden(timeout=10000)
        assert "30 lb" in await loads(), await loads()
        print("  ok a waiting card out of sight shows above the message box and saves from there")
        assert not errors, errors
        await b.close()
        print("PASS coach_approvals_accept")

asyncio.run(main())
