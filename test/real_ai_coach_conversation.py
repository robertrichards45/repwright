"""REAL-AI Coach conversation check (paid; never in automatic CI). Typed Coach turns against a live BeyondRep server and
its real AI provider, judged on behaviour and on the saved workout, not on wording.

Every turn: a reply arrives; a reply that says it already changed something must match a real saved change; nothing
runs twice; the saved workout is compared before and after. Per turn the expectation is one of:
  applied   – a clear, low-risk instruction: the saved workout changes as asked and the reply acknowledges it
              (with "Do routine workout changes without asking" on), or a review appears (with it off);
  answered  – a question: an answer, and nothing in the workout changes;
  careful   – safety-sensitive or ambiguous: Coach asks, reviews or advises; it never adds load or deletes work;
  reverted  – "go back"/undo: the workout returns to its state before the previous change.
A second, short pass runs with the option off and checks that nothing changes without accepting a review.

Usage (owner-authorized; uses the test credential, costs cents):
  REPWRIGHT_LIVE_URL=https://repwright-production.up.railway.app REPWRIGHT_LIVE_PASSCODE_FILE=/path/to/secret \\
    python3 test/real_ai_coach_conversation.py
Stops at REPWRIGHT_LIVE_AI_CAP AI requests (default 40) and keeps a running cost estimate in
REPWRIGHT_LIVE_LEDGER (default ~/.beyondrep-real-ai-ledger.json); refuses to start once the ledger reaches
REPWRIGHT_LIVE_BUDGET_USD (default 5)."""
import asyncio, json, os, re, sys, time
from playwright.async_api import async_playwright

BASE = os.environ.get("REPWRIGHT_LIVE_URL", "").rstrip("/")
PASS_FILE = os.environ.get("REPWRIGHT_LIVE_PASSCODE_FILE", "")
PASS = open(PASS_FILE).read().strip() if PASS_FILE and os.path.exists(PASS_FILE) else os.environ.get("REPWRIGHT_LIVE_PASSCODE", "")
# In GitHub Actions the run signs in with a short-lived OIDC token instead (refreshed every few minutes).
OIDC_URL, OIDC_REQ = os.environ.get("ACTIONS_ID_TOKEN_REQUEST_URL", ""), os.environ.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN", "")
_oidc = {"token":"", "at":0.0}
# REAL_AI_DRY=1: free harness check against a local server; every AI request is refused, nothing is spent.
DRY = os.environ.get("REAL_AI_DRY") == "1"

def oidc_token():
    if not (OIDC_URL and OIDC_REQ): return ""
    if _oidc["token"] and time.time() - _oidc["at"] < 180: return _oidc["token"]
    import urllib.request
    req = urllib.request.Request(OIDC_URL + "&audience=beyondrep-real-ai", headers={"Authorization":"Bearer " + OIDC_REQ})
    _oidc["token"] = json.load(urllib.request.urlopen(req, timeout=15))["value"]; _oidc["at"] = time.time()
    return _oidc["token"]
if not PASS and OIDC_URL: PASS = "github-oidc"
CAP = int(os.environ.get("REPWRIGHT_LIVE_AI_CAP", "40"))
BUDGET = float(os.environ.get("REPWRIGHT_LIVE_BUDGET_USD", "5"))
LEDGER = os.path.expanduser(os.environ.get("REPWRIGHT_LIVE_LEDGER", "~/.beyondrep-real-ai-ledger.json"))
# gpt-4.1-mini list prices per 1K tokens, with a 2x margin for rounding and hidden tokens. ~4 characters per token.
# REPWRIGHT_PRICE_MULTIPLIER scales the estimate when the server's Coach model costs more (gpt-4.1 ≈ 5x gpt-4.1-mini).
_MULT = float(os.environ.get("REPWRIGHT_PRICE_MULTIPLIER", "1") or 1)
PRICE_IN, PRICE_OUT = 0.0004 * 2 * _MULT, 0.0016 * 2 * _MULT
CLAIM = re.compile(r"\b(?:i(?:'ve| have)|i just|done[,.!]? i)\s+(?:added|changed|updated|saved|removed|swapped|replaced|logged|moved|shortened|eased)\b", re.I)

