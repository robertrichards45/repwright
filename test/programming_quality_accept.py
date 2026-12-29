"""Advanced programming through the real plan builder: the owner's 5-day plan (cycling, weights and other cardio) and
full-gym plans have no redundant movements in a session, lifting comes before cardio for strength and muscle goals,
every day name says what it trains, and "I only train indoors" keeps outdoor exercises out. Each plan is checked with
RWBuilderQuality.programIssues on what the preview shows. Deterministic: no AI, no network."""
import asyncio, json, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
GYM = ["bb", "rk", "bn", "db", "cb", "mc", "pb", "lp", "sm", "kb", "bd", "bk", "tm", "rw", "el", "ez"]
OWNER = ["db", "bn", "cb", "bk", "tm", "el", "pb", "bd", "mc"]

READ = """()=>{const phase=document.querySelector('.builder-phase');
  return [...phase.querySelectorAll('.builder-session-title')].map((t,i)=>{const list=t.closest('.list');
    return {title:t.querySelector('b').textContent, dow:i+1,
      items:[...list.querySelectorAll('.li[data-ex]')].map(li=>({id:li.dataset.ex, kind:li.dataset.kind, name:li.querySelector('.builder-ex>span').firstChild.textContent.trim()}))};});}"""
ISSUES = """([days, goal])=>{const slug=n=>n.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const m=new Map(RW.EX_RAW.map(([n,mm,s,e,p])=>[slug(n),{id:slug(n),n,m:mm,p,e}]));
  const blocks=[{days:days.map(d=>({dow:d.dow, name:d.title.replace(/^\\w+day · /,''), items:d.items.filter(i=>i.kind!=='warmup').map(i=>({ex:i.name, exId:i.id, kind:i.kind}))}))}];
  return RWBuilderQuality.programIssues(blocks,{goal},{lookup:id=>m.get(id)}).filter(i=>i.level==='hard').map(i=>i.text);}"""

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def select_four_weeks(page):
    # The public Customize action remembers the open state synchronously across
    # startup redraws, unlike a synthetic summary click followed by a toggle event.
    weeks = page.locator("#rwBuildWeeks")
    if not await weeks.is_visible():
        customize = page.locator("#rwBuildCustomize>summary")
        if await customize.is_visible():
            await customize.click()
        else:
            await page.locator("#rwBuildCustomize:not([open]) > summary").click()
    await expect(weeks).to_be_visible()
    await weeks.select_option("4")
    await expect(weeks).to_have_value("4")

