"""Chromium acceptance for one-tap Coach feedback (RW-P50.05). Synthetic data."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
FREQ = "async () => (await RWDB.get('kv','state')).settings.coachFrequency"
async def actual_rir(browser):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    posts=[]
    async def routes(r):
        if not r.request.url.startswith(BASE+"/"):
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        if r.request.method!="GET":
            posts.append(r.request.url)
            return await r.abort()
        await r.continue_()
    await ctx.route("**/*",routes)
    await ctx.add_init_script("window.RW_NATIVE={guidedCoach:true};window.rirMic=[];window.ReactNativeWebView={postMessage:raw=>rirMic.push(JSON.parse(raw))};")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    field=page.get_by_role("textbox",name="Message")
    reply=page.locator("#chat .msg.a").last
    confirm=page.locator("[data-act=coachChangeConfirm]")
    status=page.locator("#guidedStatus")
    async def snapshot():
        return await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
    async def seed(mode):
        await page.goto(BASE+"/#coach")
        await expect(field).to_be_visible()
        await page.evaluate("""async mode=>{
          const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
          Object.assign(s.settings,{units:'lb',aiConsent:true,aiConsentProvider:'openai',guideAutoStart:false,
            guideHeartRate:false,guideEffort:false,coachMicMuted:false,guidedWarmupOffer:false,automaticWorkoutReviews:false});
          await RWDB.put('kv','state',s);
          const now=Date.now(),at=now-10000;
          const bench={uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',
            target:{sets:2,reps:'8',rest:120},sets:[
              {id:'completed',t:mode==='warmup'?'w':'n',done:true,at,w:'125',u:'lb',r:'8',rpe:'8',
               feedback:{note:'Private fixture note must remain',effort:'right',stoppedEarly:false}},
              {id:'unfinished',t:'n',done:false,w:'',r:'',u:'lb'}]};
          const cardio={uid:'bike',exId:'spin-bike-steady',kind:'cardio',name:'Spin bike',target:{sets:1,reps:'6 min',rest:0},
            sets:[{id:'ride',t:'n',done:mode==='cardio-newer'||mode==='tie',at:mode==='tie'?at:now-1000,min:'6'}]};
          const workout={id:'rir-'+mode,name:'Exact reps in reserve',start:now-180000,swaps:[],
            workoutNote:'Preserve the workout note',exercises:[bench,cardio]};
          if(mode==='typed'||mode==='pair-typed')Object.assign(workout,{restEnd:now+120000,restFor:bench.name,restSource:{exercise:'bench',set:'completed',at}});
          if(mode==='existing-pain')bench.sets[0].feedback.effort='pain';
          if(mode==='early-stop')bench.sets[0].feedback.stoppedEarly=true;
          await RWDB.put('kv','active',workout);
        }""",mode)
        await page.reload()
        await expect(field).to_be_visible()
    async def send(text):
        await field.fill(text)
        await field.press("Enter")
    async def dictate(text):
        n=await page.evaluate("()=>rirMic.filter(m=>m.type==='guidedListen').length")
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await page.wait_for_function("n=>rirMic.filter(m=>m.type==='guidedListen').length>n",arg=n)
        await page.evaluate("""text=>dispatchEvent(new CustomEvent('rw-guided-result',{
          detail:{id:rirMic.findLast(m=>m.type==='guidedListen').id,text}}))""",text)
    async def exact_save(before,value):
        await page.wait_for_function("async value=>(await RWDB.get('kv','active')).exercises[0].sets[0].rir===value",arg=value)
        before[0]["exercises"][0]["sets"][0]["rir"]=value
        assert await snapshot()==before
    await seed("typed")
    before=await snapshot()
    await send("RIR 0")
    for message in ("Log reps in reserve","Barbell bench press","0 reps in reserve"):
        await expect(reply).to_contain_text(message)
    await expect(confirm).to_have_count(1)
    assert await snapshot()==before and not posts
    await confirm.last.click()
    await expect(reply).to_contain_text("Saved 0 reps in reserve for Barbell bench press, set 1.")
    await exact_save(before,0)
    await page.goto(BASE+"/#train")
    await _finish_tap(page, page.locator("[data-act=finishW]").first)
    await expect(page.get_by_role("dialog")).to_contain_text("Workout complete")
    await page.goto(BASE+"/#session/rir-typed")
    await page.reload()
    await expect(page.locator("[data-set-feedback]").filter(has_text="Private fixture note must remain")).to_contain_text("0 reps in reserve")
    saved=await page.evaluate("()=>RWDB.get('sessions','rir-typed')")
    assert saved["exercises"][0]["sets"][0]["rir"]==0 and saved["exercises"][0]["sets"][0]["rpe"]=="8"
    projected=await page.evaluate("""id=>{
      const workout=window.__rw.state.SESS.find(item=>item.id===id);
      return [sessionText(workout),JSON.stringify(workoutReviewData(workout)),coachSystem('How was my workout?')];
    }""","rir-typed")
    assert all("0 reps in reserve" not in output and '"rir":' not in output for output in projected)
    for mode,phrase in [("tie","RIR 3"),("cardio-newer","RIR 3"),("warmup","RIR 3"),("ambiguous","RIR 3 or 4"),("ambiguous-words","RIR three or four")]:
        await seed(mode)
        before=await snapshot()
        await send(phrase)
        await expect(reply).to_contain_text("On-device answer")
        await expect(reply).to_contain_text("Nothing was saved")
        await expect(confirm).to_have_count(0)
        assert await snapshot()==before and not posts
    await seed("guided")
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    before=await snapshot()
    await dictate("three more in the tank")
    for message in ("Barbell bench press","3 reps in reserve","Confirm or cancel."):
        await expect(status).to_contain_text(message)
    await expect(page.locator("[data-act=guideConfirm]")).to_have_count(1)
    assert await snapshot()==before and not posts
    await dictate("confirm")
    await expect(status).to_contain_text("Saved 3 reps in reserve for Barbell bench press, set 1.")
    await exact_save(before,3)
    pair="This set felt hard, and I had two reps left"
    def pair_expected(before,value=2,effort="hard"):
        row=before[0]["exercises"][0]["sets"][0]
        row["rir"]=value
        row["feedback"]["effort"]=effort
        return before
    await seed("pair-typed")
    before_pair=await snapshot()
    await send(pair)
    for marker in ("Barbell bench press",re.compile("set 1",re.I),re.compile("hard",re.I),"2 reps in reserve"):
        await expect(reply).to_contain_text(marker)
    await expect(reply).not_to_contain_text("Private fixture note must remain")
    await expect(confirm).to_have_count(1)
    assert await snapshot()==before_pair
    await confirm.last.click()
    await expect(reply).to_contain_text("Saved the effort rating and 2 reps in reserve")
    await page.wait_for_function("async()=>{const z=(await RWDB.get('kv','active')).exercises[0].sets[0];return z.rir===2&&z.feedback.effort==='hard'}")
    assert await snapshot()==pair_expected(before_pair)
    local_chat=await page.evaluate("""async()=>{
      const rows=(await RWDB.get('kv','chat'))||[];
      return [rows,RWMemory.outboundChat(rows)];
    }""")
    assert any(m.get("content")==pair and m.get("local") for m in local_chat[0])
    assert all(pair not in str(m) for m in local_chat[1])

    for mode,words in [("tie",pair),("cardio-newer",pair),("warmup",pair),
                       ("existing-pain",pair),("early-stop",pair),
                       ("pair-malformed","This set felt hard and I had 11 reps left")]:
        await seed(mode)
        prior=await snapshot()
        await send(words)
        await expect(reply).to_contain_text("On-device answer")
        await expect(reply).to_contain_text("Nothing was saved")
        await expect(confirm).to_have_count(0)
        assert await snapshot()==prior

    await seed("pair-stale")
    await send(pair)
    await expect(confirm).to_have_count(1)
    await page.evaluate("""async()=>{
      const w=await RWDB.get('kv','active');
      Object.assign(w.exercises[0].sets[1],{done:true,at:Date.now(),r:'6',w:'145',u:'lb'});
      await RWDB.put('kv','active',w);
    }""")
    newer=await snapshot()
    await confirm.last.click()
    await expect(reply).to_contain_text(re.compile("changed|expired",re.I))
    assert await snapshot()==newer

    await seed("pair-failed-storage")
    prior=await snapshot()
    await send(pair)
    await expect(confirm).to_have_count(1)
    await page.evaluate("""()=>{
      const real=RWDB.compareAndPutActive;
      window.atomicPairAttempts=0;
      RWDB.compareAndPutActive=async(...a)=>{
        RWDB.compareAndPutActive=real; atomicPairAttempts++;
        throw Error('fixture IndexedDB pre-commit failure');
      };
    }""")
    await confirm.last.click()
    await expect(reply).to_contain_text(re.compile("couldn’t verify|couldn’t save|nothing was saved",re.I))
    assert await page.evaluate("()=>atomicPairAttempts")==1
    assert await snapshot()==prior

    await seed("pair-guided")
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    before_pair=await snapshot()
    await dictate("I had zero reps left and that set felt too hard")
    for marker in ("Barbell bench press",re.compile("set 1",re.I),re.compile("hard",re.I),"0 reps in reserve","Confirm or cancel."):
        await expect(status).to_contain_text(marker)
    await expect(status).not_to_contain_text("Private fixture note must remain")
    await expect(page.locator("[data-act=guideConfirm]")).to_have_count(1)
    assert await snapshot()==before_pair and not posts
    await dictate("confirm")
    await expect(status).to_contain_text("Saved the effort rating and 0 reps in reserve")
    await page.wait_for_function("async()=>{const z=(await RWDB.get('kv','active')).exercises[0].sets[0];return z.rir===0&&z.feedback.effort==='hard'}")
    assert await snapshot()==pair_expected(before_pair,0)
    assert not posts and not errors
    await ctx.close()


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#coach"); await page.wait_for_timeout(500)
        async def pick(label):
            await page.goto(BASE + "/#coach"); await page.wait_for_timeout(250)
            await page.locator("[data-act=coachFeedback]").click()
            await page.get_by_role("button", name=label, exact=True).click(); await page.wait_for_timeout(300)
        # Too much talking lowers encouragement one step, with undo; at the floor it suggests On demand.
        await pick("Too much talking")
        assert await page.evaluate(FREQ) == "minimal"
        await page.locator(".toast button").click(); await page.wait_for_timeout(300)
        assert await page.evaluate(FREQ) == "normal", "undo did not restore"
        await pick("Too much talking"); await pick("Too much talking")
        assert await page.evaluate(FREQ) == "minimal"
        assert "On demand" in await page.locator(".toast").inner_text()
        await pick("More encouragement")
        assert await page.evaluate(FREQ) == "normal"
        # Command, advice and voice problems open a report in the right category and change nothing else.
        for label, cat in [("Wrong command", "command"), ("Unhelpful advice", "guidance"), ("Voice quality", "audio")]:
            await pick(label)
            assert await page.locator("#rpCat").input_value() == cat, label
            await page.evaluate("() => document.querySelectorAll('.sheet-bg, #sheet').forEach(x => x.remove())")
        assert await page.evaluate(FREQ) == "normal"
        counts = await page.evaluate("async () => (await RWDB.get('kv','state')).coachFeedback")
        assert counts == {"talking": 3, "more": 1, "command": 1, "advice": 1, "voice": 1}, counts
        assert not errors, errors
        await actual_rir(browser)
        await browser.close()
    print("PASS Chromium 390px: Coach feedback — less talking lowers encouragement with undo (and suggests On demand at the floor), more raises it, command/advice/voice open the matching report category; counts stay local")
asyncio.run(main())