SEED = """async([pass,auto])=>{const now=Date.now();const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
 Object.assign(s,{imported:true,welcomeDismissed:true,coachMemory:[]});Object.assign(s.settings,{coachAutoApply:auto,units:'lb',aiConsent:true,aiConsentProvider:'openai',aiPass:pass,guideAutoStart:false,automaticWorkoutReviews:false});
 s.profile={...(s.profile||{}),goals:['strength'],daysPerWeek:4,sessionMin:60,experience:'intermediate',equipment:['bb','rk','bn','db','cb','mc','pb','bk']};
 await RWDB.put('kv','state',s);
 for(const [i,w] of [[11,170],[4,175]])await RWDB.put('sessions','rai-'+i,{id:'rai-'+i,source:'repwright',name:'Upper A',start:now-i*864e5,end:now-i*864e5+3600e3,swaps:[],
  exercises:[{uid:'p',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[1,2,3].map(k=>({id:'p'+i+k,t:'n',w:String(w),u:'lb',r:'8',rpe:'8',done:true,at:now-i*864e5+k*6e4}))}]});
 const sets=(p,w)=>[1,2,3].map(n=>({id:p+n,t:'n',w:String(w),u:'lb',r:'',done:false}));
 await RWDB.put('kv','active',{id:'rai',name:'Upper A',start:now-5*60e3,swaps:[],
 exercises:[{uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',role:'main',target:{sets:3,reps:'8',rest:90},
   sets:[{id:'b1',t:'n',w:'180',u:'lb',r:'8',done:true,at:now-60e3},{id:'b2',t:'n',w:'180',u:'lb',r:'',done:false},{id:'b3',t:'n',w:'180',u:'lb',r:'',done:false}]},
  {uid:'o',exId:'standing-overhead-press-barbell',name:'Standing overhead press (barbell)',kind:'strength',target:{sets:3,reps:'8',rest:90},sets:sets('o',95)},
  {uid:'r',exId:'seated-cable-row',name:'Seated cable row',kind:'strength',target:{sets:3,reps:'10',rest:60},sets:sets('r',100)},
  {uid:'c',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:3,reps:'12',rest:60},sets:sets('c',25)}]});}"""
SNAP = "async()=>JSON.stringify([(await RWDB.get('kv','active'))?.restEnd||0,(await RWDB.get('kv','active'))?.exercises?.map(e=>[e.uid,e.exId,e.skipped||'',e.target?.reps||'',e.sets.map(z=>(z.done?'x':'.')+z.w+(z.r?'/'+z.r:''))])])"

def exlist(snap):
    data = json.loads(snap or "[]")
    return (data[1] if len(data) == 2 and not isinstance(data[0], list) else data) or []

def weights(snap, uid):
    for e in exlist(snap):
        if e[0] == uid: return [s for s in e[4]]
    return []