async def build(page, profile, *, days=3, activities=None, notes="", split="auto"):
    base = {"goals": ["muscle"], "experience": "intermediate", "daysPerWeek": days, "sessionMin": 60, "equipment": GYM, "limits": [], "avoid": "",
            "noBodyweight": False, "activities": activities or [], "onlyActivities": False, "noWeights": False, "activityNotes": notes, "maxCardioBlock": ""}
    await page.evaluate("async p=>{const {S}=window.__rw.state;Object.assign(S.profile,p);S.avoidExercises=[];S.favorites=[];await RWDB.put('kv','state',S);}", {**base, **profile})
    await page.goto(BASE + "/#today"); await page.goto(BASE + "/#build"); await page.wait_for_selector("#rwBuildCustomize")
    if not await page.locator("#rwBuildCustomize[open]").count(): await page.locator("#rwBuildCustomize > summary").click()
    await page.locator("#rwBuildSplit").select_option(split)
    if notes: await page.locator("#rwBuildActivities").fill(notes)
    await page.get_by_role("button", name="Build my program", exact=True).click()
    await expect(page.get_by_role("heading", name="Review your plan")).to_be_visible()
    return await page.evaluate(READ)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(15000); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/"); await page.wait_for_function("()=>!!window.__rw?.state.S&&!!window.RWBuilderQuality?.programIssues")
        cases = [("owner 5-day: cycling, weights, other cardio", {"goals": ["general"], "equipment": OWNER}, 5, ["cycling", "weights", "cardio"], "general"),
                 ("strength 4-day full gym", {"goals": ["strength"]}, 4, [], "strength"),
                 ("muscle 6-day full gym with cycling", {"goals": ["muscle"], "sessionMin": 75}, 6, ["cycling"], "muscle"),
                 ("fat loss 3-day dumbbells and treadmill", {"goals": ["fatloss"], "equipment": ["db", "bn", "tm", "bd"]}, 3, ["cardio"], "fatloss")]
        for label, profile, n, acts, goal in cases:
            days = await build(page, profile, days=n, activities=acts)
            hard = await page.evaluate(ISSUES, [days, goal])
            check(not hard, f"{label}: no hard programming defects {hard}")
            names = [d["title"] for d in days]
            check(all(re.search(r" — |Conditioning|Push|Pull|Legs", t) for t in names), f"{label}: every day name says what it trains ({names})")
            check(not any(re.search(r"(?:Cycling|Other cardio|Weights and strength machines) \d", t) for t in names), f"{label}: no activity-numbered names")
            if goal in ("strength", "muscle", "general"):
                for d in days:
                    kinds = [i["kind"] for i in d["items"] if i["kind"] != "warmup"]
                    if "cardio" in kinds and "strength" in kinds:
                        check(max(i for i, k in enumerate(kinds) if k == "strength") < min(i for i, k in enumerate(kinds) if k == "cardio"), f"{label}: {d['title']} lifts before cardio")
        days = await build(page, {"goals": ["conditioning"], "equipment": ["bw", "cy", "db"]}, days=3, activities=["cycling", "cardio"], notes="I only train indoors")
        names = [i["name"] for d in days for i in d["items"]]
        check(not any(re.search(r"outdoor", n, re.I) for n in names), f"indoor only: no outdoor exercises ({sorted(set(names))})")
        check("indoors only" in (await page.locator(".builder-answers").inner_text()), "indoor only: the preview says outdoor exercises were left out")
        await build(page, {"goals": ["strength"]}, days=4)
        plan_why = page.locator("details.builder-why", has_text="Why this plan is built this way").first
        await plan_why.locator("summary").click()
        why = await plan_why.inner_text()
        check("different movements" in why and "day between" in why, "Why this plan explains movement variety and leg recovery")
        # AI drafts: a mocked Coach draft with cardio first and three chest presses gets the same corrections.
        ai = await browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        balance_request = False
        over_budget = False
        split_response = ""
        async def route(r):
            url = r.request.url
            if not url.startswith(BASE + "/"): return await r.abort()
            if url == BASE + "/api/health": return await r.fulfill(json={"ok": True, "ai": True, "provider": "openai", "passcode": False})
            if url == BASE + "/api/ai":
                prompt = r.request.post_data_json["prompt"]
                intake, _ = json.JSONDecoder().raw_decode(prompt.split("Profile and planning answers: ", 1)[1])
                assert int(intake["minutes"]) + intake["warmupMinutes"] + intake["cooldownMinutes"] == int(intake["sessionMinutes"])
                assert intake["warmupMinutes"] > 0 and intake["cooldownMinutes"] > 0
                allowed = re.findall(r"([a-z0-9-]+): ([a-z]+)/", prompt)
                pick = lambda pats, n: [i for i, p in allowed if p in pats][:n]
                cardio = [i for i, p in allowed if p == "cardio" and "interval" not in i and "circuit" not in i][:1]
                lift = lambda i: {"id": i, "sets": 3, "repsMin": 6, "repsMax": 10, "restSeconds": 90, "rir": 2}
                if split_response.startswith("power"):
                    assert [d["focus"] for d in intake["sessionFocus"]] == ["Upper body","Lower body","Upper body","Lower body"]
                    assert intake["sessionFocus"][0]["trainingGoal"] != intake["sessionFocus"][2]["trainingGoal"]
                    upper=lift(pick({"hpush"},1)[0]); lower=lift(pick({"squat"},1)[0])
                    heavy=lambda item:{**item,"repsMin":10 if split_response=="powerWrong" else 5,"repsMax":12 if split_response=="powerWrong" else 8}
                    light=lambda item:{**item,"repsMin":8,"repsMax":12}
                    return await r.fulfill(json={"json":{"blocks":[{"days":[
                        {"items":[heavy(upper)]},{"items":[heavy(lower)]},{"items":[light(upper)]},{"items":[light(lower)]}
                    ]}]},"research":{"status":"baseline","sources":[]}})
                if split_response.startswith("hybrid"):
                    assert [d["focus"] for d in intake["sessionFocus"]] == ["Upper body","Lower body","Conditioning & core"]
                    finish=lift(pick({"core"},1)[0]) if split_response=="hybridWrong" else {"id":cardio[0],"minutes":15}
                    return await r.fulfill(json={"json":{"blocks":[{"days":[
                        {"items":[lift(pick({"hpush"},1)[0])]},{"items":[lift(pick({"squat"},1)[0])]},{"items":[finish]}
                    ]}]},"research":{"status":"baseline","sources":[]}})
                if split_response:
                    assert [d["focus"] for d in intake["sessionFocus"]] == ["Upper body","Lower body"]
                    upper=lift(pick({"hpush"},1)[0])
                    lower=lift(pick({"squat"},1)[0])
                    return await r.fulfill(json={"json":{"blocks":[{"days":[
                        {"items":[upper]},{"items":[upper if split_response=="wrong" else lower]}
                    ]}]},"research":{"status":"baseline","sources":[]}})
                elif over_budget:
                    items = [{"id":cardio[0],"minutes":min(45,int(intake["minutes"])-2)},lift(pick({"hpush"},1)[0])]
                elif balance_request:
                    assert not any(i.startswith("supported-balance") for i, _ in allowed)
                    items = [{"id": i, "sets": 2, "repsMin": 8, "repsMax": 10, "restSeconds": 90, "rir": 4}
                             for i in pick({"squat"}, 1) + pick({"hpush"}, 1) + pick({"hpull"}, 1)]
                else:
                    items = [{"id": cardio[0], "minutes": 12}] + [lift(i) for i in pick({"hpush", "ipush"}, 3) + pick({"hpull"}, 1) + pick({"vpush"}, 1)]
                return await r.fulfill(json={"json": {"blocks": [{"name": "x", "note": "", "days": [{"name": "x", "items": items}]}]}, "research": {"status": "baseline", "sources": []}})
            if "/api/" in url: return await r.abort()
            await r.continue_()
        await ai.route("**/*", route)
        apage = await ai.new_page(); apage.set_default_timeout(15000)
        apage.on("pageerror", lambda e: errors.append(str(e)))
        await apage.goto(BASE + "/#build"); await apage.wait_for_function("()=>!!window.__rw?.state.S")
        await apage.evaluate("""async()=>{const s=window.__rw.state.S;await RWDB.put('kv','state',{...s,settings:{...s.settings,aiConsent:true,aiConsentProvider:'openai'},
          profile:{...s.profile,age:35,goals:['muscle'],experience:'intermediate',equipment:['bb','bn','rk','db','bk'],limits:[],avoid:'',daysPerWeek:1,sessionMin:60,activities:[]}});}""")
        await apage.reload(); await apage.wait_for_selector("#rwBuildCustomize")
        await select_four_weeks(apage)
        await apage.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await apage.locator(".builder-build [data-premium=buildAI]").first.click()
        await expect(apage.get_by_role("heading", name="Review your plan")).to_be_visible()
        adays = await apage.evaluate(READ)
        kinds = [i["kind"] for i in adays[0]["items"] if i["kind"] != "warmup"]
        check(re.search(r"Upper body — hypertrophy \+ cardio", adays[0]["title"]), f"AI draft: the day is named for what it trains ({adays[0]['title']})")
        check(kinds[-1] == "cardio", f"AI draft: lifting moved ahead of cardio ({kinds})")
        hard = await apage.evaluate(ISSUES, [adays, "muscle"])
        check(not any("chest presses" in h for h in hard), f"AI draft: repeated chest presses removed ({[i['name'] for i in adays[0]['items']]})")
        check(await apage.locator(".builder-time-steps .builder-time-prep dd").first.inner_text() == "7 min" and
              await apage.locator(".builder-time-steps .builder-time-recovery dd").first.inner_text() == "4 min",
              "AI draft preserves the reserved preparation and cool-down")
        over_budget = True
        await apage.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await apage.locator(".builder-build [data-premium=buildAI]").first.click()
        failure = apage.locator("[data-build-failure]")
        await expect(failure).to_contain_text("warm-up and cool-down included")
        await expect(failure.get_by_role("button",name="Build on this device instead")).to_be_visible()
        check(await apage.evaluate("async()=> (await RWDB.all('programs')).length===0"), "an over-budget AI draft offers recovery without saving")
        over_budget = False
        split_response = "wrong"
        await apage.evaluate("""async()=>{const s=window.__rw.state.S;await RWDB.put('kv','state',{...s,profile:{...s.profile,daysPerWeek:2}});}""")
        await apage.reload(); await apage.wait_for_selector("#rwBuildSplit")
        # The builder draft is intentionally separate from the saved profile. Set
        # the visible schedule control before asking for a two-day split.
        await apage.locator("#rwBuildDays").select_option("2")
        await apage.locator("#rwBuildSplit").select_option("upperLower")
        await select_four_weeks(apage)
        await apage.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await apage.locator(".builder-build [data-premium=buildAI]").first.click()
        await expect(apage.locator("[data-build-failure]")).to_contain_text("did not match the lower body day")
        split_response = "right"
        await apage.get_by_role("button",name="Try again with Coach",exact=True).click()
        await expect(apage.get_by_role("heading",name="Review your plan")).to_be_visible()
        focused = await apage.evaluate(READ)
        check("Upper body" in focused[0]["title"] and "Lower body" in focused[1]["title"], "AI follows the selected split on every scheduled day")
        split_response = "powerWrong"
        await apage.locator("#rwBuildDays").select_option("4")
        await apage.locator("#rwBuildSplit").select_option("powerbuilding")
        await apage.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await apage.locator(".builder-build [data-premium=buildAI]").first.click()
        await expect(apage.locator("[data-build-failure]")).to_contain_text("distinct strength prescription")
        split_response = "powerRight"
        await apage.get_by_role("button",name="Try again with Coach",exact=True).click()
        await expect(apage.get_by_role("heading",name="Review your plan")).to_be_visible()
        focused = await apage.evaluate(READ)
        check(all("strength" in d["title"] for d in focused[:2]) and all("hypertrophy" in d["title"] for d in focused[2:]), "AI powerbuilding differentiates the phase emphasis")
        split_response = "hybridWrong"
        await apage.locator("#rwBuildDays").select_option("3")
        await apage.locator("#rwBuildSplit").select_option("upperLowerCardio")
        await apage.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await apage.locator(".builder-build [data-premium=buildAI]").first.click()
        await expect(apage.locator("[data-build-failure]")).to_contain_text("conditioning & core day")
        split_response = "hybridRight"
        await apage.get_by_role("button",name="Try again with Coach",exact=True).click()
        await expect(apage.get_by_role("heading",name="Review your plan")).to_be_visible()
        focused = await apage.evaluate(READ)
        check(any(item["kind"]=="cardio" for item in focused[-1]["items"]), "AI hybrid plan includes actual cardio on the conditioning day")
        split_response = ""
        # The same deterministic balance allocation applies to a valid mocked AI draft.
        balance_request = True
        await apage.evaluate("""async()=>{const s=window.__rw.state.S;await RWDB.put('kv','state',{...s,
          settings:{...s.settings,readinessCheckIn:false,guideAutoStart:false},
          profile:{...s.profile,age:72,goals:['general'],experience:'returning',limits:['impact'],daysPerWeek:1,
            outcome:'Improve balance and walking confidence',sessionMin:45}});}""")
        await apage.reload(); await apage.wait_for_selector("#rwBuildCustomize")
        await apage.locator("#rwBuildGoal").select_option("general")
        await apage.locator("#rwBuildExperience").select_option("returning")
        await apage.locator("#rwBuildDays").select_option("1")
        await apage.locator("#rwBuildSplit").select_option("auto")
        await select_four_weeks(apage)
        await apage.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await apage.locator(".builder-build [data-premium=buildAI]").first.click()
        await expect(apage.get_by_role("heading", name="Review your plan")).to_be_visible()
        balance_day = (await apage.evaluate(READ))[0]["items"]
        check(sum(i["id"].startswith("supported-balance") for i in balance_day)==1, "AI draft includes a supported balance drill")
        check(sum(i["kind"]=="strength" for i in balance_day)==3, "AI balance allocation retains the three strength movements")
        await expect(apage.locator(".builder-answers")).to_contain_text("Supported balance practice is included")
        await apage.get_by_role("button",name="Save & start plan",exact=True).click()
        await apage.wait_for_function("""async()=> (await RWDB.all('programs')).some(([,p])=>p.blocks?.some(b=>
          b.days.some(d=>d.items.some(i=>i.exId.startsWith('supported-balance')&&i.note.includes('support')))))""")
        await apage.wait_for_url("**/#today")
        await apage.goto(BASE+"/#plan")
        await apage.locator('[data-act="startDay"]').first.click()
        await apage.wait_for_url("**/#train")
        active = await apage.evaluate("()=>RWDB.get('kv','active')")
        balance = next(e for e in active["exercises"] if e["exId"].startswith("supported-balance"))
        check(balance["target"]["reps"]=="10 steps total" and "support" in balance["target"]["note"] and
              all(row["w"]=="" for row in balance["sets"]), "Train starts the supported drill with its exact steps, instructions and no weight")
        await ai.close()
        check(not errors, "no page errors: %s" % errors)
        await browser.close()
        print("PASS Advanced programming: no redundant movements, lifting before cardio, meaningful names, indoor only, strategy explained")

asyncio.run(main())
