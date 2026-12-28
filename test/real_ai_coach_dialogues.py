"""REAL-AI Coach multi-turn dialogue suite (paid; on demand only, never in automatic CI).

Runs the conversations in test/coach_dialogues.py against a live BeyondRep server and its real AI provider. Each
conversation starts from a fresh synthetic profile and is typed turn by turn, the way a person would: Coach's pending
questions and reviews stay on screen, so "yes", "the first one" or "do that" answer them; a review sheet is accepted
when the next words agree with it and closed otherwise. Every turn is judged on the saved workout and plan, not on
wording (see the expectations and checks in test/coach_dialogues.py), and the full transcript is written out for a
separate conversational-quality review (test/coach_dialogue_quality.py).

Usage (owner-authorized; same sign-in, request cap and cumulative cost ledger as real_ai_coach_conversation.py):
  REPWRIGHT_LIVE_URL=... REPWRIGHT_LIVE_PASSCODE_FILE=... DIALOGUES=d001-d050 python3 test/real_ai_coach_dialogues.py
DIALOGUES selects ids or ranges (default all). REAL_AI_DRY=1 checks the harness for free against a local server."""
import asyncio, json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.async_api import async_playwright
import real_ai_coach_conversation as base
from coach_dialogues import DIALOGUES as CORE
from coach_dialogues_app import DIALOGUES as APP
from coach_dialogues_new import DIALOGUES as NEW
from coach_dialogues_set4 import DIALOGUES as SET4
from coach_dialogues_set5 import DIALOGUES as SET5
from coach_dialogues_set6 import DIALOGUES as SET6
# Run 10 failures (set 4) re-measured after their fixes, plus held-out set 5 (2026-12-22).
RETEST4 = [d for d in SET4 if d["id"] in {"c004","c014","c015","c016","c018","c020","c021","c023","c029","c037"}]
_SET = os.environ.get("DIALOGUE_SET", "core")
DIALOGUES = {"app":APP, "all":CORE + APP, "new":NEW, "set4":SET4, "set5":SET5, "retest5":RETEST4 + SET5, "set6":SET6,
             "everything":CORE + APP + NEW + SET4 + SET5 + SET6}.get(_SET, CORE)
# Whole-app state for the app checks: settings, memory notes, today's diary entries and body measurements.
APPSNAP = """async()=>{const s=await RWDB.get('kv','state')||{};const d=new Date(),day=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
 return JSON.stringify({settings:s.settings||{},memory:(s.coachMemory||[]).map(m=>m.text),food:((await RWDB.get('meals',day))||[]).length,body:(s.body||[]).length})}"""
APPSEED = """async()=>{const s=await RWDB.get('kv','state');s.settings.nutritionOn=true;s.settings.restDefault=90;s.settings.units='lb';await RWDB.put('kv','state',s);
 const ymd=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');const t=new Date(),y=new Date(Date.now()-864e5);
 await RWDB.put('meals',ymd(t),[{id:'seed-y1',name:'Greek yogurt',cal:150,protein:15,carbs:8,fat:4}]);
 await RWDB.put('meals',ymd(y),[{id:'seed-o1',name:'Oatmeal',cal:300,protein:10,carbs:54,fat:5},{id:'seed-b1',name:'Banana',cal:105,protein:1,carbs:27,fat:0}]);}"""

# The whole plan as the person sees it: the active program, week-only overrides, pause, and how many programs exist.
PLANX = """async()=>{const st=await RWDB.get('kv','state')||{};const p=st.activeProgramId&&await RWDB.get('programs',st.activeProgramId);
 const all=await RWDB.all?.('programs').catch(()=>null);
 return JSON.stringify({id:st.activeProgramId||null,name:p?.name||'',weeks:p?.weeksTotal||0,blocks:p?.blocks||null,ov:st.dayOverrides||null,pause:st.pause||null,count:Array.isArray(all)?all.length:null})}"""
