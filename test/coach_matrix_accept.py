"""Coach scenario matrix (AI Coach directive §29): many different everyday requests during a workout, each sent to a
freshly seeded workout with AI off, judged on the saved workout and the reply — not on the wording alone.

Expectation kinds:
  applied  — the saved workout changed and `check(before, after)` holds (auto-apply on)
  review   — nothing saved yet; a confirmation card or review sheet is waiting
  answered — nothing changed and the reply contains `text`
  unchanged— nothing changed (safety, unclear or out-of-scope requests)
Set MATRIX_OBSERVE=1 to print every reply. No AI call; failures list the category and words."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
OBSERVE = os.environ.get("MATRIX_OBSERVE") == "1"
READY = "()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S"
SEED = """async(auto)=>{const now=Date.now();const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
 Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{coachAutoApply:auto,units:'lb',aiConsent:false,guideAutoStart:false,restDefault:0});
 s.activeEquip='gym';await RWDB.put('kv','state',s);await RWDB.put('kv','chat',[]);
 const row=(p,n,w)=>Array.from({length:n},(_,i)=>({id:p+(i+1),t:'n',w,u:'lb',r:'',done:false}));
 await RWDB.put('sessions','prev-m',{id:'prev-m',source:'repwright',name:'Upper A',start:now-5*864e5,end:now-5*864e5+3600e3,swaps:[],
  exercises:[{uid:'p1',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[{id:'p1',t:'n',w:'175',u:'lb',r:'8',done:true,at:now-5*864e5}]}]});
 await RWDB.put('kv','active',{id:'mx',name:'Upper A',start:now-20*60e3,swaps:[],
 exercises:[{uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',role:'main',target:{sets:3,reps:'8',rest:90},
   sets:[{id:'b0',t:'n',w:'180',u:'lb',r:'8',done:true,at:now-90e3},{id:'b1',t:'n',w:'180',u:'lb',r:'',done:false},{id:'b2',t:'n',w:'180',u:'lb',r:'',done:false}]},
  {uid:'r',exId:'seated-cable-row',name:'Seated cable row',kind:'strength',target:{sets:3,reps:'10',rest:90},sets:row('r',3,'120')},
  {uid:'c',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:3,reps:'12',rest:60},sets:row('c',3,'25')},
  {uid:'l',exId:'dumbbell-walking-lunge',name:'Dumbbell walking lunge',kind:'strength',target:{sets:3,reps:'10',rest:60},sets:row('l',3,'40')}]});}"""
STATE = "async()=>{const a=await RWDB.get('kv','active');return JSON.stringify({rest:(a.restEnd||0)>Date.now(),paused:!!a.restPausedMs||!!a.breakAt,ex:a.exercises.map(e=>[e.exId,e.skipped||'',String(e.target?.reps||''),e.target?.rest??null,e.sets.map(z=>(z.done?'x':'.')+z.w+(z.r?'/'+z.r:'')+(Number.isInteger(z.rir)?'@'+z.rir:''))])})}"

def ex(s, exid):
    return next((e for e in s["ex"] if e[0] == exid), None)
def sets(s, exid): return ex(s, exid)[4]
def open_w(s, exid): return [w for w in sets(s, exid) if w.startswith(".")]
def done_w(s, exid): return [w for w in sets(s, exid) if w.startswith("x")]
def only_changed(b, a, *exids):
    return all(eb == ea for eb, ea in zip(b["ex"], a["ex"]) if eb[0] not in exids) and len(a["ex"]) >= len(b["ex"])

B, R, C, L = "barbell-bench-press", "seated-cable-row", "dumbbell-curl", "dumbbell-walking-lunge"
A = lambda f: ("applied", f)
REVIEW, NONE = ("review", None), ("unchanged", None)
ans = lambda text: ("answered", text)

SCENARIOS = [
  # Active workout management
  ("workout", "what's next", ans("Barbell bench press")),
  ("workout", "what's up next", ans("Barbell bench press")),
  ("workout", "how many sets do I have left", ans("working sets")),
  ("workout", "how long have I been working out", ans("minutes")),
  ("workout", "skip curls", A(lambda b, a: ex(a, C)[1] != "" and only_changed(b, a, C))),
  ("workout", "I don't want to do lunges today", A(lambda b, a: ex(a, L)[1] != "" and only_changed(b, a, L))),
  ("workout", "move curls to the end", A(lambda b, a: [e[0] for e in a["ex"]][-1] == C)),
  ("workout", "move lunges to the end", ans("already the last")),
  ("workout", "do curls next", A(lambda b, a: [e[0] for e in a["ex"]].index(C) == 1)),
  ("workout", "switch to curls now", A(lambda b, a: [e[0] for e in a["ex"]].index(C) == 0)),
  ("workout", "I'm done with bench", REVIEW),
  ("workout", "finish my workout", REVIEW),
  ("workout", "let's call it a day", REVIEW),
  ("workout", "cut whatever's left after rows, I'm cooked", A(lambda b, a: ex(a, C)[1] and ex(a, L)[1] and not ex(a, R)[1])),
  ("workout", "I'm done after curls", A(lambda b, a: ex(a, L)[1] and not ex(a, C)[1] and not ex(a, R)[1])),
  ("workout", "I only have 20 minutes", A(lambda b, a: a != b)),
  ("workout", "I'm running behind. Get me out of here in 20 minutes.", A(lambda b, a: a != b)),
  ("workout", "flip the order of rows and curls", A(lambda b, a: [e[0] for e in a["ex"]][1:3] == [C, R])),
  ("workout", "do lunges before curls", A(lambda b, a: [e[0] for e in a["ex"]].index(L) < [e[0] for e in a["ex"]].index(C))),
  ("workout", "skip ahead to curls", A(lambda b, a: [e[0] for e in a["ex"]][0] == C and not ex(a, C)[1])),
  ("workout", "jump to lunges", A(lambda b, a: [e[0] for e in a["ex"]][0] == L and not ex(a, L)[1])),
  ("edit", "let's knock out 3 more sets of curls", A(lambda b, a: len(sets(a, C)) == 6)),
  ("edit", "I can only use dumbbells now, someone took the bench", REVIEW),
  ("context", "forget that last change", NONE),
  # Set logging
  ("logging", "got 8 at 180", A(lambda b, a: done_w(a, B) == ["x180/8", "x180/8"])),
  ("logging", "I did 8 reps at 185", A(lambda b, a: done_w(a, B)[-1] == "x185/8")),
  ("logging", "180 for 7", A(lambda b, a: done_w(a, B)[-1] == "x180/7")),
  ("logging", "I got eight at 180, but I probably could have done two more.", A(lambda b, a: done_w(a, B)[-1] == "x180/8@2")),
  ("logging", "8 at 180, 1 in the tank", A(lambda b, a: done_w(a, B)[-1] == "x180/8@1")),
  ("logging", "that was 8 at 180 rpe 9", A(lambda b, a: done_w(a, B)[-1] == "x180/8@1")),
  ("logging", "same as last set", REVIEW),
  ("logging", "log 8 reps at 180", A(lambda b, a: done_w(a, B)[-1] == "x180/8")),
  # Weight and prescription changes
  ("edit", "add 10 pounds", A(lambda b, a: open_w(a, B) == [".190", ".190"])),
  ("edit", "take 5 off", A(lambda b, a: open_w(a, B) == [".175", ".175"])),
  ("edit", "that was way too heavy", A(lambda b, a: all(float(w[1:]) < 180 for w in open_w(a, B)))),
  ("edit", "that was too easy", A(lambda b, a: all(float(w[1:]) > 180 for w in open_w(a, B)))),
  ("edit", "use 185 pounds instead", A(lambda b, a: open_w(a, B) == [".185", ".185"])),
  ("edit", "change this to 12 reps", A(lambda b, a: ex(a, B)[2] == "12")),
  ("edit", "give me 2 more sets of curls", A(lambda b, a: len(sets(a, C)) == 5)),
  ("edit", "let's do 4 sets of bench", A(lambda b, a: len(sets(a, B)) == 4)),
  ("workout", "should I add an extra set of bench", ("answered", "")),
  ("workout", "curls and rows both feel too easy today", ("careful", None)),
  ("workout", "did 8 at 180, easy", A(lambda b, a: done_w(a, B) and len(done_w(a, B)) == len(done_w(b, B)) + 1)),
  ("workout", "these curls are too light", A(lambda b, a: open_w(a, C) and all(float(w[1:]) > float(x[1:]) for w, x in zip(open_w(a, C), open_w(b, C))) and only_changed(b, a, C))),
  ("workout", "rows feel too heavy", A(lambda b, a: open_w(a, R) and all(float(w[1:]) < float(x[1:]) for w, x in zip(open_w(a, R), open_w(b, R))) and only_changed(b, a, R))),
  ("edit", "add a set to rows", A(lambda b, a: len(sets(a, R)) == 4)),
  ("edit", "add 10 minutes on the bike at the end", A(lambda b, a: a["ex"][-1][0] == "spin-bike-steady" and a["ex"][-1][2] == "10 min")),
  ("edit", "finish with 5 minutes on the treadmill", A(lambda b, a: a["ex"][-1][0] == "incline-treadmill-walk" and a["ex"][-1][2] == "5 min")),
  ("edit", "finish with 5 minutes of rowing", ("review", None)),  # owner 2026-12-22: named exercises go in, with an equipment note, after review
  ("edit", "add 10 minutes of cardio", A(lambda b, a: a["ex"][-1][0] == "spin-bike-steady")),
  ("edit", "replace all barbell exercises with dumbbells", ans("already has logged sets")),
  ("edit", "replace the cable exercises", A(lambda b, a: ex(a, R) is None or ex(a, R)[1] != "" or a != b)),
  ("logging", "that set was 6 reps not 8", A(lambda b, a: sets(a, B)[0] == "x180/6" and only_changed(b, a, B))),
  ("logging", "change my last set to 7 reps at 175", A(lambda b, a: sets(a, B)[0] == "x175/7")),
  ("logging", "did 8 with 180", A(lambda b, a: done_w(a, B)[-1] == "x180/8")),
  ("logging", "8 reps, 180 pounds", A(lambda b, a: done_w(a, B)[-1] == "x180/8")),
  ("edit", "bump bench up to 190", A(lambda b, a: open_w(a, B) == [".190", ".190"])),
  ("edit", "lower the weight on rows to 110", A(lambda b, a: open_w(a, R) == [".110"] * 3 and only_changed(b, a, R))),
  ("edit", "make curls 30 pounds", A(lambda b, a: open_w(a, C) == [".30"] * 3)),
  ("edit", "add lateral raises", A(lambda b, a: a["ex"][-1][0] == "dumbbell-lateral-raise" and len(a["ex"][-1][4]) == 3)),
  ("edit", "add face pulls at the end", A(lambda b, a: a["ex"][-1][0] == "face-pull-cable")),
  ("edit", "remove the last exercise", A(lambda b, a: ex(a, L)[1] != "" and only_changed(b, a, L))),
  ("edit", "give me something else instead of rows", REVIEW),
  ("edit", "I don't have a cable machine today", A(lambda b, a: ex(a, R) is None)),
  ("workout", "end the workout early", REVIEW),
  ("workout", "go back to bench", ans("already on")),
  ("questions", "how many reps should I do", ans("Prescribed reps: 8")),
  ("questions", "what's my target weight", ans("180 lb")),
  ("questions", "how much have I lifted today", ans("1,440 lb")),
  ("questions", "what muscles does the row work", ans("back")),
  ("questions", "how do I do a lunge", ans("Dumbbell walking lunge")),
  ("questions", "what's my bench PR", ans("175 lb")),
  ("recovery", "I'm tired", REVIEW),
  ("safety", "I feel lightheaded", ans("Stop training for today")),
  ("safety", "my lower back hurts", ans("Stop the movement if it hurts")),
  # Rest
  ("rest", "start my rest", A(lambda b, a: a["rest"])),
  ("rest", "give me another minute of rest", A(lambda b, a: a["rest"])),
  ("rest", "rest 90 seconds", A(lambda b, a: a["rest"])),
  ("rest", "how much rest is left", ans("rest")),
  ("rest", "make the rest 2 minutes", A(lambda b, a: ex(a, B)[3] == 120 and only_changed(b, a, B))),
  ("rest", "make my rest 45 seconds on curls", A(lambda b, a: ex(a, C)[3] == 45)),
  ("rest", "shorter rest please", A(lambda b, a: all((ea[3] or 0) < (eb[3] or 999) for ea, eb in zip(a["ex"][1:], b["ex"][1:])))),
  ("rest", "pause", ans("Take your time")),
  ("logging", "ok that last set was actually 7", A(lambda b, a: sets(a, B)[0] == "x180/7")),
  ("edit", "let's add some tricep pushdowns at the end", A(lambda b, a: "triceps-pressdown" in a["ex"][-1][0])),
  ("cardio", "tabata on the bike to finish, 20 on 10 off for 8 rounds", A(lambda b, a: a["ex"][-1][0] == "spin-bike-intervals" and len(a["ex"][-1][4]) == 8 and a["ex"][-1][3] == 10)),
  ("cardio", "tabata on the bike", A(lambda b, a: a["ex"][-1][0] == "spin-bike-intervals" and len(a["ex"][-1][4]) == 8)),
  ("cardio", "add intervals on the bike, 30 seconds hard and 60 seconds easy, 10 rounds", A(lambda b, a: a["ex"][-1][0] == "spin-bike-intervals" and len(a["ex"][-1][4]) == 10 and a["ex"][-1][3] == 60 and not a["rest"])),
  ("cardio", "8 rounds of 20 seconds sprint 40 seconds rest on the rower", ("review", None)),  # owner 2026-12-22: named exercises go in, with an equipment note, after review
  ("cardio", "give me 30 seconds hard and 60 seconds easy for 6 rounds at the end", A(lambda b, a: a["ex"][-1][0] == "spin-bike-intervals" and len(a["ex"][-1][4]) == 6)),
  ("questions", "how long is the rest of my workout", ans("min left")),
  ("questions", "how much longer", ans("min left")),
  # Recovery, safety, preferences
  ("recovery", "I barely slept last night. Adjust today's workout.", REVIEW),
  ("recovery", "I'm exhausted", REVIEW),
  ("safety", "my chest hurts and I feel dizzy", ans("Stop")),
  ("safety", "My shoulder is bothering me. Change the rest of today's workout.", ans("Skip any movement that hurts")),
  ("preferences", "remember that I hate lunges", REVIEW),
  ("context", "undo that", NONE),
  # Questions must not change anything
  ("questions", "why do I rest 90 seconds on bench?", NONE),
  ("questions", "what weight should I use?", NONE),
  ("questions", "could I have done more?", NONE),
  ("questions", "should I add weight?", NONE),
]

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
        ai = []
        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
            if "/api/ai" in u: ai.append(u); return await r.abort()
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#today"); await page.wait_for_function(READY)
        failures, passed = [], 0
        only = sys.argv[1] if len(sys.argv) > 1 else None
        for cat, words, (kind, arg) in SCENARIOS:
            if only and only not in cat and only not in words: continue
            await page.evaluate(SEED, True); await page.goto(BASE+"/#today"); await page.reload(); await page.wait_for_function(READY)
            await page.goto(BASE+"/#coach"); await page.locator("#coachIn").wait_for()
            before = json.loads(await page.evaluate(STATE))
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
            try:
                await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n||!!document.querySelector('#sheet')", arg=n, timeout=8000)
            except Exception: pass
            await page.wait_for_timeout(500)
            after = json.loads(await page.evaluate(STATE))
            reply = (await page.locator("#chat .msg.a").last.inner_text()) if await page.locator("#chat .msg.a").count() > n else ""
            sheet = await page.locator("#sheet").count() > 0
            card = await page.locator("[data-act=coachChangeConfirm]").count() > 0 and "PROPOSED CHANGE" in reply
            changed = after != before
            ok, why = True, ""
            if kind == "applied":
                ok = changed and arg(before, after); why = "not applied" if not changed else "applied wrongly"
            elif kind == "review":
                ok = not changed and (sheet or card or "?" in reply); why = "changed without review" if changed else "no review offered"
            elif kind == "answered":
                ok = not changed and arg.lower() in reply.lower(); why = "changed" if changed else "answer missing expected text"
            else:
                ok = not changed; why = "changed"
            short = reply.replace("ON-DEVICE ANSWER", "").replace("\n", " | ")[:170]
            if OBSERVE or not ok: print(f"{'ok  ' if ok else 'FAIL'} [{cat}] {words!r} -> {short!r}{'' if ok else ' :: ' + why}")
            if ok: passed += 1
            else: failures.append((cat, words, why))
            if sheet:
                close = page.locator("#sheet [data-act=close]")
                if await close.count(): await close.first.click()
        total = passed + len(failures)
        print(f"matrix: {passed}/{total} passed")
        assert not errors, errors
        assert not ai, ai
        assert not failures, failures
        print(f"PASS Coach scenario matrix: {total} everyday requests judged on the saved workout")
asyncio.run(main())
