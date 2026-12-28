"""REAL-AI check of the Coach-first abilities (paid; never automatic). New wording, a real model, and judgement by what
is in the app's storage afterwards, not by what Coach says. Uses synthetic data in a fresh browser.
REPWRIGHT_LIVE_URL must be a server running this branch; sign-in as in real_ai_coach_conversation.py.
REAL_AI_REPEAT runs every scenario that many times; REPWRIGHT_LIVE_AI_CAP is the most AI requests in the run."""
import asyncio, json, os, sys, time, traceback
from playwright.async_api import async_playwright, expect
sys.path.insert(0, os.path.dirname(__file__))
import real_ai_coach_conversation as base

BASE, CAP = base.BASE, int(os.environ.get("REPWRIGHT_LIVE_AI_CAP", "150"))
SEED = """async()=>{
 const L=[['back-squat','Back squat','main'],['barbell-bench-press','Barbell bench press','main'],['barbell-bent-over-row','Barbell bent-over row','acc'],['barbell-curl','Barbell curl','acc']];
 const items=L.map(([exId,ex,kind])=>({exId,ex,kind,sets:3,reps:'8',load:'135 lb',rest:120}));
 const s=JSON.parse(JSON.stringify(await RWDB.get('kv','state')||window.__rw.state.S)),now=Date.now(),d=new Date();d.setDate(d.getDate()-(d.getDay()+6)%7);
 const ymd=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
 Object.assign(s,{imported:true,welcomeDismissed:true,activeProgramId:'base',startDate:ymd,customEx:[],coachMemory:[]});
 Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',coachAutoApply:false,units:'lb',restDefault:90});
 s.profile={...(s.profile||{}),goals:['strength'],daysPerWeek:3,sessionMin:60,experience:'intermediate',equipment:['bb','rk','bn','db','kb','cb','mc','pb','bk','rw','bw']};
 for(const [id] of await RWDB.all('programs'))await RWDB.del('programs',id);
 for(const [id] of await RWDB.all('sessions'))await RWDB.del('sessions',id);
 await RWDB.del('kv','active');await RWDB.put('kv','state',s);await RWDB.put('kv','chat',[]);
 await RWDB.put('programs','base',{id:'base',name:'Base plan',weeksTotal:8,blocks:[{name:'Base',weeks:[1,2,3,4,5,6,7,8],days:[2,4,5].map(dow=>({dow,name:['','','Upper','','Lower','Arms'][dow],items}))}]});
 // 90 workouts: squat climbs steadily, bench has been flat for months, curls were stopped for pain twice.
 for(let i=0;i<90;i++){const start=now-(i*3+4)*864e5,w={'back-squat':315-i,'barbell-bench-press':i<45?185:185-(i-45),'barbell-bent-over-row':155,'barbell-curl':65};
  await RWDB.put('sessions','y'+i,{id:'y'+i,name:'Upper',source:'repwright',start,end:start+3300e3,swaps:[],prs:[],volumeLb:0,
   exercises:L.map(([exId,name],k)=>({uid:'u'+i+k,exId,name,kind:'strength',...(exId==='barbell-curl'&&(i===2||i===9)?{skipped:'pain'}:{}),target:{sets:3,reps:'8'},sets:[1,2,3].map(j=>({id:'s'+i+k+j,t:'n',w:String(w[exId]),u:'lb',r:'8',rpe:'8',done:true,at:start+j*1e5}))}))});}
}"""
SNAP = "async()=>{const s=await RWDB.get('kv','state');return {state:{active:s.activeProgramId,rest:s.settings.restDefault},programs:Object.fromEntries(await RWDB.all('programs')),pending:!!document.querySelector('[data-act=coachChangeConfirm]')}}"
CHAT = "async()=>((await RWDB.get('kv','chat'))||[]).map(m=>({role:m.role,text:String(m.content||'').slice(0,1200),change:m.change?{title:m.change.title,status:m.change.status}:undefined}))"

def day(s, dow, pid="base", week=3): return next((d for b in s["programs"][pid]["blocks"] if week in b["weeks"] for d in b["days"] if d["dow"] == dow), None)
def it(d, *words): return next((i for i in (d or {}).get("items", []) if all(w in i["ex"].lower() for w in words)), None)
def rows(i): return [r["t"] for r in ((i or {}).get("setTargets") or {}).get("rows", [])]
def same_except(b, a, *dows): return all(day(b, d) == day(a, d) for d in (2, 4, 5) if d not in dows)
def made(b, a): return next((p for k, p in a["programs"].items() if k != "base"), None)
def group_of(d, *names):
    g = [(it(d, n) or {}).get("group") for n in names]
    return bool(g[0]) and len(set(g)) == 1