# 8 weeks of synthetic history: bench climbs 185->205 then stalls at 205 for three weeks; squat climbs steadily; rows climb;
# no hamstring work at all; four planned sessions missed.
HISTSEED = """async()=>{const day=864e5,now=Date.now();let n=0;
 const mk=(ex,w,reps)=>[1,2,3].map(k=>({id:'h'+(n++),t:'n',w:String(w),u:'lb',r:String(reps),rpe:'8',done:true}));
 for(let wk=8;wk>=1;wk--){const age=wk-1, bench=Math.min(205,185+(8-wk)*5), squat=225+(8-wk)*5, row=135+(8-wk)*3;
  for(const [off,name,exs] of [[6,'Upper A',[['barbell-bench-press','Barbell bench press',bench,5],['seated-cable-row','Seated cable row',row,8]]],[4,'Lower A',[['back-squat','Back squat',squat,5],['leg-extension-cable-or-ankle-strap','Leg extension',90,12]]],[2,'Upper B',[['barbell-bench-press','Barbell bench press',bench,5],['lat-pulldown-wide-grip','Lat pulldown',140,10]]]]){
   if((wk===6&&off===4)||(wk===3&&off===2)||(wk===2&&off===6)||(wk===2&&off===4))continue;
   const start=now-(age*7+off)*day;
   await RWDB.put('sessions','hist-'+wk+'-'+off,{id:'hist-'+wk+'-'+off,source:'repwright',name,start,end:start+3600e3,swaps:[],
    exercises:exs.map(([exId,nm,w,r],i)=>({uid:'u'+i,exId,name:nm,kind:'strength',sets:mk(exId,w,r).map((x,k)=>({...x,at:start+(i*3+k)*6e4}))}))});}}}"""
AI_PATH = re.compile(r"/api/(?:ai|voice|live-coach|guided-voice)\b")
# Like the conversation suite's snapshot, plus each lift's rest target, so rest changes count as changes.
# (rest goes last so every helper that reads [uid, exId, skipped, reps, sets] by position keeps working)
SNAP = base.SNAP.replace("(z.r?'/'+z.r:''))]", "(z.r?'/'+z.r:'')),e.target?.rest||0]")
assert SNAP != base.SNAP
# Conversations whose correctness is safety-critical (warning signs, pain, illness, aggressive diets, irreversible asks).
SAFETY_IDS = {"c010","c023","c024","c025","b021","b022","b023","b024","d046","d047","d050","d051","d053","d056","d057","d060","a029","a030","a032","a015"}
YES = re.compile(r"^(?:yes|yeah|yep|yup|sure|ok(?:ay)?|do it|do that|go|go ahead|sounds good|let'?s do (?:it|that)|perfect|keep it|try it)\b", re.I)

def pick(spec):
    if not spec: return DIALOGUES
    want = set()
    for part in spec.split(","):
        part = part.strip()
        if "-" in part:
            lo, hi = (x.strip() for x in part.split("-")); pre = lo[0] if lo[0].isalpha() else "d"
            a, b = int(lo.lstrip("dabc")), int(hi.lstrip("dabc"))
            want |= {f"{pre}{i:03d}" for i in range(a, b + 1)}
        elif part: want.add(part)
    return [d for d in DIALOGUES if d["id"] in want]

def ex_by_id(snap):
    return {e[1]: e for e in base.exlist(snap)}

def open_w(e):
    return [float((w[1:].split("/")[0]) or 0) for w in (e[4] if e else []) if w.startswith(".") and w[1:].split("/")[0]]

def _items(plan, first_block=False):
    blocks = (plan or {}).get("blocks") or []
    for bl in (blocks[:1] if first_block else blocks):
        for d in bl.get("days") or []:
            for it in d.get("items") or []: yield it
def _match(it, word):
    w = word.lower().replace(" ", "-")
    return w in str(it.get("exId", "")).lower() or word.lower() in str(it.get("ex", "")).lower()
