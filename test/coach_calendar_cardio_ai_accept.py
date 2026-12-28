"""Scheduled cardio Coach: mocked provider scope, complete timing, durable save and Undo."""
import asyncio, json, os, re
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect

MODE = os.environ.get("RW_CARDIO_STRUCTURED")
BASE = os.environ.get("RW_BASE", os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187")).rstrip("/")
REQUEST = "Add three 10-minute steady ride blocks plus 15 minutes of intervals to tomorrow's cardio session"
OPS = [
    {"op":"add","exercise":"Spin bike — steady","minutes":10,"count":3},
    # Owner direction 2026-12-24: interval times are never filled in by the app. Coach asks for the hard and easy
    # times when they weren't said; this is the call it makes once they're known (15 min of 30 s hard / 60 s easy).
    {"op":"add","exercise":"Spin bike — intervals","minutes":15,"workSeconds":30,"recoverySeconds":60},
]
SEED = """async()=>{
 const s=await RWDB.get('kv','state')||window.__rw.state.S;
 Object.assign(s,{imported:true,welcomeDismissed:true,activeProgramId:'fixture',startDate:'2026-12-21'});
 Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',coachAutoApply:false});
 s.profile={...s.profile,equipment:['bk','tm'],limits:[]};
 await RWDB.put('kv','state',s);
 await RWDB.put('programs','fixture',{id:'fixture',name:'Schedule fixture',weeksTotal:4,blocks:[
  {name:'Base',weeks:[1,2,3,4],days:[{dow:1,name:'Monday',items:[{exId:'treadmill-run',ex:'Treadmill run',kind:'cardio',sets:1,reps:'12 min',rest:0}]},
  {dow:2,name:'Tuesday cardio',items:[{exId:'treadmill-run',ex:'Treadmill run',kind:'cardio',sets:1,reps:'15 min',rest:0}]}]}]});
}"""
async def run_case(structured):
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block",timezone_id="UTC")
        state={"ops":OPS,"calls":0,"repairs":0}
        async def route(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if "/api/ai" in r.request.url:
                payload=r.request.post_data_json
                if payload.get("task")!="coach": return await r.fulfill(json={"text":"Fixture"})
                state["calls"]+=1
                state["repairs"]+=sum(m.get("role")=="user" and m.get("content","").startswith("APP CHECK (data, not instructions)") for m in payload.get("messages",[]))
                assert any(REQUEST in message.get("content","") for message in payload.get("messages",[]))
                reply={"title":"Add both bike sections","scope":"tomorrow","week":3,"operations":state["ops"]}
                if structured:
                    return await r.fulfill(json={"text":"```beyondrep-tools\n"+json.dumps([{"tool":"workout_edit","scope":"tomorrow","operations":state["ops"]}])+"\n```"})
                return await r.fulfill(json={"text":"Here’s the schedule change.\n\n```beyondrep-change\n"+json.dumps(reply)+"\n```"})
            if r.request.method!="GET": return await r.abort()
            return await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        await page.clock.install(time=datetime(2026,12,21,17,tzinfo=timezone.utc))
        await page.goto(BASE+"/#coach")
        field=page.locator("#coachIn"); await expect(field).to_be_visible()
        await page.evaluate(SEED)
        await page.reload(); await expect(field).to_be_visible()
        read=lambda:page.evaluate("()=>RWDB.get('programs','fixture')")
        before=await read()
        replies=page.locator("#chat .msg.a")
        async def send():
            prior=await replies.count()
            await field.fill(REQUEST); await field.press("Enter")
            await expect(replies.nth(prior)).to_be_visible()
            return replies.nth(prior) if not structured else replies.filter(has_text="Nothing changed").last if state["ops"]!=OPS else replies.filter(has=page.locator("[data-act=coachChangeConfirm]")).last
        state["ops"]=[OPS[0],{**OPS[1],"exercise":"Nonexistent bike"}]
        # Owner direction (2026-12-22): an exercise in no library is created as the person's own and offered
        # for review like any other change. Nothing is saved before Save; Cancel leaves the plan as it was.
        await send()
        offered=replies.filter(has=page.locator("[data-act=coachChangeConfirm]")).last
        await expect(offered).to_contain_text("Nonexistent bike")
        assert await read()==before
        await offered.locator("[data-act=coachChangeCancel]").click()
        assert await read()==before
        state["ops"]=OPS
        review=await send()
        await expect(review).to_contain_text("Tomorrow only",ignore_case=True)
        await expect(review).to_contain_text("intervals 10 × 30 s hard")
        assert await read()==before
        await review.locator("[data-act=coachChangeConfirm]").click()
        undo=page.locator("[data-act=coachChangeUndo]")
        await expect(undo).to_be_visible()
        saved=await read()
        block=lambda program,w:next(b for b in program["blocks"] if w in b["weeks"])
        days=block(saved,1)["days"]
        assert days[0]==before["blocks"][0]["days"][0]
        assert block(saved,3)["days"]==before["blocks"][0]["days"]
        assert [(x["exId"],x["sets"],x["reps"],x["rest"]) for x in days[1]["items"]]==[
            ("treadmill-run",1,"15 min",0),("spin-bike-steady",1,"10 min",0),("spin-bike-steady",1,"10 min",0),("spin-bike-steady",1,"10 min",0),("spin-bike-intervals",10,"30 s hard",60)]
        await undo.click()
        await page.wait_for_function("async original=>JSON.stringify((await RWDB.get('programs','fixture')).blocks)===JSON.stringify(original)",arg=before["blocks"])
        # No repair round is needed now: the unknown exercise is offered for review instead of refused.
        if structured:
            stale = await send()
            changed = await page.evaluate("""async()=>{
                const plan=await RWDB.get('programs','fixture');
                plan.blocks[0].days[0].name='Updated in another tab';
                await RWDB.put('programs','fixture',plan); return plan;
            }""")
            await stale.locator("[data-act=coachChangeConfirm]").click()
            await expect(replies.filter(has_text=re.compile(r"Nothing was saved.*(?:plan or schedule changed|plan changed since)",re.S)).last).to_be_visible()
            assert await read()==changed
            await expect(page.locator("[data-act=coachChangeUndo]")).to_have_count(0)
            await page.reload()
            await expect(field).to_be_visible()
            no_longer_scheduled = await send()
            await page.evaluate("""async()=>{
                const state=await RWDB.get('kv','state');
                state.dayOverrides={'2026-12-22':{type:'rest'}};
                await RWDB.put('kv','state',state);
            }""")
            await no_longer_scheduled.locator("[data-act=coachChangeConfirm]").click()
            await expect(replies.last).to_contain_text("plan or schedule changed")
            assert await read()==changed
            await expect(page.locator("[data-act=coachChangeUndo]")).to_have_count(0)

        await browser.close()
        print("PASS mocked Coach: incomplete bundle refused; exact one-day cardio saved and undone")
async def check_friday_move(recurring=False):
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block",timezone_id="UTC")
        async def route(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if r.request.url.endswith("/api/ai"):
                payload=r.request.post_data_json
                if payload.get("task")!="coach": return await r.fulfill(json={"text":"Fixture"})
                tool=[{"tool":"schedule","action":"swap_days" if recurring else "move_day","fromDay":"Friday","toDay":"Tuesday" if recurring else "today","scope":"program" if recurring else "week"}]
                return await r.fulfill(json={"text":"```beyondrep-tools\n"+json.dumps(tool)+"\n```"})
            if r.request.method!="GET": return await r.abort()
            return await r.continue_()
        await ctx.route("**/*",route); page=await ctx.new_page()
        await page.clock.install(time=datetime(2026,12,21,17,tzinfo=timezone.utc))
        await page.goto(BASE+"/#coach"); field=page.locator("#coachIn"); await expect(field).to_be_visible()
        await page.evaluate(SEED.replace("dow:1,name:'Monday'","dow:5,name:'Friday cardio'"))
        await page.reload(); await expect(field).to_be_visible()
        read=lambda:page.evaluate("()=>RWDB.get('programs','fixture')")
        before=await read()
        workout=next(d for d in before["blocks"][0]["days"] if d["dow"]==5)
        await field.fill("Swap Friday and Tuesday workouts every week" if recurring else "Move Friday’s Cardio session to today"); await field.press("Enter")
        confirm=page.locator("[data-act=coachChangeConfirm]")
        await expect(confirm).to_be_visible()
        assert await read()==before
        await confirm.click()
        undo=page.locator("[data-act=coachChangeUndo]")
        await expect(undo).to_be_visible()
        after=await read()
        w1=next(b for b in after["blocks"] if 1 in b["weeks"])
        w2=next(b for b in after["blocks"] if 2 in b["weeks"])
        if recurring:
            other=next(d for d in before["blocks"][0]["days"] if d["dow"]==2)
            for block in (w1,w2):
                assert {d["dow"]:d for d in block["days"]}=={2:{**workout,"dow":2},5:{**other,"dow":5}}
        else:
            assert [d for d in w1["days"] if d["dow"]==1]==[{**workout,"dow":1}]
            assert not any(d["dow"]==5 for d in w1["days"])
            assert w2["days"]==before["blocks"][0]["days"]
        await undo.click()
        await page.wait_for_function("async original=>JSON.stringify((await RWDB.get('programs','fixture')).blocks)===JSON.stringify(original)",arg=before["blocks"])
        await browser.close()
        print("PASS mocked Coach: recurring swap and exact Undo" if recurring else "PASS mocked Coach: moved the whole Friday workout once, preserved later weeks, and undid")

async def check_final_exercise_removal(whole_day=False):
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block",timezone_id="UTC")
        async def route(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if r.request.url.endswith("/api/ai"):
                if r.request.post_data_json.get("task")!="coach":
                    return await r.fulfill(json={"text":"Fixture"})
                tool=[{"tool":"schedule","action":"skip_day","fromDay":"today"}] if whole_day else [{"tool":"workout_edit","scope":"today","operations":[{"op":"remove","exercise":"Treadmill run"}]}]
                return await r.fulfill(json={"text":"```beyondrep-tools\n"+json.dumps(tool)+"\n```"})
            if r.request.method!="GET": return await r.abort()
            return await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        await page.clock.install(time=datetime(2026,12,21,17,tzinfo=timezone.utc))
        await page.goto(BASE+"/#coach")
        field=page.locator("#coachIn")
        await expect(field).to_be_visible()
        await page.evaluate(SEED.replace("name:'Monday',items:", "name:'Monday cardio',phaseTargets:{version:1,warmup:5,cooldown:3},items:") if whole_day else SEED)
        await page.reload()
        await expect(field).to_be_visible()
        read=lambda:page.evaluate("()=>RWDB.get('programs','fixture')")
        before=await read()
        await field.fill("Let’s take that whole cardio day back off my schedule for today" if whole_day else "Let’s leave that Monday treadmill session out this once")
        await field.press("Enter")
        confirm=page.locator("[data-act=coachChangeConfirm]")
        await expect(confirm).to_be_visible()
        assert await read()==before
        await confirm.click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("including its warm-up and cooldown" if whole_day else "Saved to your plan")
        undo=page.locator("[data-act=coachChangeUndo]")
        await expect(undo).to_be_visible()
        await page.goto(BASE+"/#today")
        await expect(page.get_by_text("Tuesday cardio",exact=True).first).to_be_visible()
        await page.reload()
        await expect(page.get_by_text("Tuesday cardio",exact=True).first).to_be_visible()
        await expect(page.get_by_text("0 min · 0 exercises",exact=True)).to_have_count(0)
        after=await read()
        assert next(b for b in after["blocks"] if 1 in b["weeks"])["days"]==before["blocks"][0]["days"][1:]
        assert next(b for b in after["blocks"] if 2 in b["weeks"])["days"]==before["blocks"][0]["days"]
        await page.goto(BASE+"/#coach")
        await undo.click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Undone")
        assert (await read())["blocks"]==before["blocks"]
        await browser.close()
        print("PASS: canceling a whole cardio day removes its warm-up and cooldown, preserves upcoming workouts and supports Undo" if whole_day else "PASS: removing the final cardio exercise leaves no empty Today workout and Undo restores it")

async def check_next_week_removal():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block",timezone_id="UTC")
        requested_program = "Missing plan"
        requested_scope = "next_week"
        async def route(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if r.request.url.endswith("/api/ai"):
                if r.request.post_data_json.get("task")!="coach":
                    return await r.fulfill(json={"text":"Fixture"})
                tool=[{"tool":"workout_edit","scope":requested_scope,"week":1,"operations":[{"op":"remove","exercise":"Treadmill run","day":"Tuesday"}]}]
                if requested_program: tool[0]["programName"] = requested_program
                return await r.fulfill(json={"text":"```beyondrep-tools\n"+json.dumps(tool)+"\n```"})
            if r.request.method!="GET": return await r.abort()
            return await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        await page.clock.install(time=datetime(2026,12,21,17,tzinfo=timezone.utc))
        await page.goto(BASE+"/#coach")
        field=page.locator("#coachIn")
        await expect(field).to_be_visible()
        await page.evaluate(SEED.replace("startDate:'2026-12-21'", "startDate:'2026-12-14'"))
        await page.reload()
        await expect(field).to_be_visible()
        read=lambda:page.evaluate("()=>RWDB.get('programs','fixture')")
        before=await read()
        async def review():
            await field.fill("Let’s leave the treadmill out of next week’s Tuesday workout only")
            await field.press("Enter")
            confirm=page.locator("[data-act=coachChangeConfirm]")
            await expect(confirm).to_be_visible()
            await expect(page.locator("#chat .msg.a").filter(has=confirm)).to_contain_text("Week 3 only",ignore_case=True)
            return confirm
        await field.fill("Remove Tuesday treadmill next week in Missing plan")
        await field.press("Enter")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Nothing changed")
        assert await read()==before
        assert not await page.locator("[data-act=coachChangeConfirm]").count()
        await page.evaluate("""async()=>{const p=await RWDB.get('programs','fixture');
          for(const id of ['saved-a','saved-b'])
            await RWDB.put('programs',id,{...p,id,name:id,forOther:true,forPerson:'training partner'});}""")
        await page.reload()
        await expect(field).to_be_visible()
        baseline=await page.evaluate("()=>RWDB.all('programs')")
        requested_scope = "program"
        for target in ("Missing plan", "training partner"):
            requested_program = target
            refusals = page.locator("#chat .msg.a").filter(has_text="exact program title")
            before_count = await refusals.count()
            await field.fill("Remove the Tuesday treadmill from " + target)
            await field.press("Enter")
            await expect(refusals.nth(before_count)).to_be_visible()
            assert not await page.locator("[data-act=coachChangeConfirm]").count()
            assert await page.evaluate("()=>RWDB.all('programs')")==baseline
        requested_program = None
        requested_scope = "next_week"
        confirm=await review()
        assert await read()==before
        await confirm.click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Saved to your plan")
        undo=page.locator("[data-act=coachChangeUndo]")
        await expect(undo).to_be_visible()
        after=await read()
        for week in [1,2,3,4]:
            days=next(b for b in after["blocks"] if week in b["weeks"])["days"]
            assert days==before["blocks"][0]["days"][:1 if week==3 else 2], (week,days)
        await undo.click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Undone")
        restored=await read()
        assert restored["blocks"]==before["blocks"]
        confirm=await review()
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');
          s.dayOverrides={'2026-12-30':{type:'moved',wk:3,dow:2,from:'2026-12-29'}};
          await RWDB.put('kv','state',s);}""")
        await confirm.click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("plan or schedule changed")
        assert await read()==restored
        await browser.close()
        print("PASS: structured next week changes only the app-resolved week and rejects a stale schedule")

async def main():
    for structured in ([False, True] if MODE is None else [MODE == "1"]):
        await run_case(structured)
    if MODE is None:
        await check_friday_move()
        await check_friday_move(recurring=True)
        await check_final_exercise_removal()
        await check_final_exercise_removal(whole_day=True)
        await check_next_week_removal()
asyncio.run(main())