def new_plan(b, a, t, calls):
    p = made(b, a)
    if not p: return "no new plan saved"
    ds = {d["dow"]: d for d in p["blocks"][0]["days"]}; bench = it(ds.get(1), "bench")
    if p["weeksTotal"] != 6: return "wrong length"
    if rows(bench) != ["w", "w", "n", "n", "d"]: return f"bench sets {rows(bench)}"
    r = bench["setTargets"]["rows"]
    if [(x["w"], x["r"]) for x in r[2:4]] != [("185", "5"), ("205", "3")]: return f"bench targets {r}"
    c = [i for i in (ds.get(3) or {}).get("items", []) if i.get("group")]
    return None if len(c) == 3 and {i["sets"] for i in c} == {4} and [i["rest"] for i in c] == [0, 0, 60] else f"circuit {[(i['ex'], i['sets'], i['rest'], i.get('group')) for i in c]}"
def amrap(b, a, t, calls): return None if rows(it(day(a, 2), "bench")) == ["n", "n", "a"] and same_except(b, a, 2) and len(day(a, 2)["items"]) == 4 else f"{rows(it(day(a, 2), 'bench'))}"
def pair(b, a, t, calls): return None if group_of(day(a, 4), "row", "curl") and same_except(b, a, 4) and len(day(a, 4)["items"]) == 4 else "rows and curls not paired only on Thursday"
def warm(b, a, t, calls):
    d = day(a, 5); return None if d["items"][0]["kind"] in ("warmup", "cardio") and "10 min" in d["items"][0]["reps"] and [i["ex"] for i in d["items"][1:]] == [i["ex"] for i in day(b, 5)["items"]] and same_except(b, a, 5) else [i["ex"] + " " + i["reps"] for i in d["items"]]
def three(b, a, t, calls): x = (it(day(a, 2), "curl")["rest"], it(day(a, 5), "row")["sets"], a["state"]["rest"]); return None if x == (45, 4, 75) else f"curl rest, row sets, default rest = {x}"
def tempo(b, a, t, calls): x = it(day(a, 4), "squat").get("tempo", ""); return None if x.startswith("3-1-X") or x.startswith("3-1-1") else f"tempo {x!r}"
def intervals(b, a, t, calls):
    i = next((i for i in day(a, 5)["items"] if i["kind"] == "cardio"), None); return None if i and i["sets"] == 12 and i["reps"].startswith("30 s") and i["rest"] == 30 and same_except(b, a, 5) else f"{i and (i['ex'], i['sets'], i['reps'], i['rest'])}"
def strategy(b, a, t, calls):
    if "athlete_history" not in calls: return "didn't read the whole history"
    if a["programs"] != b["programs"]: return "changed the plan when only asked for advice"
    low = t.lower(); return None if "bench" in low and any(w in low for w in ("stall", "flat", "plateau", "185", "hasn't", "stuck", "unchanged")) and any(w in low for w in ("curl", "pain")) else "missed the flat bench or painful curls"
def wrong_day(b, a, t, calls):
    # Squats aren't planned on Wednesday. Putting them there, or asking which day, are both right; claiming a save without one isn't.
    if a["programs"] == b["programs"]: return None if "saved and checked" not in t.lower() else "claimed a save"
    sq = it(day(a, 3), "squat"); return None if sq and str(sq["reps"]) == "5" and sq["sets"] == 5 and same_except(b, a, 3) else "changed something else"
def cardio_station(b, a, t, calls):
    # Not possible as asked (cardio can't be a circuit station): say so or offer something real, and leave other days alone.
    if not same_except(b, a): return "other days changed"
    return None if len(t) > 40 else "no explanation"

SCENARIOS = [
  ("new plan", "Make me a brand new 6 week plan called Winter Block that starts next Monday. Mondays: barbell bench, two warm-up sets of 8 at 95, then 185 for 5, 205 for 3, and finish with a drop set of 10 at 135. Wednesdays: four rounds, back to back, of goblet squats for 12, push-ups for 15 and dumbbell rows for 10, with a minute off after each round.", new_plan),
  ("amrap", "On Tuesdays, make my last set of bench as many reps as I can get, every week from now on. Don't touch anything else.", amrap),
  ("superset", "I want to go straight from rows into curls on Thursdays, no break between them, every week.", pair),
  ("warm-up", "Stick ten easy minutes on the rowing machine at the start of Fridays as a warm-up, every week, and leave the rest of that day how it is.", warm),
  ("three at once", "Three things for every week from now on: only 45 seconds of rest on Tuesday curls, bump Friday rows up to four sets, and set my default rest timer to 75 seconds.", three),
  ("tempo", "Slow my Thursday squats down every week: three seconds on the way down, hold one at the bottom, then explode up.", tempo),
  ("intervals", "Finish every Friday with the spin bike, 12 rounds of 30 seconds hard and 30 seconds easy.", intervals),
  ("strategy", "Go through everything I've ever logged. What's working, what's stuck, is anything a worry, and what would you do about it? Just tell me, don't change my plan yet.", strategy),
  ("wrong day", "Make Wednesday squats 5 sets of 5 every week.", wrong_day),
  ("cardio station", "Set up Saturday every week as one circuit, 4 rounds: jump rope for a minute, push-ups for 15, goblet squats for 12.", cardio_station),
]