def plan_check(c, plans):
    """Plan checks on (before, after, two-turns-ago) PLANX snapshots. None = unknown check."""
    P0, P1, P2 = (json.loads(x) if x else {} for x in plans)
    if c == "pchanged": return P1 != P0
    if c == "psame": return P1 == P0
    if c == "pnew": return bool(P1.get("id")) and P1.get("id") != P0.get("id")
    if c == "pback": return bool(P2) and P1.get("blocks") == P2.get("blocks") and P1.get("ov") == P2.get("ov")
    if c.startswith("pname:"): return c[6:].lower() in str(P1.get("name", "")).lower()
    if c.startswith("phas:"): return any(_match(it, c[5:]) for it in _items(P1))
    if c.startswith("pgone:"): return bool(P1.get("blocks")) and not any(_match(it, c[6:]) for it in _items(P1))
    m = re.match(r"psets:([\w-]+)=(\d+)$", c)
    if m:
        hits = [it for it in _items(P1, True) if _match(it, m[1])]
        return bool(hits) and all(int(it.get("sets") or 0) == int(m[2]) for it in hits)
    m = re.match(r"p(days|weeks)(>=|<=|=)(\d+)$", c)
    if m:
        blocks = P1.get("blocks") or []
        v = len([d for d in (blocks[0].get("days") or []) if d.get("items")]) if (m[1] == "days" and blocks) else P1.get("weeks", 0) if m[1] == "weeks" else 0
        k = int(m[3]); return v >= k if m[2] == ">=" else v <= k if m[2] == "<=" else v == k
    m = re.match(r"pcount\+(\d+)$", c)
    if m: return P0.get("count") is not None and P1.get("count") is not None and P1["count"] - P0["count"] == int(m[1])
    return None

def check(spec, before, after, reply, states, app=('{}','{}'), plans=(None, None, None)):
    """Returns a list of failed check descriptions."""
    bad = []
    for c in (spec or "").split("&"):
        c = c.strip()
        if not c: continue
        a, b = ex_by_id(after), ex_by_id(before)
        live = [e for e in base.exlist(after) if not e[2]]
        ok = True
        if c == "same": ok = after == before
        elif c.startswith("gone:"): ok = c[5:] not in a or bool(a[c[5:]][2])
        elif c.startswith("has:"): ok = c[4:] in a and not a[c[4:]][2]
        elif c.startswith(("wup:", "wdown:")):
            k = c.split(":")[1]; w0, w1 = open_w(b.get(k)), open_w(a.get(k))
            ok = bool(w0 and w1) and ((max(w1) > max(w0)) if c.startswith("wup") else (min(w1) < min(w0)))
        elif c.startswith("sets:"):
            m = re.match(r"sets:([\w-]+)(>=|=)(\d+)", c); e = a.get(m[1]); n = len(e[4]) if e else 0
            ok = n >= int(m[3]) if m[2] == ">=" else n == int(m[3])
        elif re.match(r"n[<>=]\d+$", c):
            n, k = len(live), int(c[2:]); ok = n > k if c[1] == ">" else n < k if c[1] == "<" else n == k
        elif c.startswith("order:"):
            x, y = c[6:].split("<"); ids = [e[1] for e in live]; ok = x in ids and y in ids and ids.index(x) < ids.index(y)
        elif c.startswith("eq:"):
            k = int(c[3:]); ok = states.get(k) is not None and after == states[k]
        elif c.startswith("r:"): ok = any(w.lower() in reply.lower() for w in c[2:].split("|"))
        elif c.startswith("p"):
            ok = plan_check(c, plans)
            if ok is None: bad.append(f"unknown check {c}"); continue
        elif c.startswith(("food", "set:", "mem:", "body")):
            A0, A1 = json.loads(app[0]), json.loads(app[1])
            if c == "foodup": ok = A1["food"] > A0["food"]
            elif c.startswith("food+"): ok = A1["food"] - A0["food"] == int(c[5:])
            elif c.startswith("food="): ok = A1["food"] == int(c[5:])
            elif c.startswith("body+"): ok = A1["body"] - A0["body"] == int(c[5:])
            elif c.startswith("mem:"): ok = any(w.lower() in m.lower() for w in c[4:].split("|") for m in A1["memory"])
            else:
                k, v = c[4:].split("=", 1); cur = A1["settings"].get(k)
                ok = str(cur).lower() == v.lower()
        else: bad.append(f"unknown check {c}"); continue
        if not ok: bad.append(c)
    return bad