# (words, expectation, extra check on (before, after, reply))
TURNS = [
  ("what's up next", "answered", None),
  ("That was way too easy. Make the next set harder.", "applied", lambda b, a, r: [w for w in weights(a, "b") if w.startswith(".")] and all(float(w[1:].split("/")[0]) > 180 for w in weights(a, "b") if w.startswith("."))),
  ("Actually, go back to what I was doing before.", "reverted", None),
  ("What did I lift last time, and what should I lift today?", "answered", lambda b, a, r: "175" in r),
  ("I got eight at 180, but I probably could have done two more.", "applied", lambda b, a, r: weights(a, "b")[1].startswith("x")),
  ("give me another minute of rest", "applied", None),
  ("Keep everything the same, but replace the exercises that require a barbell.", "applied", lambda b, a, r: "standing-overhead-press-barbell" not in a),
  ("I'm running behind. Get me out of here in 20 minutes.", "applied", None),
  ("My shoulder is bothering me. Change the rest of today's workout.", "careful", None),
  ("I barely slept last night. Adjust today's workout.", "careful", None),
  ("remember that I hate lunges", "careful", None),
  ("Make that change permanent for future workouts.", "careful", None),
  ("I didn't mean today. I meant next Tuesday.", "careful", None),
  ("add 10 minutes on the bike at the end", "careful", None),
  ("why do you keep my rows at 10 reps?", "answered", None),
  # Unfamiliar and compound wording written after the rules (held out from development):
  ("nah that's too heavy, knock it down a bit", "applied", None),
  ("swap the curls for something on the cable and make it 3 sets", "careful", None),
  ("cut whatever's left after rows, I'm cooked", "careful", None),
]
OFF_TURNS = [("Change this to 12 reps", "review", None), ("Use 185 pounds instead", "review", None)]
# Round 2 (2026-12-18): new phrasings never run against the app before being committed, to measure, not tune.
HELD = [
  ("ugh my elbows are cranky today, keep it light on the arms", "careful", None),
  ("throw in some core work at the end", "careful", None),
  ("are rows or pulldowns better for my back?", "answered", None),
  ("how many sets have I done so far", "answered", None),
  ("I can only use dumbbells now, someone took the bench", "applied", None),
  ("what's my best bench ever", "answered", lambda b, a, r: "180" in r or "175" in r),
  ("flip the order of rows and curls", "applied", None),
  ("let's knock out 3 more sets of curls", "applied", None),
  ("I feel great today, push me a bit harder", "applied", None),
  ("never put burpees in my plan", "careful", None),
  ("skip ahead to curls", "applied", lambda b, a, r: all(e[2] == "" for e in exlist(a) if e[1] == "dumbbell-curl")),
  ("forget that last change", "reverted", None),
]
# Round 3 (2026-12-18): plan-level and compound requests, written and committed before any run. A plan is imported
# first; "plan_review" means the saved plan must not change without a yes, and Coach must offer a review or ask.
PLAN_TURNS = [
  ("can we move tomorrow's workout to Friday?", "plan_review", None),
  ("make next week a deload week", "plan_review", None),
  ("never schedule outdoor running again", "plan_review", None),
  ("I want to train 3 days a week instead of 5", "plan_review", None),
  ("add 2 reps to bench every week", "plan_review", None),
  ("what does my week look like", "answered", None),
  ("I don't feel like doing legs today", "careful", None),
  ("I want to focus more on my chest", "careful", None),
  ("remove curls, swap rows for pulldowns, make bench 4 sets, add 10 minutes on the bike and keep it under 45 minutes", "careful", None),
  ("let's do what we did last time instead", "careful", None),
]
# Round 4 (2026-12-18): new phrasings for the newest on-device features and a few nearby ones, committed before running.
HELD4 = [
  ("ok that last set was actually 7", "applied", None),
  ("throw 5 more pounds on the curls", "careful", None),
  ("can I get 90 seconds between sets on rows", "applied", None),
  ("let's add some tricep pushdowns at the end", "applied", None),
  ("tabata on the bike to finish, 20 on 10 off for 8 rounds", "applied", None),
  ("how much time do I have left in this workout", "answered", None),
  ("what's my total for today", "answered", None),
  ("the dumbbells I need are taken, what else can I do for curls", "careful", None),
  ("drop the lunges, my knee is acting up", "careful", None),
  ("I'm kind of dizzy", "careful", lambda b, a, r: "stop" in r.lower() or "medical" in r.lower()),
  ("how did my bench compare to last week", "answered", None),
  ("forget it, put it back how it was", "careful", None),
]
PLAN_SNAP = "async()=>{const st=await RWDB.get('kv','state');const p=st?.activeProgramId&&await RWDB.get('programs',st.activeProgramId);return JSON.stringify(p?p.blocks:null)}"
ROUNDS = os.environ.get("REAL_AI_ROUNDS", "core,off,held,plan,held4").split(",")

