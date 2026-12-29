"""The plan builder as a trainer (owner, 2026-12-28), in the real app with a mocked AI. 1 one tap asks Coach, with age, sex,
weight, food, check-in, limits, training record and past pain in the request; 2 a weak first draft goes back once with the
reasons; 3 lighter weeks sit between the designed phases; 4 if Coach can't, the phone builds one and says so; 5 a plan for
someone else carries none of this person's record; 6 Coach chat gets the same facts and switched-off data stays out."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
def lift(id, sets=3, lo=5, hi=8): return {"id":id,"sets":sets,"repsMin":lo,"repsMax":hi,"restSeconds":120,"rir":2}
GOOD = [["back-squat","barbell-bench-press","chest-supported-dumbbell-row"],["seated-overhead-press-barbell","dumbbell-walking-lunge","dumbbell-curl"],["romanian-deadlift-barbell","incline-dumbbell-press","single-arm-dumbbell-row-bench-supported"]]
def plan(days, n): return {"blocks":[{"days":[{"items":[lift(i, 3 + k) for i in d]} for d in days]} for k in range(n)]}

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
        calls, mode = [], {"fail":False}
        async def route(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if u.endswith("/api/ai"):
                body = r.request.post_data_json; calls.append(body)
                if mode["fail"]: return await r.fulfill(status=502, json={"error":"bad gateway"})
                if body["task"] == "coach" and "wife" in body["messages"][-1]["content"]:
                    return await r.fulfill(json={"text":"On it.\n```beyondrep-tools\n"+json.dumps([{"tool":"program_build","forOther":True,"forPerson":"wife","goal":"general","daysPerWeek":3,"minutes":45,"weeks":6,"experience":"new","equipment":["db","bn"]}])+"\n```"})
                if body["task"] == "coach": return await r.fulfill(json={"text":"Looks fine."})
                n = len(json.loads(body["prompt"].split('"phases":')[1].split(',"totalWeeks"')[0]))
                # First draft: the lift that hurt comes back, so the trainer's check must send it back.
                days = [["back-squat","barbell-bench-press","barbell-curl"]] + GOOD[1:] if "first draft" not in body["prompt"] else GOOD
                return await r.fulfill(json={"json":plan(days, n),"research":{"status":"baseline","sources":[]}})
            if "/api/" in u: return await r.abort()
            await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#build"); await page.wait_for_function("()=>!!window.__rw?.state.S")
        async def seed(**settings):
            await page.evaluate("""async extra=>{const s=await RWDB.get('kv','state')||window.__rw.state.S,day=n=>{const d=new Date(Date.now()-n*864e5);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
              for(const n of [1,2,3])await RWDB.put('meals',day(n),[{id:'f'+n,name:'Oats',cal:1500,protein:70,carbs:1,fat:1}]);
              await RWDB.put('sessions','hurt1',{id:'hurt1',name:'Pull',start:Date.now()-3*864e5,end:Date.now()-3*864e5+3e6,exercises:[{exId:'barbell-curl',name:'Barbell curl',kind:'strength',skipped:'pain',sets:[]},
                {exId:'back-squat',name:'Back squat',kind:'strength',sets:[{id:'a',t:'n',w:'225',u:'lb',r:'5',done:true}]}]});
              await RWDB.put('kv','state',{...s,body:[{id:'b2',date:day(2),weight:188},{id:'b1',date:day(40),weight:196}],recoveryCheckIn:{sleepHours:5,fatigue:4,soreness:3,stress:3,pain:false,updatedAt:Date.now()},
                settings:{...s.settings,aiConsent:true,aiConsentProvider:'openai',nutritionOn:true,bodyOn:true,...extra},
                profile:{...s.profile,age:63,trainingSex:'male',heightIn:70,weightLb:190,goals:['strength'],experience:'intermediate',equipment:['bb','bn','rk','db'],limits:[],limitNotes:'left shoulder is stiff',avoid:'',daysPerWeek:3,sessionMin:60,
                  foodPreferences:{calories:2600,protein:180}}});}""", settings)
            await page.reload(); await page.wait_for_function("()=>!!window.__rw?.state.S")
        await seed()

        # 1–3
        await page.wait_for_selector("#rwBuildCustomize")
        await page.evaluate("()=>{const d=document.querySelector('#rwBuildCustomize');if(!d.open)d.querySelector('summary').click()}")
        await page.locator("#rwBuildWeeks").select_option("12")
        await page.locator("#rwBuildSplit").select_option("full")
        await page.get_by_role("button", name="Build my program", exact=True).click()
        preview = page.locator(".builder-preview"); await expect(preview).to_be_visible(timeout=20000)
        ai = [c for c in calls if c["task"] == "trainingPlan"]; assert len(ai) == 2, [c["prompt"][-900:] for c in ai]
        first, again = ai
        for want in ['"age":63','"sex":"Male"','"weightLb":190','"targetProteinG":180','"averageProteinGOnLoggedDays":70','"sleepHours":5','"weightLast90Days":{"from":196,"to":188,"unit":"lb"','"bodyWeight":{"unit":"lb","first":{"date"','left shoulder is stiff','"careWith"','Barbell curl','225 lb x 5','"lighterWeeksAddedByTheApp":[6]']:
            assert want in first["prompt"], (want, first["prompt"][:1800], first["prompt"][-2500:])
        assert "They are 63" in first["system"] and "Recovery is poor" in first["system"] and "work like an experienced, certified strength coach" in first["system"]
        assert "Barbell curl has hurt" in again["prompt"] and "Send the complete corrected plan" in again["prompt"], again["prompt"].split("in order.")[-1]
        text = await preview.inner_text(); assert "Lighter week" in text and "Barbell curl" not in text, text[:1500]
        await preview.get_by_role("button", name="Save for later", exact=True).click()
        await expect(page.get_by_text("Plan saved for later.", exact=True)).to_be_visible()
        saved = (await page.evaluate("()=>RWDB.all('programs')"))[-1][1]
        assert [w for b in saved["blocks"] for w in b["weeks"]] == list(range(1, 13)), [b["weeks"] for b in saved["blocks"]]
        light = next(b for b in saved["blocks"] if b["name"] == "Lighter week"); assert light["weeks"] == [6] and all(i["sets"] <= 2 for d in light["days"] for i in d["items"] if i["kind"] == "strength")
        assert saved["blocks"][-1]["days"][0]["items"][0]["sets"] > saved["blocks"][0]["days"][0]["items"][0]["sets"], "the plan moves on"

        # 4 Coach unavailable: the phone builds it and says so
        calls.clear(); mode["fail"] = True; await page.goto(BASE+"/#today"); await page.goto(BASE+"/#build")
        if await page.locator("#rwBuildCustomize[open]").count(): await page.locator("#rwBuildCustomize>summary").click()
        await page.get_by_role("button", name="Build my program", exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("your phone built it", timeout=30000); await expect(preview).to_be_visible()
        assert calls, "Coach was asked first"

        # 5 a plan for someone else
        calls.clear(); mode["fail"] = False
        await page.goto(BASE+"/#coach"); f = page.locator("#coachIn"); await f.fill("build my wife a plan"); await f.press("Enter")
        await page.locator("[data-act=coachChangeConfirm]").click(timeout=15000)
        for _ in range(100):
            if any(c["task"] == "trainingPlan" for c in calls): break
            await page.wait_for_timeout(100)
        other = next(c for c in calls if c["task"] == "trainingPlan"); other = other["prompt"] + other["system"]
        for secret in ['"age":63','left shoulder','careWith','They are 63','targetProteinG','225 lb']: assert secret not in other, secret
        await page.wait_for_timeout(500)

        # 6 Coach chat
        async def system():
            calls.clear(); await page.goto(BASE+"/#coach"); f = page.locator("#coachIn"); await f.fill("what do you think of how I train"); await f.press("Enter")
            for _ in range(100):
                hit = next((c for c in calls if c["task"] == "coach"), None)
                if hit: return hit["system"]
                await page.wait_for_timeout(100)
            raise AssertionError("Coach was never asked")
        s = await system(); assert '"age":63' in s and '"sex":"Male"' in s and '"averageProteinGOnLoggedDays":70' in s and "They are 63" in s
        assert "2 measurement days, latest" in s, s[s.find("Body:"):][:200]
        newest = await page.evaluate("async()=>(await RWDB.get('kv','state')).body.map(b=>b.date).sort().at(-1)"); assert f"latest {newest}" in s
        await seed(nutritionOn=False, bodyOn=False); s = await system(); assert "averageProteinG" not in s and "weightLast90Days" not in s
        # switched-off body data stays out of the builder's record too
        calls.clear(); await page.goto(BASE+"/#build"); await page.get_by_role("button", name="Build my program", exact=True).click()
        await expect(page.locator(".builder-preview")).to_be_visible(timeout=20000); sent = next(c for c in calls if c["task"] == "trainingPlan")["prompt"]
        assert '"bodyWeight"' not in sent and "weightLast90Days" not in sent and "averageProteinG" not in sent
        assert not errors, errors
        await browser.close()
    print("PASS plan builder as a trainer: whole record used, weak draft corrected, lighter weeks, honest fallback, privacy")
asyncio.run(main())