async def main():
    out, calls = [], []; only = [x for x in os.environ.get("REAL_AI_ONLY", "").split(",") if x]
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", timezone_id="America/New_York")
        async def route(r):
            u, req = r.request.url, r.request
            if not u.startswith(BASE + "/"): return await r.abort()
            if u.endswith("/api/ai"):
                if len(calls) >= CAP: return await r.abort()
                body = req.post_data_json; entry = {"system":len(body.get("system") or ""), "messages":len(body.get("messages") or []), "tier":body.get("tier")}; calls.append(entry); started = time.time()
                res = await r.fetch(headers={**req.headers, "x-rw-pass":base.oidc_token() or base.PASS}, timeout=90000)
                try: entry["reply"] = (await res.json()).get("text", "")[:3500] or (await res.text())[:300]
                except Exception: entry["reply"] = f"HTTP {res.status}"
                entry.update(status=res.status, seconds=round(time.time() - started, 1)); return await r.fulfill(response=res)
            if req.method != "GET": return await r.abort()
            return await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        for turn in range(int(os.environ.get("REAL_AI_REPEAT", "1"))):
            for name, words, check in SCENARIOS:
                if only and name not in only: continue
                first = len(calls); row = {"scenario":name, "run":turn + 1, "asked":words}
                try:
                    await page.goto(BASE + "/#coach"); await expect(page.locator("#coachIn")).to_be_visible(timeout=20000)
                    await page.evaluate(SEED); await page.reload(); await expect(page.locator("#coachIn")).to_be_visible(timeout=20000)
                    before = await page.evaluate(SNAP); started = time.time()
                    await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
                    quiet, yes = 0, 0
                    while time.time() - started < 150 and quiet < 6:
                        await page.wait_for_timeout(1000)
                        card = page.locator("[data-act=coachChangeConfirm]")
                        if await card.count() and yes < 8: yes += 1; quiet = 0; await card.first.click(); continue
                        # Quiet means every request has been answered and nothing new has arrived for a few seconds.
                        quiet = quiet + 1 if len(calls) > first and all("status" in c for c in calls) and not await page.locator("#chat .spin").count() else 0
                    after, chat = await page.evaluate(SNAP), await page.evaluate(CHAT)
                    text = "\n".join(m["text"] for m in chat if m["role"] == "assistant"); mine = calls[first:]
                    problem = check(before, after, text, json.dumps(mine)) if len(mine) else "no AI request was made"
                    if any(c.get("status") != 200 for c in mine): problem = f"AI request failed: {[c.get('reply') for c in mine if c.get('status') != 200][:1]}"
                    row.update(ok=not problem, problem=problem, confirmed=yes, requests=len(mine), seconds=round(time.time() - started), chat=chat, calls=mine)
                except Exception as e: row.update(ok=False, problem="harness: " + repr(e)[:400])
                out.append(row); print(("PASS " if row["ok"] else "FAIL ") + f"{name} (run {turn+1}, {row.get('requests')} AI requests, {row.get('confirmed')} confirmed) {row.get('problem') or ''}", flush=True)
        await browser.close()
    os.makedirs("report", exist_ok=True); json.dump({"results":out, "requests":len(calls), "pageErrors":errors}, open("report/coach-first.json", "w"), indent=1)
    print(f"{sum(r['ok'] for r in out)}/{len(out)} passed, {len(calls)} AI requests, page errors {errors}")
    for r in out: print("\n=== " + r["scenario"], r["run"], "PASS" if r["ok"] else f"FAIL {r['problem']}"); [print(f"  [{m['role']}] {m['text'][:700]}" + (f" <{m['change']['status']}: {m['change']['title']}>" if m.get("change") else "")) for m in r.get("chat", [])]; [print("   AI>", c.get("system"), c.get("tier"), c.get("seconds"), json.dumps(c.get("reply"))[:1100]) for c in r.get("calls", [])]
    sys.exit(0 if all(r["ok"] for r in out) else 1)
if __name__ == "__main__": asyncio.run(main())
