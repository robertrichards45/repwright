"""Owner P0 (2026-12-21): "add a cardio day on top of my regular five-day work week" with the AI available.
The provider (mocked) answers with the general plan editor, in the shape ai-provider.js produces from a native
beyondrep_plan_edit call. The app must read that tool in typed chat (a hand-kept tool list once dropped it), review it,
save it on confirm through the verified program write, leave Monday–Friday exactly as they were, and offer Undo."""
import asyncio, json, os
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
REQUEST = "Add a cardio day on top of my regular five-day work week"
LIFT = lambda ex_id, name: {"exId":ex_id, "ex":name, "kind":"main", "sets":3, "reps":"8", "load":"", "rest":120}
DAYS = [
    {"dow":1, "name":"Push", "items":[LIFT("barbell-bench-press", "Barbell bench press")]},
    {"dow":2, "name":"Pull", "items":[LIFT("seated-cable-row", "Seated cable row")]},
    {"dow":3, "name":"Legs", "items":[LIFT("back-squat", "Back squat")]},
    {"dow":4, "name":"Upper", "items":[LIFT("barbell-bench-press", "Barbell bench press")]},
    {"dow":5, "name":"Lower", "items":[LIFT("back-squat", "Back squat")]},
]
SEED = """async(days)=>{
 const s=await RWDB.get('kv','state')||window.__rw.state.S;
 Object.assign(s,{imported:true,welcomeDismissed:true,activeProgramId:'five',startDate:'2026-12-21'});
 s.profile={...s.profile,equipment:["rw","db"]};
 Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',coachAutoApply:false});
 await RWDB.put('kv','state',s); await RWDB.put('kv','chat',[]);
 await RWDB.put('programs','five',{id:'five',name:'Five-day split',weeksTotal:4,blocks:[{name:'Base',weeks:[1,2,3,4],days}]});
}"""
TOOL = {"tool":"plan_edit", "scope":"program", "summary":"Saturday cardio every week",
        "days":[{"day":"Saturday", "mode":"replace", "name":"Cardio", "items":[{"exercise":"Rowing machine — steady", "kind":"cardio", "minutes":30}]}]}

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", timezone_id="UTC")
        calls = []
        async def route(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if "/api/ai" in u:
                body = r.request.post_data_json
                if body.get("task") != "coach": return await r.fulfill(json={"text":"Fixture"})
                calls.append(body)
                assert body.get("unifiedTools") is True, "typed chat offers the shared tool registry"
                return await r.fulfill(json={"text":"I'll add a Saturday cardio day.\n```beyondrep-tools\n"+json.dumps([TOOL])+"\n```", "nativeTools":True})
            if r.request.method != "GET": return await r.abort()
            return await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time=datetime(2026,12,21,17,tzinfo=timezone.utc))
        await page.goto(BASE+"/#coach")
        field = page.locator("#coachIn"); await expect(field).to_be_visible()
        await page.evaluate(SEED, DAYS)
        await page.reload(); await expect(field).to_be_visible()
        read = lambda: page.evaluate("()=>RWDB.get('programs','five')")
        before = await read()

        await field.fill(REQUEST); await field.press("Enter")
        confirm = page.locator("[data-act=coachChangeConfirm]")
        await expect(confirm).to_have_count(1, timeout=15000)
        assert len(calls) == 1, "the request went to the AI instead of a narrower local handler"
        assert await read() == before, "nothing saved before the athlete confirms"
        card = page.locator("#chat .msg.a").filter(has=confirm).last
        await expect(card).to_contain_text("Saturday")
        await expect(card).to_contain_text("Rowing machine")

        await confirm.click()
        await expect(page.locator("[data-act=coachChangeUndo]")).to_be_visible()
        after = await read()
        days = [d for b in after["blocks"] for d in b["days"]]
        sat = [d for d in days if d["dow"] == 6]
        assert sat and all(d["items"][0]["exId"] == "rowing-machine-steady" and d["items"][0]["reps"] == "30 min" for d in sat), sat
        for b in after["blocks"]:
            assert [d for d in b["days"] if d["dow"] != 6] == DAYS, ("Monday–Friday unchanged", b["days"])
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Saved and checked")
        assert "Coach asked for an action the app doesn’t have" not in await page.locator("#chat").inner_text()

        await page.locator("[data-act=coachChangeUndo]").click()
        await page.wait_for_function("async()=>{const p=await RWDB.get('programs','five');return !p.blocks.some(b=>b.days.some(d=>d.dow===6));}", timeout=5000)
        # A reviewed plan becomes stale when the active occurrence changes,
        # even if Train came from another tab and Coach's in-memory plan didn't.
        await field.fill(REQUEST); await field.press("Enter")
        await expect(confirm).to_have_count(1)
        await page.evaluate("""async()=>RWDB.put('kv','active',
          {id:'late',name:'Cardio started',programId:'five',wk:1,dow:6,exercises:[],start:Date.now()})""")
        await confirm.click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Nothing was saved")
        assert not any(d["dow"]==6 for b in (await read())["blocks"] for d in b["days"])
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["id"]=="late"
        await page.evaluate("()=>RWDB.put('kv','active',null)")
        await page.reload(); await expect(field).to_be_visible()
        await field.fill(REQUEST); await field.press("Enter")
        await expect(confirm).to_have_count(1)
        await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');s.profile={...s.profile,equipment:['db']};
          await RWDB.put('kv','state',s);}""")
        await confirm.click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Nothing was saved")
        assert not any(d["dow"]==6 for b in (await read())["blocks"] for d in b["days"])
        await page.reload(); await expect(field).to_be_visible()
        await field.fill(REQUEST); await field.press("Enter")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("doesn’t fit the saved equipment")
        assert not await confirm.count()
        assert not any(d["dow"]==6 for b in (await read())["blocks"] for d in b["days"])
        await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');s.profile={...s.profile,equipment:['rw','db']};
          s.dayOverrides={'2026-12-26':{type:'moved',wk:1,dow:3,from:'2026-12-23'}};
          await RWDB.put('kv','state',s);}""")
        await page.reload(); await expect(field).to_be_visible()
        await field.fill(REQUEST); await field.press("Enter")
        # Owner report 2026-12-24: a moved workout no longer blocks the whole edit. Week 1's Saturday is taken by the
        # moved Wednesday workout, so the new Saturday starts the week after and the review says so.
        await expect(confirm).to_have_count(1)
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Saturday")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("weeks 2–4")
        assert not any(d["dow"]==6 for b in (await read())["blocks"] for d in b["days"]), "nothing is saved before Save"
        assert not errors, errors
        await ctx.close(); await browser.close()
    print("PASS Chromium: the AI's general plan edit adds a Saturday cardio day to a five-day plan from typed chat, reviewed, verified, Mon–Fri untouched, and undone")

asyncio.run(main())
