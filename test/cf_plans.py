"""Trainer check: the plan builder on real AI for five made-up people, then the 50 conversations. Prints every plan and its cost."""
import asyncio, json, os, sys, time, urllib.request
from playwright.async_api import async_playwright, expect
sys.path.insert(0, os.environ.get("CF_TEST", "/app/test"))
from real_ai_coach_first import SEED, BASE, base
import real_ai_conversations as talks
def usd(): return json.load(urllib.request.urlopen(BASE + "/coach-first-usd", timeout=10))
PEOPLE = [
 ("true beginner, 58, bad knee, dumbbells, overweight", "12", {"experience":"new","age":58,"trainingSex":"female","heightIn":64,"weightLb":196,"goalWeightLb":165,"goals":["general"],"daysPerWeek":3,"sessionMin":40,"equipment":["db","bn","bw","bd"],"limits":["knee"],"limitNotes":"Right knee hurts on deep bends."}, False),
 ("experienced, muscle, stalled bench, painful curl", "8", {"experience":"advanced","age":34,"trainingSex":"male","heightIn":71,"weightLb":198,"goals":["muscle"],"daysPerWeek":4,"sessionMin":70}, True),
 ("experienced, strength, 3 days", "12", {"experience":"experienced","age":29,"trainingSex":"male","weightLb":205,"goals":["strength"],"daysPerWeek":3,"sessionMin":75}, True),
 ("66, coming back, home gym", "8", {"experience":"returning","age":66,"trainingSex":"male","weightLb":172,"goals":["general"],"daysPerWeek":3,"sessionMin":45,"equipment":["db","bn","bd","bw"]}, False),
 ("fat loss, eating low, short sleep", "6", {"experience":"intermediate","age":41,"trainingSex":"female","weightLb":178,"goalWeightLb":150,"goals":["fatloss"],"daysPerWeek":4,"sessionMin":45,"foodPreferences":{"calories":1900,"protein":140}}, True),
]
async def builder(only):
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for k, (who, weeks, prof, history) in enumerate(PEOPLE):
            if only and str(k) not in only: continue
            ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block", bypass_csp=True, timezone_id="America/New_York"); calls = []
            async def route(r):
                u = r.request.url
                if not u.startswith(BASE + "/"): return await r.abort()
                if u.endswith("/api/ai"):
                    t = time.time(); c = {"ask":r.request.post_data_json["prompt"].split("in order.")[-1]}; calls.append(c)
                    res = await r.fetch(headers={**r.request.headers, "x-rw-pass":base.PASS}, timeout=140000); c.update(status=res.status, s=round(time.time() - t, 1)); return await r.fulfill(response=res)
                return await (r.continue_() if r.request.method == "GET" else r.abort())
            await ctx.route("**/*", route); page = await ctx.new_page(); start = usd()
            try:
                await page.goto(BASE + "/#coach"); await expect(page.locator("#coachIn")).to_be_visible(timeout=20000); await page.evaluate(SEED, True)
                await page.evaluate("""async([p,history,low])=>{const s=await RWDB.get('kv','state');Object.assign(s.profile,p);s.settings.nutritionOn=true;s.activeProgramId=null;
                  if(!history)for(const [id] of await RWDB.all('sessions'))await RWDB.del('sessions',id);
                  if(low){s.recoveryCheckIn={sleepHours:5,fatigue:4,soreness:3,stress:4,pain:false,updatedAt:Date.now()};for(let n=1;n<9;n++){const d=new Date(Date.now()-n*864e5);await RWDB.put('meals',d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'),[{id:'f'+n,name:'Food',cal:1350,protein:75,carbs:120,fat:50}]);}}
                  await RWDB.put('kv','state',s)}""", [prof, history, k == 4])
                await page.goto(BASE + "/#build"); await page.reload(); await page.wait_for_selector("#rwBuildCustomize")
                await page.evaluate("()=>{const d=document.querySelector('#rwBuildCustomize');if(!d.open)d.querySelector('summary').click()}"); await page.locator("#rwBuildWeeks").select_option(weeks)
                await page.get_by_role("button", name="Build my program", exact=True).click(); await expect(page.locator(".builder-preview")).to_be_visible(timeout=280000)
                source = await page.locator(".builder-preview").inner_text(); toast = await page.locator(".toast").all_inner_texts()
                await page.locator(".builder-preview").get_by_role("button", name="Save for later", exact=True).click(); await page.wait_for_timeout(1500)
                plan = next(v for i, v in await page.evaluate("()=>RWDB.all('programs')") if i != "base")
                print(f"\n##### BUILDER {who} | ${usd()-start:.4f} | {[(c.get('status'), c.get('s')) for c in calls]} | {plan.get('source')} | {toast}")
                for c in calls[1:]: print("   SENT BACK:", c["ask"].split("same JSON format:")[-1].split("First draft:")[0][:900].strip())
                for bl in plan["blocks"]:
                    print("  --", bl["name"], bl["weeks"])
                    for d in bl["days"]: print("    ", d["dow"], d["name"], "|", "; ".join(f"{i['ex']} {i['sets']}x{i['reps']} r{i.get('rest')} [{i.get('load','')[:40]}]" for i in d["items"]))
                print("   QUALITY", plan.get("quality"))
            except Exception as e: print(f"\n##### BUILDER {who} HARNESS {repr(e)[:300]} | {calls and [(c.get('status'), c.get('s')) for c in calls]} {await page.locator('.toast').all_inner_texts()} {[c['ask'][-0:][:700] for c in calls[1:]]}", flush=True)
            sys.stdout.flush(); await ctx.close()
        await b.close()
want = os.environ.get("CF_BUILD", "all")
if want != "none": asyncio.run(builder([] if want == "all" else want.split(",")))
print("BUILDER DONE $", usd(), flush=True)
if os.environ.get("REAL_AI_ONLY") != "none":
    try: asyncio.run(talks.main())
    except SystemExit: pass
print("TRAINER CHECK DONE $", usd(), flush=True)
