"""'Review my plan' checks the whole plan against the athlete's own gym (owner, 2026-12-29: "I've already set my home gym
as my primary gym and the plan that he built previously had me doing machine work that I don't have access to, so when I
tell him review my plan: you should be able see if there's stuff in there that shouldn't be in there and offer
appropriate changes"). program_review now returns every planned exercise the fitness-profile equipment can't do, where
it's planned, and replacements of the same movement that fit; Coach gets that and can offer the swaps. Real app and
IndexedDB, mocked AI, external hosts blocked."""
import asyncio, json, os, re
from playwright.async_api import async_playwright, expect
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
TOOLS = lambda calls: "```beyondrep-tools\n" + json.dumps({"calls": calls}) + "\n```"


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        replies = []; prompts = []

        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE + "/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": True, "provider": "openai", "passcode": False})
            if "/api/ai" in u:
                prompts.append(r.request.post_data or "")
                return await r.fulfill(json={"text": replies.pop(0) if replies else "Here's what I found."})
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_function(READY)
        await page.evaluate(SEED, True)
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai'});
          s.profile={...s.profile,equipment:['db','bn']};
          const p=RWWorkoutLibrary.materializeProgram(RWWorkoutLibrary.listCatalog()[0].id,{newId:'gym-plan'});
          const day=p.blocks[0].days[0];
          day.items.push({exId:'leg-press-standard-stance',ex:'Leg press — standard stance',kind:'main',sets:3,reps:'10',rest:90});
          day.items.push({exId:'lat-pulldown-neutral-grip',ex:'Lat pulldown (neutral grip)',kind:'acc',sets:3,reps:'10',rest:90});
          p.preferences={...(p.preferences||{}),gear:['db','bn','lp','mc','cb']};
          await RWDB.put('programs',p.id,p);s.activeProgramId=p.id;s.startDate=new Date(Date.now()-864e5).toISOString().slice(0,10);
          await RWDB.put('kv','state',s);await RWDB.del('kv','active');}""")
        await page.reload(); await page.wait_for_function(READY)
        await page.goto(BASE + "/#coach"); await page.locator("#coachIn").wait_for()
        replies.extend([TOOLS([{"tool": "coach_analyze", "mode": "program_review"}]), "Two lifts need machines you don't have. Want me to swap them?"])
        n = await page.locator("#chat .msg.a").count()
        await page.locator("#coachIn").fill("review my plan"); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=20000)
        await page.wait_for_timeout(1500)
        seen = "\n".join(prompts)
        assert "Equipment check against their own gym" in seen, seen[-1500:]
        assert "Leg press — standard stance needs" in seen and "Lat pulldown (neutral grip) needs" in seen, seen[-1500:]
        assert "fits instead:" in seen and "Offer these swaps with beyondrep_plan_edit" in seen, seen[-1500:]
        # Only the two machine lifts are flagged (the plan's own exercises fit the home gym), and both get swaps that do.
        check = seen.split("Equipment check against their own gym")[1].split("Offer these swaps")[0]
        flagged = re.findall(r"(?:: |; )([^;:()]+(?: \([^)]*\))?) needs", check)
        assert sorted(f.strip() for f in flagged) == ["Lat pulldown (neutral grip)", "Leg press — standard stance"], (flagged, check)
        assert check.count("fits instead:") == 2, check
        # Read-only: the plan is unchanged until a swap is offered and accepted.
        items = await page.evaluate("async()=>(await RWDB.get('programs','gym-plan')).blocks[0].days[0].items.map(i=>i.exId)")
        assert "leg-press-standard-stance" in items and "lat-pulldown-neutral-grip" in items
        print("  ok 'review my plan' gives Coach the plan's exercises the home gym can't do, where they are, and fitting swaps")

        # Accepting a suggested swap applies it, even though the plan was built with machine gear (Codex P2 on #1331).
        swap_to = re.search(r"Leg press — standard stance needs .*?fits instead: ([^,;)]+)", check).group(1).strip()
        day = await page.evaluate("async()=>['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][(await RWDB.get('programs','gym-plan')).blocks[0].days[0].dow]")
        replies.extend([TOOLS([{"tool": "plan_edit", "scope": "program", "days": [{"day": day, "mode": "update", "items": [{"exercise": "Leg press — standard stance", "to": swap_to}]}]}]), "Done."])
        n = await page.locator("#chat .msg.a").count()
        await page.locator("#coachIn").fill(f"yes, swap the leg press for {swap_to.lower()}"); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=20000)
        await page.wait_for_timeout(800)
        cc = page.locator("#chat .cc-card").last
        if await cc.locator("[data-act=coachChangeConfirm]").count(): await cc.locator("[data-act=coachChangeConfirm]").click(); await page.wait_for_timeout(800)
        names = await page.evaluate("async()=>(await RWDB.get('programs','gym-plan')).blocks.flatMap(b=>b.days.flatMap(d=>d.items.map(i=>i.ex)))")
        assert swap_to in names and "Leg press — standard stance" not in names, (swap_to, names, (await page.locator("#chat").inner_text())[-600:])
        print(f"  ok accepting the suggested swap applies it: leg press -> {swap_to}")
        # No equipment saved: that can mean none or never filled in, so Coach is told what the plan uses and to ask.
        await page.evaluate("async()=>{const s=await RWDB.get('kv','state');s.profile={...s.profile,equipment:[]};await RWDB.put('kv','state',s);}")
        await page.goto("about:blank"); await page.goto(BASE + "/#coach"); await page.wait_for_function(READY); await page.locator("#coachIn").wait_for()
        prompts.clear(); replies.clear()
        replies.extend([TOOLS([{"tool": "coach_analyze", "mode": "program_review"}]), "Which of these do you have?"])
        n = await page.locator("#chat .msg.a").count()
        await page.locator("#coachIn").fill("review my plan"); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=20000)
        await page.wait_for_timeout(1500)
        seen = "\n".join(prompts)
        assert "lists no equipment" in seen and "Ask which of these they have" in seen and " needs " not in seen.split("lists no equipment")[1][:300], seen[-1500:]
        print("  ok with no equipment saved Coach is told to ask, not to flag everything")
        assert not errors, errors
        await b.close()
        print("PASS coach_plan_equipment_review_accept")

asyncio.run(main())
