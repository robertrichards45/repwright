"""Chromium acceptance (BR3-28.01): Guided Coach starts at the correct phase from the real Start Workout button.
Plan WITHOUT a warm-up item: the coach first offers an optional general warm-up (the same guidance the Train card
shows) instead of jumping to set 1; "skip warm-up" records a skip and the next cue is set 1; nothing is logged as
performed. "start warm-up" starts a timer; "I already warmed up" asks for the actual minutes. The offer can be turned
off. Plan WITH a warm-up item: the planned warm-up still comes first and its note opens."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SEED = """async ([withWarm, offer]) => {
  const dow = new Date().getDay(), item = (exId, kind, sets, reps) => ({exId, kind, sets, reps, rest:90});
  const items = [];
  if (withWarm === 'legacy') items.push(
    {kind:'warmup',ex:'Band pull-aparts',sets:2,reps:'12',load:'Light',note:'Slow tempo'},
    {kind:'warmup',ex:'Easy spin bike',sets:1,reps:'3 min'});
  else if (withWarm) items.push({kind:'warmup', ex:'Warm-up', note:'5 min easy bike, then band pull-aparts'});
  items.push(item('barbell-bench-press','main',2,'8'), item('treadmill-run','acc',1,'10 min'));
  await RWDB.put('programs','gw',{id:'gw', name:'Guided warm-up', weeksTotal:4, blocks:[{name:'B', weeks:[1,2,3,4], days:[{dow, name:'Push day', items}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'gw', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  if (offer === false) st.settings.guidedWarmupOffer = false;
  if (withWarm === 'legacy') Object.assign(st.settings,{guideSpoken:false,guideAutoStart:false,
    aiConsent:true,aiConsentProvider:'openai',automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st); }"""

async def start(browser, withWarm, offer=True, posts=None):
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
    async def route(r):
        if not r.request.url.startswith(BASE + "/"):
            return await r.abort()
        if posts is not None and r.request.url.split("?")[0].endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        if posts is not None and r.request.method=="POST":
            posts.append(r.request.url)
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    if withWarm == "legacy":
        await ctx.add_init_script("""window.__authoredBridge=[]; window.__authoredPhoneVoice=[];
          window.RW_NATIVE={guidedCoach:true,platform:'ios'};
          window.ReactNativeWebView={postMessage:msg=>__authoredBridge.push(JSON.parse(msg))};
          if(window.speechSynthesis)window.speechSynthesis.speak=utterance=>__authoredPhoneVoice.push(utterance.text);
        """)
    page = await ctx.new_page(); page.set_default_timeout(8000)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE); await page.wait_for_timeout(300)
    await page.evaluate(SEED, [withWarm, offer]); await page.reload(); await page.wait_for_timeout(600)
    await page.locator("[data-act=startDay]").first.click(); await page.wait_for_timeout(500)
    if await page.locator("#rcSkip").count(): await page.locator("#rcSkip").click(); await page.wait_for_timeout(400)
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click(); await page.wait_for_timeout(400)
    if await page.locator("#guideStart").count(): await page.locator("#guideStart").click(); await page.wait_for_timeout(700)
    if await page.locator("#sheet").count(): await page.keyboard.press("Escape"); await page.wait_for_timeout(300)
    return ctx, page, errors

async def say(page, words):
    await page.evaluate("t => window.__rw.dispatch ? null : null", words)
    await page.get_by_role("button", name="Guided Coach options", exact=True).click() if await page.locator("#liveCoachText").count() == 0 and await page.get_by_role("button", name="Guided Coach options", exact=True).count() else None
    if await page.locator("#liveCoachText").count() == 0:
        await page.get_by_role("button", name="Talk to Coach").first.click(); await page.wait_for_timeout(300)
    await page.locator("#liveCoachText").fill(words); await page.locator("#liveCoachSend").click(); await page.wait_for_timeout(600)

status = lambda page: page.evaluate("() => document.querySelector('#guidedStatus')?.textContent || ''")
active = lambda page: page.evaluate("async () => await RWDB.get('kv','active')")

async def active_shortcut_foreground(browser):
    posts=[]
    ctx,page,errors=await start(browser,"legacy",posts=posts)
    initial=await active(page)
    wake="() => dispatchEvent(new CustomEvent('rw-guided-wake'))"
    listens="() => __authoredBridge.filter(x=>x.type==='guidedListen').map(x=>x.id)"
    await expect(page.locator("#guidedStatus")).to_be_visible()
    await page.evaluate("() => {location.hash='#today';}")
    await expect(page.locator("#guidedStatus")).to_have_count(0)
    await page.evaluate(wake)
    assert await page.evaluate(listens)==[], "The Shortcut opened its mic outside Train"
    await page.evaluate("() => {location.hash='#train';}")
    await expect(page.locator("#guidedStatus")).to_be_visible()
    await page.get_by_role("button",name="Type check-in",exact=True).click()
    await expect(page.locator("#sheet")).to_be_visible()
    await page.evaluate(wake)
    assert await page.evaluate(listens)==[], "The Shortcut opened a mic behind a written check-in"
    await page.keyboard.press("Escape")
    await expect(page.locator("#sheet")).to_have_count(0)
    await page.evaluate("""() => {window.__savedBridge=ReactNativeWebView; delete window.ReactNativeWebView;}""")
    await page.evaluate(wake)
    await page.evaluate("() => {window.ReactNativeWebView=__savedBridge;}")
    await expect(page.locator("#guidedStatus")).not_to_contain_text("Listening")
    await page.evaluate("""() => {
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      dispatchEvent(new CustomEvent('rw-guided-wake'));
      delete document.hidden;
    }""")
    assert await page.evaluate(listens)==[], "The Shortcut opened its mic while backgrounded"
    await page.get_by_role("button",name="Mute microphone",exact=True).click()
    await page.evaluate(wake)
    assert await page.evaluate(listens)==[]
    await page.get_by_role("button",name="Unmute microphone",exact=True).click()
    await page.evaluate(wake)
    first=await page.evaluate(listens)
    assert len(first)==1,first
    await page.evaluate(wake)
    assert await page.evaluate(listens)==first
    await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:"what’s next?"}}))""",first[0])
    await expect(page.locator("#guidedStatus")).not_to_contain_text("Listening")
    assert await active(page)==initial
    assert not posts and not errors,(posts,errors)
    await ctx.close()
    print("PASS active Guided Shortcut: only one foreground Train listen, never behind a sheet, muted, missing the bridge, or hidden")

async def authored_warmup_bookmark(b,mode):
 ctx=await b.new_context(viewport={'width':390,'height':844},service_workers='block',timezone_id='UTC')
 blocked=[]
 async def route(r):
  if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
   blocked.append(r.request.url);return await r.abort()
  if r.request.url.endswith('/api/health'):return await r.fulfill(json={'ok':True,'ai':False,'passcode':False})
  await r.continue_()
 await ctx.route('**/*',route)
 await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios',coachWake:true};window.mic=[];window.lines=[];
 window.ReactNativeWebView={postMessage:msg=>mic.push(JSON.parse(msg))};window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
 Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return [{name:'Installed',lang:'en-US',localService:true}]},
 cancel(){},speak(u){lines.push(u.text);setTimeout(()=>u.onend?.(),0);}}});""")
 p=await ctx.new_page(); p.set_default_timeout(4500); errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 await p.clock.install(time=__import__('datetime').datetime(2026,12,7,12,tzinfo=__import__('datetime').timezone.utc))
 await p.goto(BASE+'/#today')
 await p.get_by_role("button",name="Start blank workout").wait_for()
 await p.evaluate("""async()=>{
  const s=window.__rw.state.S;s.activeProgramId='probe';s.startDate='2026-12-07';s.profile.equipment=['bk','rw','bb'];s.dayOverrides={};delete s.pause;
  Object.assign(s.settings,{aiConsent:false,readinessCheckIn:false,guideSpoken:true,guideAutoStart:false,guideEffort:false,
   coachMicMuted:false,coachWakeEnabled:true,coachName:'Steve',guideConfirmationMic:true,deviceRoutineReadback:true,deviceVoiceFallback:true});
  await RWDB.put('kv','state',s);
  await RWDB.put('programs','probe',{id:'probe',name:'Phase audit',weeksTotal:2,blocks:[{name:'Phase',weeks:[1,2],days:[
    {dow:1,name:'Warm-up first',phaseRoutines:{version:1,warmup:[{id:'spin-bike-steady',minutes:2},{id:'rowing-machine-steady',minutes:3}]},
     items:[{exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:2,reps:'8',rest:30}]}]}]});
 }""")
 await p.reload()
 count=lambda:p.evaluate("()=>mic.filter(m=>m.type==='guidedListen').length")
 read=lambda:p.evaluate("()=>RWDB.get('kv','active')")
 async def say(text):
  await p.evaluate("""text=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:mic.findLast(m=>m.type==='guidedListen').id,text}}))""",text)
 async def hey(text):
  n=await count()
  await p.wait_for_function("()=>mic.some(m=>m.type==='coachWakePoll'&&m.name==='Steve')")
  await p.evaluate("""()=>{const w=mic.findLast(m=>m.type==='coachWakePoll');dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:w.name,epoch:w.epoch}}));}""")
  await p.clock.run_for(900)
  await expect(p.get_by_role('dialog',name='Talk to Steve',exact=True)).to_be_visible()
  await p.wait_for_function("n=>mic.filter(m=>m.type==='guidedListen'&&m.source==='wake').length>n",arg=n)
  await say(text)
 async def guide(text):
  n=await count()
  await p.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake',{detail:null}))")
  await p.wait_for_function("n=>mic.filter(m=>m.type==='guidedListen').length===n+1",arg=n)
  await say(text)
 await hey("Start today’s guided workout")
 await p.wait_for_url("**/#train")
 status=p.locator('#guidedStatus')
 await expect(status).to_contain_text('warm-up',ignore_case=True)
 await p.clock.run_for(200)
 initial=await read()
 assert initial['phaseRoutines']['warmup']==[{'id':'spin-bike-steady','minutes':2},{'id':'rowing-machine-steady','minutes':3}]
 assert await p.evaluate("()=>lines.some(l=>l.includes('stationary bike')&&l.includes('rowing machine')&&l.indexOf('stationary bike')<l.indexOf('rowing machine'))")
 assert len(initial['exercises'])==1 and not any(z['done'] for z in initial['exercises'][0]['sets'])
 await guide("Guide me through warm-up steps")
 phase=p.get_by_role('dialog',name='Warm-up steps')
 await expect(phase).to_contain_text("2 min on the stationary bike")
 await expect(phase).to_contain_text("3 min on the rowing machine")
 await guide("Start steps")
 await expect(phase.get_by_role('status')).to_contain_text('Step 1')
 await guide("Next step")
 await expect(phase.get_by_role('status')).to_contain_text('Step 2')
 # The pointer contains position/identity only, never notes or measurements.
 bookmark=await p.evaluate("()=>JSON.parse(sessionStorage.getItem('beyondrep.warmup-step.v1'))")
 assert set(bookmark)=={'version','id','start','phase','fingerprint','index','at'}
 assert bookmark['index']==1 and bookmark['id']==initial['id'] and bookmark['phase']=='warmup'
 assert await read()==initial and not blocked and not errors
 if mode=="close":
  await phase.get_by_role("button",name="Close guide",exact=True).click()
  assert not await p.evaluate("()=>sessionStorage.getItem('beyondrep.warmup-step.v1')")
 elif mode=="changed":
  await p.evaluate("""async()=>{const w=await RWDB.get('kv','active');
    w.phaseRoutines.warmup.reverse();await RWDB.put('kv','active',w);}""")
  initial=await read()
 elif mode=="expired":
  await p.evaluate("""()=>{const key='beyondrep.warmup-step.v1',x=JSON.parse(sessionStorage.getItem(key));
    x.at=Date.now()-31*60000;sessionStorage.setItem(key,JSON.stringify(x));}""")
 elif mode=="malformed":
  await p.evaluate("""()=>{const key='beyondrep.warmup-step.v1',x=JSON.parse(sessionStorage.getItem(key));
    x.index=99;sessionStorage.setItem(key,JSON.stringify(x));}""")
 elif mode=="resume":
  await guide("Start the step timer")
  await expect(phase.get_by_role("timer",name="Step time left")).to_contain_text("3:00")
 await p.reload()
 assert await count()==0 and not await p.evaluate("()=>lines.length")
 await expect(p.get_by_role("button",name="Resume Guided Coach",exact=True)).to_be_visible()
 await guide("Guide me through warm-up steps")
 await expect(phase).to_be_visible()
 if mode=="resume":
  await expect(phase.get_by_role('status')).to_contain_text('Step 2 of 3')
  await expect(phase.get_by_role('status')).to_contain_text("rowing machine")
  await expect(phase.get_by_role("button",name="Start step timer",exact=True)).to_be_visible()
  await expect(phase.get_by_role("timer",name="Step time left")).to_have_text("")
 else:
  await expect(phase.get_by_role("button",name="Start steps",exact=True)).to_be_visible()
  assert not await p.evaluate("()=>sessionStorage.getItem('beyondrep.warmup-step.v1')")
 assert await count()==1 and await read()==initial and not blocked and not errors
 assert not await p.evaluate("()=>mic.some(m=>m.type==='restStart'||m.type==='phaseTimerStart')")
 await ctx.close()
 print(f"PASS scheduled wake warm-up bookmark: {mode}")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        # No warm-up in the plan: optional general warm-up first, then skip -> set 1.
        ctx, page, errors = await start(browser, False)
        first = await status(page)
        assert "optional warm-up" in first and "skip warm-up" in first, first
        assert "rehearse Barbell bench press unloaded" in first and "Next up, Barbell bench press" not in first, first
        assert not any(z.get("done") for e in (await active(page))["exercises"] for z in e["sets"])
        assert "warm-up" in (await page.locator("main").inner_text()).lower()
        await say(page, "skip warm-up")
        assert "Mark the warm-up skipped?" in await status(page), await status(page)
        await say(page, "yes")
        a = await active(page)
        assert a["prePost"]["warmup"]["status"] == "skipped", a.get("prePost")
        assert not any(z.get("done") for e in a["exercises"] for z in e["sets"]), "skipping logged work"
        panel = (await page.locator("#sheet").inner_text()) if await page.locator("#sheet").count() else await status(page)
        assert "skipped" in panel.lower() and "Barbell bench press" in panel, panel[-300:]
        assert not errors, errors
        await ctx.close()
        # "I already warmed up" asks for the real minutes instead of guessing.
        ctx, page, errors = await start(browser, False)
        await say(page, "I already warmed up")
        text = (await page.locator("#sheet").inner_text()) if await page.locator("#sheet").count() else await status(page)
        assert "minute" in text.lower(), text[-300:]
        assert "warmup" not in ((await active(page)).get("prePost") or {}), "recorded a warm-up without minutes"
        await ctx.close()
        # A generic strength preparation has no blanket countdown; guide directs to a cardio row.
        ctx, page, errors = await start(browser, False)
        await say(page, "start warm-up")
        t = (await active(page)).get("phaseTimer") or (await active(page)).get("prePostTimer")
        txt = (await page.locator("#sheet").inner_text()) if await page.locator("#sheet").count() else ""
        assert not t and "cardio warm-up row" in (await status(page)), (t, await status(page), txt[-300:])
        await ctx.close()
        # The Settings switch is on by default and turns the offer off.
        ctx2 = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
        await ctx2.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        sp = await ctx2.new_page(); await sp.goto(BASE + "/#settings/all"); await sp.wait_for_timeout(500)
        box = sp.locator("#guidedWarmupOffer")
        assert await box.is_checked()
        await box.uncheck(); await sp.wait_for_timeout(300)
        assert await sp.evaluate("async () => (await RWDB.get('kv','state')).settings.guidedWarmupOffer") is False
        await ctx2.close()
        # Offer turned off: straight to set 1, as before.
        ctx, page, errors = await start(browser, False, offer=False)
        assert "Barbell bench press" in await status(page), await status(page)
        await ctx.close()
        # A note-only saved warm-up still appears before the working sets.
        ctx, page, errors = await start(browser, True)
        assert re.search(r"planned warm-up|written warm-up steps",await status(page)), await status(page)
        await expect(page.get_by_text("band pull-aparts").first).to_be_visible()
        assert not errors, errors
        await ctx.close()
        # A real saved plan can have multiple old-format warm-up rows. The
        # guided walkthrough preserves both exact prescriptions and order.
        posts=[]
        ctx, page, errors = await start(browser, "legacy", posts=posts)
        initial=await active(page)
        assert [e["exId"] for e in initial["exercises"]]==["barbell-bench-press","treadmill-run"],initial
        await expect(page.locator("#guidedStatus")).to_contain_text(re.compile(r"warm.up",re.I))
        await expect(page.locator("#guidedStatus")).not_to_contain_text("Next up, Barbell bench press")
        # A real short Guided voice check-in gets a generic Train pointer;
        # the exact saved warm-up note belongs only in the written walker.
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await page.evaluate("""()=>{
          const request=__authoredBridge.findLast(message=>message.type==='guidedListen');
          if(!request)throw Error('Expected an explicit Guided listen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:request.id,text:'Show me my full workout for today'}}));
        }""")
        brief=page.locator("#guidedStatus")
        await expect(brief).to_contain_text("open the workout to review the warm-up guidance")
        await expect(brief).to_contain_text("Barbell bench press")
        recap_text=await brief.inner_text()
        assert all(private not in recap_text for private in ("Slow tempo","Band pull-aparts","Easy spin bike")),recap_text
        assert await page.evaluate("()=>!__authoredPhoneVoice.length&&!__authoredBridge.some(m=>m.type==='guidedCue')")
        # Timer and editing controls sit under "Timer and options" on the warm-up card.
        await page.evaluate("()=>{for(const p of ['warmup','cooldown'])sessionStorage.setItem('br-phase-options-'+p,'1');document.querySelectorAll('details[data-phase-options]').forEach(d=>d.open=true)}")
        await page.get_by_role("button",name="Go through warm-up steps",exact=True).click()
        dialog=page.get_by_role("dialog")
        await expect(dialog.get_by_role("heading",name="Warm-up steps",exact=True)).to_be_visible()
        ordered=dialog.locator("#phaseStepGuide ol > li")
        await expect(ordered).to_have_count(2)
        await expect(dialog.locator("[data-step-move]")).to_have_count(0)
        await expect(ordered.nth(0)).to_contain_text("Band pull-aparts")
        await expect(ordered.nth(0)).to_contain_text(re.compile(r"(?:2\s*[×x]\s*12|2\s+sets.*12)",re.I))
        await expect(ordered.nth(0)).to_contain_text(re.compile(r"light",re.I))
        await expect(ordered.nth(0)).to_contain_text("Slow tempo")
        await expect(ordered.nth(1)).to_contain_text("Easy spin bike")
        await expect(ordered.nth(1)).to_contain_text(re.compile(r"3\s*min",re.I))

        await dialog.get_by_role("button",name="Start steps",exact=True).click()
        await expect(dialog.get_by_role("status")).to_contain_text("Step 1 of 2")
        await expect(dialog.get_by_role("status")).to_contain_text("Band pull-aparts")
        await dialog.get_by_role("button",name="Next step",exact=True).click()
        await expect(dialog.get_by_role("status")).to_contain_text("Step 2 of 2")
        await expect(dialog.get_by_role("status")).to_contain_text("Easy spin bike")
        await expect(dialog.get_by_role("timer",name="Step time left")).to_have_count(0)
        await dialog.get_by_role("button",name="Finish guide",exact=True).click()
        await expect(dialog.get_by_role("status")).to_contain_text("Nothing was recorded.")
        recorded=await active(page)
        assert not recorded.get("phaseTimer") and not recorded.get("prePostTimer"),recorded
        assert "warmup" not in (recorded.get("prePost") or {}),recorded
        assert recorded["exercises"]==initial["exercises"],"reading a warm-up changed the working sets"
        assert not posts and not errors,(posts,errors)
        await ctx.close()
        for mode in ("resume","close","changed","expired","malformed"):
            await authored_warmup_bookmark(browser,mode)
        # Same-tab reload never opens the mic by itself. An explicit native
        # Workout Coach Check-in can resume this exact previously guided workout.
        posts=[]
        ctx,page,errors=await start(browser,"legacy",posts=posts)
        initial=await active(page)
        wake="() => window.dispatchEvent(new CustomEvent('rw-guided-wake'))"
        count="() => __authoredBridge.filter(x=>x.type==='guidedListen').length"
        await page.reload()
        await expect(page.get_by_role("button",name="Resume Guided Coach",exact=True)).to_be_visible()
        assert await page.evaluate(count)==0
        await page.evaluate(wake)
        await page.wait_for_function("() => __authoredBridge.filter(x=>x.type==='guidedListen').length===1", timeout=2500)
        await expect(page.locator("#guidedStatus")).to_contain_text("Listening for one command")
        await page.evaluate(wake)
        assert await page.evaluate(count)==1
        assert await active(page)==initial
        assert not await page.evaluate("() => __authoredPhoneVoice.length")
        # A route round trip in the reloaded document is not the launch
        # context; the Shortcut cannot resurrect guidance on that return.
        await page.reload()
        await expect(page.get_by_role("button",name="Resume Guided Coach",exact=True)).to_be_visible()
        await page.evaluate("() => { location.hash='#today'; }")
        await expect(page.locator("[data-act='guideResume']")).to_have_count(0)
        await page.evaluate(wake)
        await page.evaluate("() => { location.hash='#train'; }")
        await expect(page.get_by_role("button",name="Resume Guided Coach",exact=True)).to_be_visible()
        await page.evaluate(wake)
        assert await page.evaluate(count)==0
        # The durable workout changed behind this tab: the old marker cannot
        # authorize a mic even though the old in-memory workout still matches.
        await page.reload()
        await expect(page.get_by_role("button",name="Resume Guided Coach",exact=True)).to_be_visible()
        await page.evaluate("async () => {const a=await RWDB.get('kv','active'); await RWDB.put('kv','active',{...a,start:a.start+1000});}")
        await page.evaluate(wake)
        await page.wait_for_timeout(200)
        assert await page.evaluate(count)==0
        assert not posts and not errors,(posts,errors)
        await ctx.close()
        await active_shortcut_foreground(browser)
        await browser.close()
    print("PASS Chromium 390px: no plan warm-up -> optional general warm-up offered first (not set 1); skip (confirmed with 'yes') records a skip and logs no work, then set 1; 'I already warmed up' asks for actual minutes; generic strength warm-up never starts a blanket timer; offer can be turned off; planned warm-up first, ordered imported prescriptions never start a timer or log work; deliberate Shortcut alone resumes the exact loaded Guide, and navigation and changed durable identity keep the mic off")

asyncio.run(main())
