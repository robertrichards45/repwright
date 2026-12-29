"""Shared per-set targets survive manual and reviewed typed edits into training.
A simulated installed voice read during rest preserves the actual set, timer, plan, and history.
Synthetic plan, no AI consent, and loopback GET requests only."""
import asyncio, os, sys
from playwright.async_api import async_playwright, expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()


BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const dow = new Date().getDay();
  await RWDB.put('programs','ps',{id:'ps', name:'Per-set plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[{dow, name:'Upper A', items:[
    {exId:'barbell-bench-press', ex:'Barbell bench press', kind:'main', sets:3, reps:'8', load:'185 lb', rest:120},
    {exId:'barbell-bent-over-row', ex:'Barbell bent-over row', kind:'acc', sets:3, reps:'10', load:'', rest:90}]}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'ps', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  Object.assign(st.settings, {units:'lb', coachAutoApply:false, aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  Object.assign(st.settings,{guideEffort:false,coachMicMuted:false,deviceVoiceFallback:true,deviceRoutineReadback:true,sound:false});
  st.voiceEngine='device';
  await RWDB.put('kv','state', st); }"""
BENCH = "async () => (await RWDB.get('programs','ps')).blocks.map(b => ({weeks:b.weeks, item:b.days[0].items[0]}))"

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True, service_workers="block")
        blocked = []
        async def loopback(r):
            if not r.request.url.startswith(BASE + "/") or r.request.method != "GET":
                blocked.append(r.request.url); return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True, "ai":False, "passcode":False})
            return await r.continue_()
        await ctx.route("**/*", loopback)
        await ctx.add_init_script("""window.planVoiceBridge=[];window.planVoiceSpeech=[];
          window.RW_NATIVE={platform:'ios',guidedCoach:true};
          window.ReactNativeWebView={postMessage:raw=>planVoiceBridge.push(JSON.parse(raw))};
          window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
          Object.defineProperty(window,'speechSynthesis',{value:{
            getVoices:()=>[{name:'Installed',lang:'en-US',localService:true}],cancel(){},
            speak(u){planVoiceSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}
          }});""")
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today")
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.reload()
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")

        # 1. Manual: change only set 2's reps and add a warm-up, in the day editor
        wk = await page.evaluate("async () => { const s=(await RWDB.get('kv','state')); const start=new Date(s.startDate+'T00:00'); return Math.floor((Date.now()-start)/(7*864e5))+1; }")
        dow = await page.evaluate("() => new Date().getDay()")
        await page.goto(f"{BASE}/#edit/{wk}:{dow}")
        sets = page.locator('details[data-plan-sets="0"]')
        await sets.locator("summary").click()
        await page.get_by_label("Barbell bench press Set 2 reps").fill("10")
        await sets.get_by_role("button", name="Add warm-up").click()
        await page.get_by_label("Barbell bench press Warm-up 1 reps").fill("8")
        await page.get_by_label("Barbell bench press Warm-up 1 weight in pounds").fill("95")
        check(await page.locator('input[data-ed="0"][data-k="sets"]').is_disabled(), "the set count follows the individual sets")
        check(await page.locator('details[data-plan-sets="1"]').count() == 1, "every lift offers individual sets")
        await page.locator("[data-act=edSave]").click()
        await expect(page.locator(".toast")).to_contain_text("Saved")
        stored = await page.evaluate(BENCH)
        rows = stored[0]["item"]["setTargets"]["rows"]
        check([(r["t"], r["r"], r["w"]) for r in rows] == [("w","8","95"), ("n","8","185"), ("n","10","185"), ("n","8","185")], "manual per-set edit saved exactly")
        check(stored[0]["item"]["sets"] == 4, "saved set count matches the rows")
        await page.goto(BASE + "/#plan")
        await expect(page.locator("main")).to_contain_text("Warm-up 1: 95 lb × 8 reps")

        # 2. Typed Coach reads the manual rows and changes another set through the reviewed plan write
        await page.goto(BASE + "/#coach")
        field = page.locator("#coachIn")
        async def say(text):
            answers = page.locator("#chat .msg.a")
            i = await answers.count()
            await field.fill(text); await field.press("Enter")
            await expect(answers.nth(i)).to_be_visible()
            return answers.nth(i)
        before = await page.evaluate(BENCH)
        card = await say("Make the third set of barbell bench press 195 lb today")
        await expect(card).to_contain_text("Set 3: 185 lb × 8 reps")
        await expect(card).to_contain_text("Set 3: 195 lb × 8 reps")
        check(await page.evaluate(BENCH) == before, "a proposal changes nothing before confirmation")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Saved to your plan")
        stored = await page.evaluate(BENCH)
        today = next(b for b in stored if wk in b["weeks"])
        check([r["w"] for r in today["item"]["setTargets"]["rows"]] == ["95", "185", "185", "195"], "Coach kept the manual rows and changed only set 3")
        check([r["r"] for r in today["item"]["setTargets"]["rows"]] == ["8", "8", "10", "8"], "manual reps survived the Coach edit")
        others = [b for b in stored if wk not in b["weeks"]]
        check(all(b["item"]["setTargets"]["rows"][3]["w"] == "185" for b in others), "today-only Coach change left other weeks alone")

        # 3. A request without a scope asks first; the answer applies it
        ask = await say("Remove the first warm-up set of barbell bench press")
        await expect(ask).to_contain_text("today’s planned workout only")
        await page.locator('[data-act="coachChoice"]', has_text="Today only").click()
        card = page.locator("#chat .msg.a").last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Saved to your plan")
        today = next(b for b in await page.evaluate(BENCH) if wk in b["weeks"])
        check([r["t"] for r in today["item"]["setTargets"]["rows"]] == ["n", "n", "n"], "warm-up removed after the scope answer")

        # 4. The manual editor shows Coach's change
        await page.goto(f"{BASE}/#edit/{wk}:{dow}")
        await page.locator('details[data-plan-sets="0"]').wait_for()
        await expect(page.get_by_label("Barbell bench press Set 3 weight in pounds")).to_have_value("195")
        await expect(page.get_by_label("Barbell bench press Set 2 reps")).to_have_value("10")
        await page.locator("[data-act=edCancel]").click()

        # 5. Starting today's workout uses exactly these sets
        await page.goto(BASE + "/#today")
        await page.locator('button.today-start[data-act="startDay"]').click()
        # Train is published only after the IndexedDB start transaction commits.
        # Wait for that UI signal before checking the persisted set rows.
        await expect(page).to_have_url(BASE + "/#train")
        active = await page.evaluate("async () => (await RWDB.get('kv','active')).exercises.map(e => ({id:e.exId, sets:e.sets.map(z => [z.t, z.r, z.w])}))")
        bench = next(e for e in active if e["id"] == "barbell-bench-press")
        check(bench["sets"] == [["n","8","185"], ["n","10","185"], ["n","8","195"]], "the started workout uses the revised per-set plan")
        row = next(e for e in active if e["id"] == "barbell-bent-over-row")
        check(len(row["sets"]) == 3 and all(s[0] == "n" for s in row["sets"]), "an untouched lift keeps its normal sets")
        # 6. Read the exact authored target hands-free after saving a real first working set.
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).check()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.locator('[data-act="doneSet"][data-ei="0"][data-si="0"]').click()
        await page.wait_for_function("""async()=> {
          const w=await RWDB.get('kv','active');
          return w?.restEnd>Date.now()&&w.exercises.find(e=>e.exId==='barbell-bench-press').sets[0].done;
        }""")
        state=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('programs'),RWDB.all('sessions')])")
        active_before,plans_before,history_before=await state()
        bench_before=next(e for e in active_before["exercises"] if e["exId"]=="barbell-bench-press")
        check(bench_before["target"]["reps"]=="8" and bench_before["sets"][1]["r"]=="10" and bench_before["sets"][2]["w"]=="195",
              "active plan retains the separate manual and reviewed Coach edits")
        check(active_before["restSource"]["set"]==bench_before["sets"][0]["id"], "the timer belongs to saved set 1")
        await page.evaluate("()=>{planVoiceSpeech.length=0;dispatchEvent(new Event('rw-guided-wake'))}")
        await page.wait_for_function("()=>planVoiceBridge.filter(x=>x.type==='guidedListen').length===1")
        await page.evaluate("""()=> {
          const {id}=planVoiceBridge.findLast(x=>x.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'What are the reps and rest for my next set?'}}));
        }""")
        await expect(page.locator("#guidedStatus")).to_contain_text("Entered reps for this set: 10")
        await expect(page.locator("#guidedStatus")).to_contain_text("Prescribed rest after this set: 120 seconds")
        await page.wait_for_function("()=>planVoiceSpeech.some(x=>x.includes('10 reps')&&x.includes('120 seconds'))")
        check(await state()==[active_before,plans_before,history_before], "simulated spoken read kept the actual set, timer, plan and history unchanged")
        await _finish_tap(page, page.locator('[data-act="finishW"]').first)
        await expect(page.get_by_role("dialog")).to_contain_text("Workout complete")
        active_after,plans_after,history_after=await state()
        saved=next(s for sid,s in history_after if sid==active_before["id"])
        check(not active_after and plans_after==plans_before and len(history_after)==len(history_before)+1 and saved["setCount"]==1,
              "finishing saved only one actual set without changing the authored plan")
        check(saved["exercises"][0]["sets"]==[bench_before["sets"][0]],
              "unfinished prescribed targets did not become logged results")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("plan_set_targets_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