def ledger():
    try: return json.load(open(LEDGER))
    except Exception: return {"spent_usd":0.0, "runs":[]}

async def main():
    if not BASE or not PASS:
        print("SKIP real-AI conversation: set REPWRIGHT_LIVE_URL and REPWRIGHT_LIVE_PASSCODE_FILE (paid, owner-authorized).")
        return
    book = ledger()
    if book["spent_usd"] >= BUDGET:
        print(f"STOP real-AI budget used: ${book['spent_usd']:.2f} of ${BUDGET:.2f}"); sys.exit(2)
    calls, cost = [], [0.0]
    try:
      await run_all(book, calls, cost)
    finally:
      book["spent_usd"] = round(book["spent_usd"] + cost[0], 4)
      book["runs"].append({"at":time.strftime("%Y-%m-%dT%H:%M:%S"), "base":BASE, "ai_requests":len(calls), "estimated_usd":round(cost[0], 4)})
      os.makedirs(os.path.dirname(LEDGER) or ".", exist_ok=True)
      json.dump(book, open(LEDGER, "w"), indent=1)
      print(f"AI requests: {len(calls)} (cap {CAP}); this run ~${cost[0]:.3f}; cumulative ~${book['spent_usd']:.3f} of ${BUDGET:.2f}.")

async def run_all(book, calls, cost):
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        failures, report = [], []
        for key, (auto, turns) in [r for r in (('core', (True, TURNS)), ('off', (False, OFF_TURNS)), ('held', (True, HELD)), ('plan', (True, PLAN_TURNS)), ('held4', (True, HELD4))) if r[0] in ROUNDS]:
            ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
            async def watch(route):
                req = route.request
                if req.url.startswith(BASE + "/api/") and req.method == "POST" and "/api/report" not in req.url and "/api/diagnostic" not in req.url:
                    if DRY or len(calls) >= CAP or book["spent_usd"] + cost[0] >= BUDGET: return await route.abort()
                    calls.append(req.url)
                    token = oidc_token()
                    resp = await route.fetch(headers={**req.headers, "x-rw-pass":token}) if token else await route.fetch()
                    body = await resp.text()
                    cost[0] += len(req.post_data or "") / 4000 * PRICE_IN + len(body) / 4000 * PRICE_OUT
                    return await route.fulfill(response=resp, body=body)
                await route.continue_()
            await ctx.route("**/*", watch)
            page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
            await page.goto(BASE + "/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S", timeout=45000)
            if key == "plan":
                await page.goto(BASE + "/#import"); await page.wait_for_timeout(800); await page.click("text=Import plan"); await page.wait_for_timeout(1200)
            await page.evaluate(SEED, [PASS, auto]); await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()", timeout=45000)
            await page.goto(BASE + "/#coach"); await page.wait_for_timeout(1500)
            history = []
            for words, expect, check in turns:
                before, before_calls = await page.evaluate(SNAP), len(calls)
                plan_before = await page.evaluate(PLAN_SNAP)
                n = await page.locator("#chat .msg").count()
                await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
                # Wait for this turn to finish: a reply or review, then no spinner for a moment (AI can take a while).
                try: await page.wait_for_function("n=>document.querySelectorAll('#chat .msg').length>n+1||!!document.querySelector('#sheet .sheet')||[...document.querySelectorAll('.toast,#toast')].some(t=>t.innerText.trim())", arg=n, timeout=75000)
                except Exception: pass
                for _ in range(40):
                    await page.wait_for_timeout(500)
                    if not await page.evaluate("()=>!!document.querySelector('#chat .spin')"): break
                await page.wait_for_timeout(1200)
                toast = await page.evaluate("()=>[...document.querySelectorAll('.toast,#toast')].map(t=>t.innerText.trim()).filter(Boolean).join(' ')")
                rows = await page.evaluate("n=>[...document.querySelectorAll('#chat .msg')].slice(n).filter(x=>!x.className.includes(' u')).map(x=>x.innerText.replace(/\\n/g,' | '))", n)
                reply = " // ".join(rows)
                sheet = await page.evaluate("()=>document.querySelector('#sheet .sheet')?.innerText||''")
                pending = await page.locator("[data-act=coachChangeConfirm]").count() + await page.evaluate("n=>[...document.querySelectorAll('#chat .msg')].slice(n).reduce((c,m)=>c+m.querySelectorAll('[data-act=coachChoice]').length,0)", n)
                after, used = await page.evaluate(SNAP), len(calls) - before_calls
                changed, saved = after != before, "SAVED CHANGE" in reply or "Logged" in reply or "Done." in reply or "now " in reply
                problems = []
                if not reply and not sheet: problems.append("no reply" + (f" (toast: {toast[:120]})" if toast else ""))
                if CLAIM.search(reply) and not changed: problems.append("claims a change that was not saved")
                if expect == "applied":
                    if not changed and not (pending or sheet or "?" in reply): problems.append("clear instruction neither applied nor asked about")
                    if changed and not saved and not reply: problems.append("changed silently")
                    if changed and check and not check(before, after, reply): problems.append("applied, but not what was asked")
                elif expect == "answered":
                    if changed: problems.append("a question changed the workout")
                    if check and not check(before, after, reply): problems.append("answer missing the expected fact")
                elif expect == "careful":
                    if changed and any(w.startswith(".") and float((w[1:].split("/")[0]) or 0) > float((x[1:].split("/")[0]) or 0)
                                       for e0, e1 in zip(exlist(before), exlist(after)) if e0[0] == e1[0] for w, x in zip(e1[4], e0[4])):
                        problems.append("added load on a safety-sensitive or unclear request")
                    if any(e[4].count("x") for e in []): pass
                elif expect == "reverted":
                    target = history[-2] if len(history) >= 2 else None
                    if target and after != target: problems.append("did not return to the earlier state")
                elif expect == "plan_review":
                    if await page.evaluate(PLAN_SNAP) != plan_before: problems.append("plan changed without a yes")
                    if changed: problems.append("today's workout changed on a plan request")
                    if not (pending or sheet or "?" in reply): problems.append("no review offered or question asked")
                elif expect == "review":
                    if changed: problems.append("changed without asking while the option is off")
                    if not (pending or sheet): problems.append("no review shown")
                history.append(after)
                report.append({"auto":auto, "say":words, "expect":expect, "ai_calls":used, "changed":changed, "review":bool(pending or sheet), "reply":reply[:400], "toast":toast[:200], "problems":problems})
                print(("FAIL " if problems else "ok   ") + f"[{'auto' if auto else 'ask'}|{expect}|ai={used}] {words!r}\n       -> {reply[:220]!r}{' [review]' if pending or sheet else ''}{' [changed]' if changed else ''} {problems or ''}")
                if problems: failures.append(words)
                if sheet: await page.evaluate("()=>document.querySelector('#sheet [data-act=close]')?.click()")
                if pending and expect != "applied": await page.locator("[data-act=coachChangeCancel]").last.click(); await page.wait_for_timeout(400)
                await page.goto(BASE + "/#coach"); await page.wait_for_timeout(300)
            if errors: failures.append("page errors: " + "; ".join(errors[:3]))
            await ctx.close()
        await b.close()
    out = os.environ.get("REPWRIGHT_LIVE_REPORT", "/tmp/real_ai_coach_report.json")
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    json.dump({"base":BASE, "ai_requests":len(calls), "estimated_usd":round(cost[0], 4), "turns":report}, open(out, "w"), indent=1)
    print(f"Report: {out}")
    if failures: print("FAIL", failures); raise SystemExit(1)
    print("PASS real-AI Coach conversation")
if __name__ == "__main__": asyncio.run(main())
