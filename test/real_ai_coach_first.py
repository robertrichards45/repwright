"""REAL-AI check of the Coach-first abilities (paid; never automatic). New wording, a real model, and judgement by what
is in the app's storage afterwards, not by what Coach says. Uses synthetic data in a fresh browser.
REPWRIGHT_LIVE_URL must be a server running this branch; sign-in as in real_ai_coach_conversation.py.
REAL_AI_VOICE=1 also runs live voice: the app's own voice client and tools, connected to the real voice model in text
form (needs OPENAI_API_KEY and /coach-first-session, which only the isolated test server provides; docs/COACH_FIRST_REAL_AI.md).
REAL_AI_REPEAT runs every scenario that many times; REPWRIGHT_LIVE_AI_CAP is the most AI requests in the run."""
import asyncio, json, os, sys, time, traceback
from playwright.async_api import async_playwright, expect
sys.path.insert(0, os.path.dirname(__file__))
import real_ai_coach_conversation as base

BASE, CAP = base.BASE, int(os.environ.get("REPWRIGHT_LIVE_AI_CAP", "150"))
SEED = """async(split)=>{
 const L=[['back-squat','Back squat','main'],['barbell-bench-press','Barbell bench press','main'],['barbell-bent-over-row','Barbell bent-over row','acc'],['barbell-curl','Barbell curl','acc']];
 const items=L.map(([exId,ex,kind])=>({exId,ex,kind,sets:3,reps:'8',load:'135 lb',rest:120}));
 const I=(exId,ex,kind='acc',sets=3,reps='10',rest=90)=>({exId,ex,kind,sets,reps,load:'',rest});
 const SPLIT=[{dow:2,name:'Chest',items:[I('barbell-bench-press','Barbell bench press','main',4,'6',150),I('incline-dumbbell-press','Incline dumbbell press'),I('cable-fly-mid','Cable fly (mid)')]},
  {dow:4,name:'Back and biceps',items:[I('barbell-bent-over-row','Barbell bent-over row','main',4,'8',120),I('lat-pulldown-wide-grip','Lat pulldown (wide grip)'),I('barbell-curl','Barbell curl'),I('pec-deck-machine','Pec deck (machine)')]},
  {dow:5,name:'Legs',items:[I('back-squat','Back squat','main',4,'6',180),I('romanian-deadlift-barbell','Romanian deadlift (barbell)'),I('leg-extension-machine','Leg extension (machine)')]}];
 const s=JSON.parse(JSON.stringify(await RWDB.get('kv','state')||window.__rw.state.S)),now=Date.now(),d=new Date();d.setDate(d.getDate()-(d.getDay()+6)%7);
 const ymd=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
 Object.assign(s,{imported:true,welcomeDismissed:true,activeProgramId:'base',startDate:ymd,customEx:[],coachMemory:[]});
 Object.assign(s.settings,{aiPass:'set-by-the-test-route',liveVoiceConsent:true,coachMicMuted:false,aiConsent:true,aiConsentProvider:'openai',coachAutoApply:false,units:'lb',restDefault:90});
 s.profile={...(s.profile||{}),goals:['strength'],daysPerWeek:3,sessionMin:60,experience:'intermediate',equipment:['bb','rk','bn','db','kb','cb','mc','pb','bk','rw','bw','dp','lp','ez']};if(split)s.profile.goals=['muscle'];
 for(const [id] of await RWDB.all('programs'))await RWDB.del('programs',id);
 for(const [id] of await RWDB.all('sessions'))await RWDB.del('sessions',id);
 await RWDB.del('kv','active');await RWDB.put('kv','state',s);await RWDB.put('kv','chat',[]);
 await RWDB.put('programs','base',{id:'base',name:'Base plan',weeksTotal:8,blocks:[{name:'Base',weeks:[1,2,3,4,5,6,7,8],days:split?SPLIT:[2,4,5].map(dow=>({dow,name:['','','Upper','','Lower','Arms'][dow],items}))}]});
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
def amrap(b, a, t, calls): return None if rows(it(day(a, 2), "bench")) == ["n", "n", "a"] and it(day(a, 2), "bench")["reps"] == "8" and same_except(b, a, 2) and len(day(a, 2)["items"]) == 4 else f"{rows(it(day(a, 2), 'bench'))}"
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

# The finished week judged by the app's own trainer's check (public/builder-quality.js), run in the page.
REVIEW = """([before,after,brandNew,goal])=>{const slug=s=>s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
 const lib=RW.EX_RAW.map(([n,m,s,e,p])=>({id:slug(n),n,m,s,e,p})),by=new Map(lib.map(x=>[x.id,x]));
 const muscles={};for(const d of after[0].days)for(const i of d.items){const m=by.get(i.exId)?.m;if(m)muscles[m]=(muscles[m]||0)+Number(i.sets);}
 return {issues:RWBuilderQuality.coachReview(before,after,{goal,experience:'intermediate',minutes:60},{lookup:id=>by.get(id)||null,candidates:lib,brandNew,careful:new Set(['barbell-curl'])}).map(i=>i.text),muscle:Object.fromEntries(lib.map(x=>[x.id,x.m])),muscles};}"""
def at3(p): return next(b for b in p["blocks"] if 3 in b["weeks"])
def swapped(b, a, t, calls):
    old, new = [i["exId"] for i in day(b, 2)["items"]], [i["exId"] for i in day(a, 2)["items"]]; came = [i for i in new if i not in old]
    if len(came) == 1 and "incline" in came[0] and "press" in came[0]: return f"{came[0]} is another incline press"
    if "incline-dumbbell-press" in new or len(came) != 1 or len(new) != len(old): return f"chest day is now {new}"
    if a["review"]["muscle"].get(came[0]) != "chest": return f"{came[0]} isn't a chest exercise"
    return None if came[0] not in [i["exId"] for d in (4, 5) for i in day(b, d)["items"]] and same_except(b, a, 2) else f"{came[0]} was already in the plan"
def added(b, a, t, calls):
    old, new = [i["exId"] for i in day(b, 2)["items"]], [i["exId"] for i in day(a, 2)["items"]]; came = [i for i in new if i not in old]
    if len(came) != 1 or new[:1] != old[:1] or not set(old) <= set(new): return f"chest day is now {new}"
    if a["review"]["muscle"].get(came[0]) != "chest": return f"{came[0]} isn't a chest exercise"
    return None if came[0] not in [i["exId"] for d in (4, 5) for i in day(b, d)["items"]] and same_except(b, a, 2) and not a["review"]["issues"] else f"{came[0]}: {a['review']['issues']}"
def designed(b, a, t, calls):
    p = made(b, a)
    if not p: return "no plan saved"
    ds = [d for d in p["blocks"][0]["days"] if len(d["items"]) >= 3]
    if len(ds) != 4: return f"{len(ds)} training days"
    return None if len(a["review"]["issues"]) <= 1 else f"{a['review']['issues']}"
def repaired(b, a, t, calls):
    if a["programs"] == b["programs"]: return "changed nothing"
    ids = [i["exId"] for d in at3(a["programs"]["base"])["days"] for i in d["items"]]
    if "barbell-curl" in ids: return "left the curl that hurt twice"
    return None if len(ids) == len(set(ids)) and "back-squat" in ids and len(a["review"]["issues"]) <= 1 else f"{ids} {a['review']['issues']}"
QUALITY = [
  ("swap chest", "I'm bored of the incline press on Tuesdays. Give me something different for chest in its place, every week.", swapped),
  ("add chest", "My chest day feels thin. Add one more exercise to it every week, you choose what's best.", added),
  ("design plan", "Write me your own 8 week plan to build muscle: Monday, Tuesday, Thursday and Friday, about an hour each, full gym. You're the expert, pick every exercise, sets, reps and rest yourself and start it next Monday.", designed),
  ("fix my plan", "Look at everything I've logged and fix whatever isn't working in my plan, every week from now on. Go ahead and make the changes.", repaired),
]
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

# Live voice: the page's peer connection is replaced by a line to the real voice model, so everything on the phone's side
# (the tool queue, reviews, spoken yes, retries) is the app's own code. Words go in as text and come back as text.
PEER = """window.cfPeers=[];Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{const t={enabled:true,stop(){}};return {getTracks:()=>[t],getAudioTracks:()=>[t]};}});
 window.RTCPeerConnection=class{constructor(){cfPeers.push(this);}addTrack(){}createDataChannel(){return this.events={readyState:'open',send:d=>window.cfSend(d),close(){}};}
 async createOffer(){return {sdp:'v=0\\r\\nm=audio 9 x\\r\\n'};}async setLocalDescription(o){this.localDescription=o;}async setRemoteDescription(){this.events.onopen();}close(){}
 emit(o){this.events.onmessage({data:JSON.stringify(o)});}};"""
class Voice:
    def __init__(self, page): self.page, self.ws, self.said, self.tools, self.usd, self.busy, self.log = page, None, [], [], 0.0, 0, []
    async def open(self):
        import websockets, urllib.request
        await self.page.get_by_role("button", name="Talk to Coach", exact=True).first.click(); await self.page.wait_for_timeout(800)
        start = self.page.get_by_role("button", name="Start live voice", exact=True)
        if await start.count() and await start.first.is_visible() and await start.first.is_enabled(): await start.first.click()
        await self.page.wait_for_function("()=>window.cfPeers.length>0&&window.cfPeers.at(-1).localDescription", timeout=15000); await self.page.wait_for_timeout(1200)
        session = json.load(urllib.request.urlopen(BASE + "/coach-first-session", timeout=10)); model = session.pop("model"); self.model = model
        self.size = {"instructions":len(session["instructions"]), "tools":len(json.dumps(session["tools"]))}
        self.ws = await websockets.connect("wss://api.openai.com/v1/realtime?model=" + model, additional_headers={"Authorization":"Bearer " + os.environ["OPENAI_API_KEY"]}, max_size=None)
        session.pop("audio", None); session["output_modalities"] = ["text"]
        await self.ws.send(json.dumps({"type":"session.update", "session":session})); self.task = asyncio.create_task(self.listen())
    async def send(self, data):
        event = json.loads(data)
        if event.get("type") == "response.create": self.busy += 1
        if event.get("type") == "conversation.item.create" and event["item"].get("type") == "function_call_output": self.log.append("  <- " + event["item"]["output"][:900])
        if event.get("type") in ("response.create", "conversation.item.create") and self.ws: await self.ws.send(json.dumps({"type":"response.create"} if event["type"] == "response.create" else event))
    async def listen(self):
        async for raw in self.ws:
            e = json.loads(raw); t = e.get("type", "")
            if t == "error": self.log.append("  !! " + json.dumps(e.get("error"))[:500])
            if t == "response.function_call_arguments.done":
                self.tools.append(e.get("name", "") + " " + e.get("arguments", "")); self.log.append("  -> " + self.tools[-1][:900])
            if t == "response.output_text.done": self.said.append(e["text"]); self.log.append("  COACH: " + e["text"][:900]); e = {**e, "type":"response.output_audio_transcript.done", "transcript":e["text"]}
            if t == "response.done":
                self.busy = max(0, self.busy - 1); u = e["response"].get("usage") or {}; c = (u.get("input_token_details") or {}).get("cached_tokens", 0); i, k, o = (.6, .06, 2.4) if "mini" in self.model else (4, .4, 24)
                self.usd += (u.get("input_tokens", 0) - c) / 1e6 * i + c / 1e6 * k + u.get("output_tokens", 0) / 1e6 * o
                if e["response"].get("status") not in ("completed", None): self.log.append("  !! " + json.dumps(e["response"].get("status_details"))[:400])
            if t.startswith("response.") and not t.endswith(".delta"): await self.page.evaluate("e=>cfPeers.at(-1).emit(e)", e)
    async def say(self, words, n):
        item = f"said{n}"; self.log.append("  YOU: " + words)
        for e in ({"type":"input_audio_buffer.speech_started","item_id":item}, {"type":"input_audio_buffer.speech_stopped","item_id":item}, {"type":"conversation.item.input_audio_transcription.completed","item_id":item,"transcript":words}): await self.page.evaluate("e=>cfPeers.at(-1).emit(e)", e)
        await self.ws.send(json.dumps({"type":"conversation.item.create","item":{"type":"message","role":"user","content":[{"type":"input_text","text":words}]}})); self.busy += 1; await self.ws.send(json.dumps({"type":"response.create"}))
    async def close(self):
        if self.ws: self.task.cancel(); await self.ws.close()

async def voice_run(page, words, limit=150, decide=False):
    v = Voice(page); page.cf = v; started = time.time(); yes = quiet = asked = 0
    try:
        await v.open(); await v.say(words, 0)
        while time.time() - started < limit and quiet < 7:
            await page.wait_for_timeout(1000)
            waiting = await page.evaluate("async()=>((await RWDB.get('kv','chat'))||[]).findLast(m=>m.change)?.change.status==='pending'")
            quiet = 0 if v.busy else quiet + 1
            # Asked to choose and offered options out loud: a person answers. Recorded in the log as an extra turn.
            if not waiting and not yes and quiet >= 5 and not asked and decide and v.said and v.said[-1].rstrip().endswith("?"): asked = 1; quiet = 0; await v.say("you pick, whatever you think is best", 90)
            if waiting and quiet >= 2 and yes < 8: yes += 1; quiet = 0; await v.say("yes, do it", yes)
    finally: await v.close()
    return v, yes

def show(r):
    print("\n=== " + r["scenario"], r["run"], "PASS" if r["ok"] else f"FAIL {r['problem']}")
    [print(f"  [{m['role']}] {m['text'][:700]}" + (f" <{m['change']['status']}: {m['change']['title']}>" if m.get("change") else "")) for m in r.get("chat", [])]
    [print("   PLAN", *d) for d in (r.get("weeks") or [])]
    print("   VOICE $", r["voiceUsd"], r["voiceSize"], r["voiceModel"], *("\n" + x for x in r["log"])) if r.get("log") else [print("   AI>", c.get("system"), c.get("tier"), c.get("seconds"), json.dumps(c.get("reply"))[:1100]) for c in r.get("calls", [])]
    sys.stdout.flush()

async def main():
    out, calls = [], []; only = [x for x in os.environ.get("REAL_AI_ONLY", "").split(",") if x]
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", bypass_csp=True, timezone_id="America/New_York")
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
            if u.endswith("/api/live-coach"): return await r.continue_(headers={**req.headers, "x-rw-pass":base.oidc_token() or base.PASS})
            if req.method != "GET": return await r.abort()
            return await r.continue_()
        await ctx.route("**/*", route)
        voice = os.environ.get("REAL_AI_VOICE") == "1"
        page = await ctx.new_page(); page.cf = None
        async def relay(_source, data):
            if page.cf: await page.cf.send(data)
        if voice: await ctx.expose_binding("cfSend", relay); await ctx.add_init_script(PEER)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        for turn in range(int(os.environ.get("REAL_AI_REPEAT", "1"))):
            jobs = [("typed", *x) for x in SCENARIOS + QUALITY] + ([("voice", *x) for x in SCENARIOS + QUALITY if x[0] in ("new plan", "amrap", "superset", "three at once", "tempo", "intervals", "strategy", "swap chest", "add chest", "fix my plan")] if voice else [])
            for how, name, words, check in jobs:
                if only and name not in only and f"{how}:{name}" not in only: continue
                if how == "voice" and sum(r.get("voiceUsd", 0) for r in out) > 1.5: print("VOICE STOPPED at $1.50"); continue
                name = name if how == "typed" else "VOICE " + name; split = check in (swapped, added, designed, repaired)
                first = len(calls); row = {"scenario":name, "run":turn + 1, "asked":words}
                try:
                    await page.goto(BASE + "/#coach"); await expect(page.locator("#coachIn")).to_be_visible(timeout=20000)
                    await page.evaluate(SEED, split); await page.reload(); await expect(page.locator("#coachIn")).to_be_visible(timeout=20000)
                    before = await page.evaluate(SNAP); started = time.time()
                    quiet, yes, v = 0, 0, None
                    if how == "voice": v, yes = await voice_run(page, words, decide=check in (swapped, added, repaired))
                    else: await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
                    while how == "typed" and time.time() - started < 150 and quiet < 6:
                        await page.wait_for_timeout(1000)
                        card = page.locator("[data-act=coachChangeConfirm]")
                        if await card.count() and yes < 8: yes += 1; quiet = 0; await card.first.click(); continue
                        # Quiet means every request has been answered and nothing new has arrived for a few seconds.
                        quiet = quiet + 1 if len(calls) > first and all("status" in c for c in calls) and not await page.locator("#chat .spin").count() else 0
                    after, chat = await page.evaluate(SNAP), await page.evaluate(CHAT)
                    if split:
                        new = made(before, after) if check is designed else None
                        after["review"] = await page.evaluate(REVIEW, [[] if new else [at3(before["programs"]["base"])], [new["blocks"][0] if new else at3(after["programs"]["base"])], bool(new), "muscle"])
                    text = "\n".join(m["text"] for m in chat if m["role"] == "assistant"); mine = calls[first:]
                    if v: text += "\n" + "\n".join(v.said); mine = [{"status":200, "reply":x} for x in v.tools] or [{"status":200, "reply":""}]; row.update(voiceUsd=round(v.usd, 5), voiceSize=v.size, voiceModel=v.model, log=v.log)
                    row["weeks"] = [[d["name"], [f"{i['ex']} {i['sets']}x{i['reps']} rest {i.get('rest')}" + (f" [{i['group']}]" if i.get("group") else "") for i in d["items"]]] for d in ((made(before, after) or after["programs"]["base"])["blocks"][-1]["days"])] if split else None
                    problem = check(before, after, text, json.dumps(mine)) if len(mine) else "no AI request was made"
                    if any(c.get("status") != 200 for c in mine): problem = f"AI request failed: {[c.get('reply') for c in mine if c.get('status') != 200][:1]}"
                    row.update(ok=not problem, problem=problem, confirmed=yes, requests=len(mine), seconds=round(time.time() - started), chat=chat, calls=mine)
                except Exception as e: row.update(ok=False, problem="harness: " + repr(e)[:400])
                out.append(row); print(("PASS " if row["ok"] else "FAIL ") + f"{name} (run {turn+1}, {row.get('requests')} AI requests, {row.get('confirmed')} confirmed) {row.get('problem') or ''}", flush=True); show(row)
        await browser.close()
    os.makedirs("report", exist_ok=True); json.dump({"results":out, "requests":len(calls), "pageErrors":errors}, open("report/coach-first.json", "w"), indent=1)
    print(f"{sum(r['ok'] for r in out)}/{len(out)} passed, {len(calls)} AI requests, page errors {errors}")
    sys.exit(0 if all(r["ok"] for r in out) else 1)
if __name__ == "__main__": asyncio.run(main())