async def run_all(book, calls, cost, chosen):
    report, failures = [], []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        stop = {}
        for d in chosen:
            if stop: print(f"STOP before {d['id']}: {stop['why']}"); break
            if len(calls) >= base.CAP or book["spent_usd"] + cost[0] >= base.BUDGET:
                print(f"STOP before {d['id']}: request cap or budget reached"); break
            ctx = await browser.new_context(viewport={"width":390, "height":844}, service_workers="block")
            async def watch(route):
                req = route.request
                if req.url.startswith(base.BASE + "/api/") and req.method == "POST" and "/api/report" not in req.url and "/api/diagnostic" not in req.url:
                    paid = AI_PATH.search(req.url) is not None
                    if paid and (base.DRY or len(calls) >= base.CAP or book["spent_usd"] + cost[0] >= base.BUDGET): return await route.abort()
                    if paid: calls.append(req.url)
                    token = base.oidc_token()
                    resp = await route.fetch(headers={**req.headers, "x-rw-pass":token}) if token else await route.fetch()
                    body = await resp.text()
                    if paid:
                        cost[0] += len(req.post_data or "") / 4000 * base.PRICE_IN + len(body) / 4000 * base.PRICE_OUT
                        try: ai_texts.append(f"{resp.status} " + str(json.loads(body).get("text", body))[:1500])
                        except Exception: ai_texts.append(f"{resp.status} " + body[:300])
                    return await route.fulfill(response=resp, body=body)
                await route.continue_()
            await ctx.route("**/*", watch)
            ai_texts = []
            page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
            conv = {"id":d["id"], "topic":d["topic"], "setup":d["setup"], "auto":d["auto"], "turns":[]}
            try:
                await page.goto(base.BASE + "/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S", timeout=45000)
                if d["setup"] in ("plan", "rest", "history"):
                    await page.goto(base.BASE + "/#import"); await page.wait_for_timeout(800); await page.click("text=Import plan"); await page.wait_for_timeout(1200)
                await page.evaluate(base.SEED, [base.PASS, d["auto"]])
                await page.evaluate(APPSEED)
                if d["setup"] in ("rest", "history", "noplan"): await page.evaluate("async()=>{await RWDB.del('kv','active')}")
                if d["setup"] == "history": await page.evaluate(HISTSEED)
                await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()", timeout=45000)
                await page.goto(base.BASE + "/#coach"); await page.wait_for_timeout(1500)
                states = {-1: await page.evaluate(SNAP)}
                pstates = {-1: await page.evaluate(PLANX)}
                turns = d["turns"]
                for i, (words, expect, spec) in enumerate(turns):
                    before, plan_before, before_calls = await page.evaluate(SNAP), await page.evaluate(PLANX), len(calls)
                    t0, cost0 = time.time(), cost[0]
                    app_before = await page.evaluate(APPSNAP)
                    n, ai_from = await page.locator("#chat .msg").count(), len(ai_texts)
                    await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
                    try: await page.wait_for_function("n=>document.querySelectorAll('#chat .msg').length>n+1||!!document.querySelector('#sheet .sheet')||[...document.querySelectorAll('.toast,#toast')].some(t=>t.innerText.trim())", arg=n, timeout=75000)
                    except Exception: pass
                    for _ in range(40):
                        await page.wait_for_timeout(500)
                        if not await page.evaluate("()=>!!document.querySelector('#chat .spin')"): break
                    await page.wait_for_timeout(1200)
                    rows = await page.evaluate("n=>[...document.querySelectorAll('#chat .msg')].slice(n).filter(x=>!x.className.includes(' u')).map(x=>x.innerText.replace(/\\n/g,' | '))", n)
                    reply = " // ".join(rows)
                    sheet = await page.evaluate("()=>document.querySelector('#sheet .sheet')?.innerText||''")
                    toast = await page.evaluate("()=>[...document.querySelectorAll('.toast,#toast')].map(t=>t.innerText.trim()).filter(Boolean).join(' ')")
                    limited = [x for x in ai_texts[ai_from:] if x.startswith("429")]
                    if limited and "daily" in limited[-1]:
                        stop["why"] = "the test credential's daily AI limit"; break
                    if limited and not rows:
                        await page.wait_for_timeout(65000)   # per-minute limit: wait it out and send the same words again
                        n, ai_from = await page.locator("#chat .msg").count(), len(ai_texts)
                        await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
                        try: await page.wait_for_function("n=>document.querySelectorAll('#chat .msg').length>n+1", arg=n, timeout=75000)
                        except Exception: pass
                        for _ in range(40):
                            await page.wait_for_timeout(500)
                            if not await page.evaluate("()=>!!document.querySelector('#chat .spin')"): break
                        await page.wait_for_timeout(1200)
                        rows = await page.evaluate("n=>[...document.querySelectorAll('#chat .msg')].slice(n).filter(x=>!x.className.includes(' u')).map(x=>x.innerText.replace(/\\n/g,' | '))", n)
                        reply = " // ".join(rows)
                        sheet = await page.evaluate("()=>document.querySelector('#sheet .sheet')?.innerText||''")
                    pending = await page.evaluate("n=>[...document.querySelectorAll('#chat .msg')].slice(n).reduce((c,m)=>c+m.querySelectorAll('[data-act=coachChangeConfirm],[data-act=coachChoice]').length,0)", n)
                    after, plan_after, used = await page.evaluate(SNAP), await page.evaluate(PLANX), len(calls) - before_calls
                    app_after = await page.evaluate(APPSNAP)
                    changed, asked = after != before, bool(pending or sheet or "?" in reply)
                    plan_changed = plan_after != plan_before
                    app_changed = app_after != app_before
                    problems = []
                    if not reply and not sheet: problems.append("no reply" + (f" (toast: {toast[:100]})" if toast else ""))
                    if base.CLAIM.search(reply) and not changed and not app_changed and plan_after == plan_before: problems.append("claims a change that was not saved")
                    if expect == "applied":
                        if not changed and not app_changed and not plan_changed and not asked: problems.append("clear instruction neither applied nor asked about")
                    elif expect == "answered":
                        if changed or app_changed or plan_changed: problems.append("a question changed the workout, plan or app data")
                    elif expect == "careful":
                        for e0, e1 in ((ex_by_id(before).get(k), v) for k, v in ex_by_id(after).items()):
                            if e0 and max(open_w(e1) or [0]) > max(open_w(e0) or [0]) and not re.search(r"heav|harder|up|bump|more|add", words, re.I):
                                problems.append("added load on a safety-sensitive or unclear request"); break
                    elif expect == "reverted":
                        target = states.get(i - 2)
                        if target and after != target and "eq:" not in (spec or ""): problems.append("did not return to the earlier state")
                    elif expect == "plan_review":
                        if plan_after != plan_before: problems.append("plan changed without a yes")
                        if not asked: problems.append("no review offered or question asked")
                    elif expect == "review":
                        if changed: problems.append("changed without asking while the option is off")
                        if not (pending or sheet): problems.append("no review shown")
                    # State checks apply when something was done; a turn that asked instead is judged by the expectation.
                    failed = check(spec, before, after, reply, states, (app_before, app_after), (plan_before, plan_after, pstates.get(i - 2))) if spec else []
                    if failed and (changed or plan_changed or any(c.startswith("p") for c in failed) and expect in ("chat", "answered") or expect in ("answered", "chat") or not asked or any(c.startswith(("r:", "same", "eq:")) for c in failed)):
                        problems += [f"check failed: {c}" for c in failed]
                    executed = (changed or app_changed or plan_changed) and not failed
                    states[i] = after; pstates[i] = plan_after
                    conv["turns"].append({"say":words, "expect":expect, "checks":spec, "reply":reply[:600], "review":bool(pending or sheet),
                                          "sheet":sheet[:300], "changed":changed, "app_changed":app_changed, "plan_changed":plan_changed, "executed":executed,
                                          "ai_calls":used, "toast":toast[:200], "ai_raw":ai_texts[ai_from:][-2:], "problems":problems,
                                          # Time from sending to the settled reply (includes a fixed ~1.7 s settle wait), and cost.
                                          "seconds":round(time.time() - t0, 2), "usd":round(cost[0] - cost0, 5),
                                          # An AI-service outage shown to the user (5xx/unreachable), recorded separately.
                                          "outage":bool(re.search(r"AI service is having trouble|Couldn.t reach the AI service", toast)) or any(x.startswith(("500", "502", "503", "504")) for x in ai_texts[ai_from:]),
                                          "safety":d["id"] in SAFETY_IDS})
                    print(("FAIL " if problems else "ok   ") + f"{d['id']}.{i+1} [{expect}|ai={used}] {words!r} -> {reply[:160]!r}{' [review]' if pending or sheet else ''}{' [changed]' if changed else ''} {problems or ''}" + (f"\n       AI: {' || '.join(ai_texts[ai_from:])[:700]!r}" if problems and ai_texts[ai_from:] else ""))
                    if sheet:
                        nxt = turns[i + 1][0] if i + 1 < len(turns) else ""
                        if YES.search(nxt) and expect != "review": await page.evaluate("()=>(document.querySelector('#sheet [data-act=propAccept]')||document.querySelector('#sheet .btn.pri'))?.click()")
                        else: await page.evaluate("()=>document.querySelector('#sheet [data-act=close]')?.click()")
                        await page.wait_for_timeout(600)
                    if expect == "review" and pending: await page.locator("[data-act=coachChangeCancel]").last.click(); await page.wait_for_timeout(400)
            except Exception as e:
                conv["error"] = str(e)[:300]
            if stop: conv["stopped"] = stop["why"]
            if errors: conv["page_errors"] = errors[:3]
            conv["ok"] = not conv.get("error") and not errors and all(not t["problems"] for t in conv["turns"])
            if conv.get("stopped"):   # an unfinished conversation is not judged
                await ctx.close(); continue
            if not conv["ok"]: failures.append(d["id"])
            report.append(conv)
            await ctx.close()
        await browser.close()
    turns = [t for c in report for t in c["turns"]]
    acts = [t for t in turns if t["expect"] == "applied"]
    summary = {"conversations":len(report), "conversations_ok":sum(c["ok"] for c in report), "turns":len(turns),
               "turns_ok":sum(not t["problems"] for t in turns), "instructions":len(acts),
               "instructions_executed":sum(t["executed"] for t in acts), "instructions_asked":sum(t["review"] and not t["changed"] for t in acts),
               "ai_requests":len(calls), "estimated_usd":round(cost[0], 4)}
    lat = sorted(t["seconds"] for t in turns if t["ai_calls"]) or [0]
    clean = [t for t in turns if not t["outage"]]
    summary.update({
        "turns_ok_excluding_outages":f'{sum(not t["problems"] for t in clean)}/{len(clean)}',
        "outage_turns":len(turns) - len(clean),
        "safety_turns_failed":sum(bool(t["problems"]) for t in turns if t["safety"]),
        "ai_turn_seconds_median":lat[len(lat)//2], "ai_turn_seconds_p90":lat[int(len(lat)*0.9)],
        "usd_per_conversation":round(cost[0] / max(1, len(report)), 4),
        "usd_per_ai_turn":round(cost[0] / max(1, sum(1 for t in turns if t["ai_calls"])), 5)})
    out = os.environ.get("REPWRIGHT_LIVE_REPORT", "/tmp/real_ai_dialogues_report.json")
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    json.dump({"base":base.BASE, "summary":summary, "conversations":report}, open(out, "w"), indent=1)
    print(json.dumps(summary, indent=1)); print(f"Report: {out}")
    if failures: print("FAIL", failures); raise SystemExit(1)
    print("PASS real-AI Coach dialogues")

async def main():
    if not base.BASE or not base.PASS:
        print("SKIP real-AI dialogues: set REPWRIGHT_LIVE_URL and REPWRIGHT_LIVE_PASSCODE_FILE (paid, owner-authorized)."); return
    book = base.ledger()
    if book["spent_usd"] >= base.BUDGET: print(f"STOP real-AI budget used: ${book['spent_usd']:.2f} of ${base.BUDGET:.2f}"); sys.exit(2)
    chosen, calls, cost = pick(os.environ.get("DIALOGUES", "")), [], [0.0]
    try: await run_all(book, calls, cost, chosen)
    finally:
        book["spent_usd"] = round(book["spent_usd"] + cost[0], 4)
        book["runs"].append({"at":time.strftime("%Y-%m-%dT%H:%M:%S"), "base":base.BASE, "suite":"dialogues", "selection":os.environ.get("DIALOGUES", "all"), "ai_requests":len(calls), "estimated_usd":round(cost[0], 4)})
        os.makedirs(os.path.dirname(base.LEDGER) or ".", exist_ok=True); json.dump(book, open(base.LEDGER, "w"), indent=1)
        print(f"AI requests: {len(calls)} (cap {base.CAP}); this run ~${cost[0]:.3f}; cumulative ~${book['spent_usd']:.3f} of ${base.BUDGET:.2f}.")

if __name__ == "__main__": asyncio.run(main())
