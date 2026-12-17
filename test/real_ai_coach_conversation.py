"""REAL-AI Coach conversation check (paid; never in CI). Runs typed Coach turns against a live BeyondRep server with its
real AI provider and checks behaviour, not wording:
  * every turn gets a non-empty reply;
  * the saved workout never changes unless the test confirms a reviewed change;
  * a reply that claims it already changed something ("I've added…", "Done, I updated…") must come with a saved change;
  * questions get an answer, change requests get a review card or a clarifying question;
  * on-device turns make no AI request.
Usage (owner only; uses the app passcode and costs a few cents per run):
  REPWRIGHT_LIVE_URL=https://repwright-production.up.railway.app REPWRIGHT_LIVE_PASSCODE=... python3 test/real_ai_coach_conversation.py
A hard cap stops the run after 30 AI requests."""
import asyncio, json, os, re, sys
from playwright.async_api import async_playwright

BASE = os.environ.get("REPWRIGHT_LIVE_URL", "").rstrip("/")
PASS = os.environ.get("REPWRIGHT_LIVE_PASSCODE", "")
CAP = int(os.environ.get("REPWRIGHT_LIVE_AI_CAP", "30"))
CLAIM = re.compile(r"\b(?:i(?:'ve| have)|i just|done[,.!]? i)\s+(?:added|changed|updated|saved|removed|swapped|replaced|logged|moved)\b", re.I)

SEED = """async(pass)=>{const now=Date.now();const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
 Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{units:'lb',aiConsent:true,aiPass:pass,guideAutoStart:false,automaticWorkoutReviews:false});
 s.profile={...(s.profile||{}),goals:['strength'],daysPerWeek:4,sessionMin:60,experience:'intermediate'};
 await RWDB.put('kv','state',s);
 await RWDB.put('sessions','rai-prev',{id:'rai-prev',source:'repwright',name:'Upper A',start:now-4*864e5,end:now-4*864e5+3600e3,swaps:[],
  exercises:[{uid:'p',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[1,2,3].map(i=>({id:'p'+i,t:'n',w:'175',u:'lb',r:'8',done:true,at:now-4*864e5+i*6e4}))}]});
 const sets=(p,w)=>[1,2,3].map(n=>({id:p+n,t:'n',w:String(w),u:'lb',r:'',done:false}));
 await RWDB.put('kv','active',{id:'rai',name:'Upper A',start:now-5*60e3,swaps:[],
 exercises:[{uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',role:'main',target:{sets:3,reps:'8',rest:90},sets:sets('b',180)},
  {uid:'r',exId:'seated-cable-row',name:'Seated cable row',kind:'strength',target:{sets:3,reps:'10',rest:60},sets:sets('r',100)},
  {uid:'c',exId:'dumbbell-biceps-curl',name:'Dumbbell biceps curl',kind:'strength',target:{sets:3,reps:'12',rest:60},sets:sets('c',25)}]});}"""

# (message, kind): kind "local" = must not call AI; "question" = an answer; "change" = review card or clarifying question.
TURNS = [
  ("what's up next", "local"),
  ("my shoulder feels a bit cranky today, what would you swap the bench press for?", "question"),
  ("why 8 reps and not 5 for bench?", "question"),
  ("yo can u chuck ten more pounds on the bar for me", "change"),
  ("honestly I'd rather do something easier on the shoulder instead of bench today", "change"),
  ("got eight at one eighty", "local"),
  ("is it bad that my grip is going on rows?", "question"),
  ("can you make my thursday workouts shorter from now on", "change"),
  ("how am I doing", "local"),
]

async def main():
    if not BASE or not PASS:
        print("SKIP real-AI conversation: set REPWRIGHT_LIVE_URL and REPWRIGHT_LIVE_PASSCODE (paid, owner-run).")
        return
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
        calls = []
        async def watch(route):
            req = route.request
            if req.url.startswith(BASE + "/api/ai") and req.method == "POST":
                if len(calls) >= CAP: return await route.abort()
                calls.append(req.url)
            await route.continue_()
        await ctx.route("**/*", watch)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S", timeout=30000)
        await page.evaluate(SEED, PASS); await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()", timeout=30000)
        await page.goto(BASE + "/#coach"); await page.wait_for_timeout(1500)
        snap = lambda: page.evaluate("async()=>JSON.stringify((await RWDB.get('kv','active'))?.exercises?.map(e=>[e.exId,e.skipped||'',e.sets.map(z=>[z.done,z.w,z.r])]))")
        failures, report = [], []
        for msg, kind in TURNS:
            before_calls, before = len(calls), await snap()
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(msg); await page.locator("#coachIn").press("Enter")
            try: await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n", arg=n, timeout=60000)
            except Exception: pass
            await page.wait_for_timeout(1500)
            reply = (await page.locator("#chat .msg.a").last.inner_text()).replace("\n", " | ") if await page.locator("#chat .msg.a").count() > n else ""
            sheet = await page.evaluate("()=>document.querySelector('#sheet .sheet')?.innerText||''")
            card = await page.locator("[data-act=coachChangeConfirm]").count()
            after = await snap(); used = len(calls) - before_calls
            problems = []
            if not reply and not sheet: problems.append("no reply")
            if kind == "local" and used: problems.append(f"{used} AI request(s) for an on-device turn")
            if kind != "local" and after != before and "Logged" not in reply: problems.append("workout changed without a confirmed review")
            if CLAIM.search(reply) and not re.search(r"SAVED CHANGE|Logged", reply): problems.append("claims a change that was not saved")
            if kind == "change" and not (card or sheet or "?" in reply): problems.append("change request got neither a review nor a question")
            report.append({"say":msg, "kind":kind, "ai_calls":used, "reply":reply[:300], "review":bool(card or sheet), "problems":problems})
            print(("FAIL " if problems else "ok   ") + f"[{kind}] {msg!r} -> {reply[:160]!r} {'(review shown)' if card or sheet else ''} {problems or ''}")
            if problems: failures.append(msg)
            if sheet: await page.keyboard.press("Escape"); await page.evaluate("()=>document.querySelector('#sheet [data-act=close]')?.click()")
            if card: await page.locator("[data-act=coachChangeCancel]").last.click(); await page.wait_for_timeout(500)
            await page.goto(BASE + "/#coach"); await page.wait_for_timeout(300)
        out = os.environ.get("REPWRIGHT_LIVE_REPORT", "/tmp/real_ai_coach_report.json")
        json.dump({"base":BASE, "ai_requests":len(calls), "turns":report}, open(out, "w"), indent=1)
        print(f"AI requests: {len(calls)} (cap {CAP}). Report: {out}")
        await b.close()
        if errors: print("PAGE ERRORS", errors); sys.exit(1)
        if failures: print("FAIL", failures); sys.exit(1)
    print("PASS real-AI Coach conversation: replies for every turn, no unconfirmed changes, no false completion claims")
asyncio.run(main())
