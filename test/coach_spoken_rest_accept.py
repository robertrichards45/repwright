"""Explicit on-device Guided rest controls. Real IndexedDB, no paid APIs."""
import asyncio
import os
import re
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", os.environ.get("RW_BASE", "http://127.0.0.1:3187")).rstrip("/")
SPEECH = """
  window.RW_NATIVE = {guidedCoach:true};
  window.fixtureNative = [];
  window.fixtureInstalled = false;
  window.fixturePhoneReadbacks = [];
  window.ReactNativeWebView = {postMessage(message){fixtureNative.push(JSON.parse(message));}};
  window.SpeechSynthesisUtterance = class {constructor(text){this.text=text;}};
  Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return fixtureInstalled ? [{name:'Fixture local',lang:navigator.language,localService:true}] : [];},cancel(){},
    speak(u){fixturePhoneReadbacks.push({text:u.text,voice:u.voice?.name});setTimeout(()=>u.onend?.(),0);}
  }});
  window.fixtureSpeak = (id,text) => dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
"""
SEED = """async mode=>{
  const s=(await RWDB.get('kv','state'))||window.__rw.state.S;
  Object.assign(s.settings,{aiConsent:false,guideAutoStart:false,guideHeartRate:false,
    guideEffort:false,guidedWarmupOffer:false,coachMicMuted:false,restDefault:120});
  await RWDB.put('kv','state',s);
  const now=Date.now(), workout={id:'rest-fixture-'+mode,name:'Session',start:now-15000,swaps:[],
    exercises:[{uid:'bench',name:'Barbell bench press',exId:'barbell-bench-press',kind:'strength',
      target:{sets:2,reps:8,rest:120},sets:[{id:'one',t:'n',done:true,at:now-5000,r:'8',w:'135',u:'lb',
        feedback:{note:'Right on target',effort:'right'}},{id:'two',t:'n',done:false,r:'',w:'',u:'lb'}]}]};
  if(mode==='rest'||mode==='stale'||mode==='combined'){
    Object.assign(workout,{restEnd:now+120000,restFor:'Barbell bench press',
      restSource:{exercise:'bench',set:'one',at:now-5000}});
    if(mode==='combined'){
      workout.exercises.push({uid:'curl',name:'Dumbbell curl',exId:'dumbbell-curl',kind:'strength',
        target:{sets:1,reps:8,rest:120},sets:[{id:'other',t:'n',done:false,r:'',w:'',u:'lb'}]});
      Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai'});
      await RWDB.put('kv','state',s);
    }
  }else if(mode==='warmup'){
    workout.exercises[0].sets[0]={id:'one',t:'n',done:false,r:'',w:'',u:'lb'};
    workout.phaseTimer={version:1,phase:'warmup',target:180,elapsed:0,status:'running',startedAt:now};
  }else if(mode==='cardio'){
    workout.exercises=[{uid:'bike',exId:'spin-bike-intervals',name:'Spin bike — intervals',kind:'cardio',
      target:{sets:2,reps:'30 s hard',rest:60},sets:[{id:'r1',t:'n'},{id:'r2',t:'n'}]}];
  }
  await RWDB.put('kv','active',workout);
}"""

async def main(combined_only=False, voice_pair=None):
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        context = await browser.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True, service_workers="block" if voice_pair else "allow")
        blocked = []
        async def no_provider(route):
            request = route.request
            if request.url.startswith(BASE+"/") and request.url.endswith("/api/health"):
                return await route.fulfill(json={"ok":True,"ai":combined_only,"passcode":False,**({"provider":"openai"} if combined_only else {})})
            if "/api/" in request.url:
                if request.method == "POST":
                    blocked.append(request.url)
                return await route.abort()
            if not request.url.startswith(BASE+"/"):
                return await route.abort()
            return await route.continue_()
        await context.route("**/*", no_provider)
        await context.add_init_script(SPEECH)
        page = await context.new_page()
        page.set_default_timeout(8000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.goto(BASE+"/#today")
        await page.get_by_role("button", name="Start blank workout", exact=True).wait_for()
        status = page.locator("#guidedStatus")
        confirm = page.locator('[data-act="guideConfirm"]')
        read = lambda: page.evaluate("()=>RWDB.get('kv','active')")
        cancellations = lambda: page.evaluate("()=>fixtureNative.filter(x=>x.type==='restCancel').length")

        async def guide(mode, spoken=False, routine_phone=False):
            await page.evaluate(SEED, mode)
            if spoken:
                await page.evaluate("""async value=>{
                  const s=await RWDB.get('kv','state');
                  Object.assign(s.settings,{deviceRoutineReadback:value,deviceVoiceFallback:true});
                  await RWDB.put('kv','state',s);
                }""",routine_phone)
            await page.goto(BASE+"/#train")
            await page.reload()
            await page.get_by_role("button", name="Guided Coach", exact=True).click()
            await page.locator("#guideEffort").uncheck()
            await page.locator("#guideSpoken").set_checked(spoken)
            if spoken:
                await page.locator("#guideConfirmationMic").uncheck()
            await page.locator("#guideStart").click()
            await expect(status).to_be_visible()

        async def say(text):
            n = await page.evaluate("()=>fixtureNative.filter(x=>x.type==='guidedListen').length")
            await page.get_by_role("button", name="Voice check-in", exact=True).click()
            await page.wait_for_function("n=>fixtureNative.filter(x=>x.type==='guidedListen').length>n", arg=n)
            await page.evaluate("text=>fixtureSpeak(fixtureNative.findLast(x=>x.type==='guidedListen').id,text)", text)

        if voice_pair:
            await guide("combined",spoken=True,routine_phone=voice_pair!="opted-out")
            await page.evaluate("()=>window.fixtureInstalled=true")
            if voice_pair=="private":
                await page.evaluate("""async()=>{
                  const w=window.__rw.state.ACTIVE;
                  w.exercises[1].name='Dumbbell curl (private marker pangolin)';
                  await RWDB.put('kv','active',w);
                }""")
            before=await read()
            listens=lambda:page.evaluate("()=>fixtureNative.filter(x=>x.type==='guidedListen').map(x=>x.id)")
            if voice_pair=="changed":
                await page.evaluate("""()=>{
                  const original=RWDB.get;
                  RWDB.get=(store,key)=>{
                    if(store!=='kv'||key!=='active')return original(store,key);
                    RWDB.get=original;
                    return new Promise(resolve=>window.releaseRestRead=()=>resolve(original(store,key)));
                  };
                }""")
            n=len(await listens())
            await page.evaluate("""()=>{
              dispatchEvent(new Event('rw-guided-wake'));
              fixtureSpeak(fixtureNative.findLast(x=>x.type==='guidedListen').id,
                'How much rest is left, and what exercise follows this exercise?');
            }""")
            assert len(await listens())==n+1
            if voice_pair=="changed":
                await page.wait_for_function("()=>typeof window.releaseRestRead==='function'")
                await page.evaluate("""async()=>{
                  const w=await RWDB.get('kv','active');
                  w.restEnd+=10000;w.exercises[1].name='Different later movement';
                  await RWDB.put('kv','active',w);
                }""")
                before=await read()
                await page.evaluate("()=>window.releaseRestRead()")
                await expect(status).to_contain_text("couldn’t verify the current lifting rest")
            else:
                await expect(status).to_contain_text("Dumbbell curl")
                if voice_pair=="private":
                    await expect(status).to_contain_text("private marker pangolin")
                    assert not await page.evaluate("()=>fixturePhoneReadbacks.some(x=>x.text.includes('pangolin'))")
            spoken="fixturePhoneReadbacks.some(x=>x.text.includes('remaining')&&x.text.includes('Following exercise: Dumbbell curl.')&&x.voice==='Fixture local')"
            if voice_pair=="saved":
                await page.wait_for_function("()=>"+spoken,timeout=2500)
            else:
                assert not await page.evaluate("()=>"+spoken)
            assert len(await listens())==n+1 and await read()==before and not blocked and not errors
            await browser.close()
            return

        await guide("combined")
        initial_pair=await read()
        before_pair_cancels=await cancellations()
        async def type_pair(text):
            await page.get_by_role("button",name="Type check-in",exact=True).click()
            form=page.get_by_role("dialog",name="Coach check-in")
            await form.locator("#guideInput").fill(text)
            await form.get_by_role("button",name="Send",exact=True).click()
            await expect(form).to_have_count(0)
        await say("Pause rest")
        await expect(confirm).to_be_visible()
        await say("How much rest is left, and what exercise follows this exercise?")
        await expect(status).to_contain_text(re.compile(r"Rest timer: [1-9]\d* seconds? remaining\."))
        await expect(status).to_contain_text("Dumbbell curl")
        await expect(confirm).to_have_count(0)
        await say("yes")
        await expect(status).to_contain_text("That was just a readback")
        assert await read()==initial_pair and await cancellations()==before_pair_cancels
        await type_pair("What exercise follows this exercise; rest timer status")
        await expect(status).to_contain_text("Dumbbell curl")
        await expect(status).to_contain_text("Rest timer:")
        await type_pair("What exercise follows this exercise, and skip the rest timer")
        await expect(status).to_contain_text("Ask separately to change the timer")
        await expect(confirm).to_have_count(0)
        assert await read()==initial_pair and await cancellations()==before_pair_cancels
        await say("Pause rest")
        await expect(confirm).to_be_visible()
        await confirm.click()
        await expect(status).to_contain_text("Rest timer paused.")
        paused=await read()
        assert paused["restEnd"]==0 and paused["restPausedMs"]>0
        assert paused["restSource"]==initial_pair["restSource"]
        assert paused["exercises"]==initial_pair["exercises"] and not paused.get("interval")
        await type_pair("What exercise follows this exercise; rest timer status")
        await expect(status).to_contain_text(re.compile(r"Rest timer paused: [1-9]\d* seconds? remaining\."))
        await expect(status).to_contain_text("Dumbbell curl")
        assert await read()==paused
        assert not blocked and not errors,(blocked,errors)

        # Ordinary typed Coach should use the same current saved owner,
        # without leaving an older timer card actionable or going to AI.
        await guide("combined")
        await page.goto(BASE+"/#coach")
        initial_chat=await read()
        before_chat_cancels=await cancellations()
        chat=page.locator("#chat")
        async def send_chat(text):
            await page.locator("#coachIn").fill(text)
            await page.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()
        await send_chat("Pause rest")
        paused_card=chat.locator(".cc-card").filter(has_text="Pause the current rest timer").last
        await expect(paused_card.get_by_role("button",name="Make this change",exact=True)).to_be_visible()
        await send_chat("How much rest is left, and what exercise follows this exercise?")
        last_line=chat.locator(".msg.a").last
        await expect(last_line).to_contain_text(re.compile(r"Rest timer: [1-9]\d* seconds? remaining\."))
        await expect(last_line).to_contain_text("Dumbbell curl")
        await expect(last_line).to_contain_text("On-device answer")
        await expect(paused_card.get_by_role("button",name="Make this change",exact=True)).to_have_count(0)
        await expect(paused_card.get_by_role("status")).to_contain_text("Cancelled")
        await send_chat("yes")
        await expect(last_line).to_contain_text("That was just a readback")
        await send_chat("What exercise follows this exercise and skip the rest timer")
        await expect(last_line).to_contain_text("Ask separately to change the timer")
        assert await read()==initial_chat and await cancellations()==before_chat_cancels
        await send_chat("Pause rest")
        await expect(paused_card.get_by_role("button",name="Make this change",exact=True)).to_be_visible()
        await paused_card.get_by_role("button",name="Make this change",exact=True).click()
        await expect(last_line).to_contain_text("Rest timer paused.")
        chat_paused=await read()
        assert chat_paused["restEnd"]==0 and chat_paused["restPausedMs"]>0
        assert chat_paused["restSource"]==initial_chat["restSource"] and chat_paused["exercises"]==initial_chat["exercises"]
        await send_chat("What exercise follows this exercise; rest timer status")
        await expect(last_line).to_contain_text(re.compile(r"Rest timer paused: [1-9]\d* seconds? remaining\."))
        await expect(last_line).to_contain_text("Dumbbell curl")
        assert await read()==chat_paused and not blocked and not errors,(blocked,errors)
        if combined_only:
            await browser.close()
            print("PASS: combined lifting-rest and following movement reads stay local and cannot approve an old pause")
            return
        await guide("rest")
        initial = await read()
        before_native = await cancellations()
        await say("How much rest is left?")
        await expect(status).to_contain_text(re.compile(r"Rest timer: [1-9]\d* seconds? remaining\."))
        spoken_remaining = int(re.search(r"Rest timer: (\d+)", await status.inner_text()).group(1))
        current_remaining = await page.evaluate("deadline=>Math.ceil((deadline-Date.now())/1000)", initial["restEnd"])
        assert current_remaining <= spoken_remaining <= current_remaining+2
        assert await read() == initial
        assert await cancellations() == before_native
        await say("Can I skip the next exercise?")
        await expect(confirm).to_have_count(0)
        assert await read() == initial
        await say("Skip the rest timer")
        await expect(status).to_contain_text("Skip the current rest timer?")
        await expect(confirm).to_be_visible()
        assert await read() == initial
        assert await cancellations() == before_native
        await say("confirm")
        await expect(status).to_contain_text("Rest timer skipped. Your workout log is unchanged.")
        after = await read()
        assert after == {**{k:v for k,v in initial.items() if k!="restSource"}, "restEnd":0, "restFor":""}
        assert await cancellations() == before_native + 1

        # A later explicit rest request must supersede a pending Guided set
        # review, even if no timer is running.
        await say("I did seven reps at 135 pounds")
        await expect(confirm).to_be_visible()
        await say("Skip the rest timer")
        await expect(status).to_contain_text("No lifting rest timer is running.")
        await expect(confirm).to_have_count(0)
        await say("yes")
        await expect(status).to_contain_text("No rest timer change is waiting for confirmation.")
        assert await read() == after
        assert await cancellations() == before_native + 1

        # Ordinary Coach chat uses the same local action when Guided speech is unavailable.
        await guide("rest")
        await page.goto(BASE+"/#coach")
        initial = await read()
        before_native = await cancellations()
        async def ask(words):
            await page.locator("#coachIn").fill(words)
            await page.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()
        chat=page.locator("#chat")
        await ask("How much rest is left?")
        await expect(chat.locator(".msg.a").last).to_contain_text(re.compile(r"Rest timer: [1-9]\d* seconds? remaining\."))
        assert await read()==initial
        await ask("Cancel the rest timer")
        card=chat.locator(".cc-card").filter(has_text="Skip the current rest timer").last
        await expect(card.get_by_role("button",name="Make this change",exact=True)).to_be_visible()
        assert await read()==initial
        await card.get_by_role("button",name="Cancel",exact=True).click()
        await expect(card.get_by_role("status")).to_contain_text("Cancelled")
        assert await read()==initial
        assert await cancellations()==before_native

        await page.evaluate("async()=>{const w=await RWDB.get('kv','active');w.restEnd=0;w.restFor='';delete w.restSource;await RWDB.put('kv','active',w)}")
        await page.reload()
        frozen=await read()
        await ask("Set today’s cool-down target to 7 minutes")
        older=chat.locator(".cc-card").filter(has_text="Cool-down target").last
        await expect(older.get_by_role("button",name="Make this change",exact=True)).to_be_visible()
        await ask("Skip the rest timer")
        await expect(chat.locator(".msg.a").last).to_contain_text("No lifting rest timer is running.")
        await ask("yes, go ahead")
        await expect(chat.locator(".msg.a").last).to_contain_text("No rest timer change is waiting for confirmation.")
        assert await read()==frozen
        await ask("Rest timer status")
        await expect(chat.locator(".msg.a").last).to_contain_text("No rest timer is running.")
        await ask("okay, go ahead")
        await expect(chat.locator(".msg.a").last).to_contain_text("No rest timer change is waiting for confirmation.")
        assert await read()==frozen
        await older.get_by_role("button",name="Cancel",exact=True).click()

        await guide("stale")
        before_native = await cancellations()
        initial = await read()
        await say("Skip the rest timer")
        await expect(confirm).to_be_visible()
        # Write straight to IndexedDB without updating the page's in-memory rest.
        # This simulates a competing transaction whose notification hasn't arrived.
        newer = {**initial, "restEnd":initial["restEnd"]+60000}
        await page.evaluate("w=>RWDB.put('kv','active',w)", newer)
        await confirm.click()
        await expect(page.get_by_text(re.compile(r"rest timer changed", re.I)).first).to_be_visible()
        assert await read() == newer
        assert await cancellations() == before_native

        await guide("rest")
        before_native=await cancellations()
        snapshot=await read()
        await say("Skip the rest timer")
        await expect(confirm).to_be_visible()
        # Model the clock crossing the deadline *inside* the queued IDB write;
        # no early-skip alarm cancellation may be sent if that happens.
        await page.evaluate("""()=>{
          const write=RWDB.compareAndPutActive, clock=Date.now;
          RWDB.compareAndPutActive=(expected,next,options)=>{
            if(!options?.restDeadline)return write(expected,next,options);
            Date.now=()=>options.restDeadline;
            return write(expected,next,options).finally(()=>{Date.now=clock});
          };
        }""")
        await confirm.click()
        await expect(page.get_by_text(re.compile(r"rest timer changed",re.I)).first).to_be_visible()
        assert await read()==snapshot and await cancellations()==before_native

        for mode in ("warmup", "cardio"):
            await guide(mode)
            if mode == "cardio":
                await page.locator('[data-act=startIntervals]').first.click()
                await page.wait_for_function("async()=>!!(await RWDB.get('kv','active'))?.interval")
            before = await read()
            assert before.get("phaseTimer" if mode=="warmup" else "interval")
            before_native = await cancellations()
            await say("How much rest is left?")
            await expect(status).to_contain_text("No lifting rest timer is running.")
            await say("Skip the rest timer")
            await expect(status).to_contain_text("No lifting rest timer is running.")
            await expect(confirm).to_have_count(0)
            assert await read() == before
            assert await cancellations() == before_native

        # Explicitly named cardio clocks are separate from lifting rest.
        # A deliberate Guided confirmation and a typed Coach confirmation
        # independently reach the same exact local persistence path.
        await say("Pause the cardio intervals")
        await expect(status).to_contain_text("Pause the current cardio interval?")
        await expect(confirm).to_have_count(1)
        assert await read()==before
        await say("confirm")
        await expect(status).to_contain_text("Cardio interval paused. No round was added.")
        paused_cardio=await read()
        assert paused_cardio["interval"]["pausedMs"]>0
        assert paused_cardio=={**before,"interval":{**before["interval"],
            "end":0,"pausedMs":paused_cardio["interval"]["pausedMs"]}}
        assert await cancellations()==before_native
        await say("Resume interval timer")
        await expect(status).to_contain_text("Resume the paused cardio interval?")
        await say("cancel")
        assert await read()==paused_cardio
        await page.goto(BASE+"/#train")
        await page.reload()
        await page.goto(BASE+"/#coach")
        after_reload_native=await cancellations()
        await ask("Resume interval timer")
        interval_card=chat.locator(".cc-card").filter(has_text="Resume the paused cardio interval").last
        await expect(interval_card).to_be_visible()
        assert await read()==paused_cardio
        await interval_card.get_by_role("button",name="Make this change",exact=True).click()
        await expect(chat.locator(".msg.a").last).to_contain_text("Cardio interval resumed.")
        resumed_cardio=await read()
        assert resumed_cardio=={**before,"interval":{**before["interval"],"end":resumed_cardio["interval"]["end"]}}
        assert resumed_cardio["interval"]["end"]>0 and await cancellations()==after_reload_native

        # Freeze the exact running deadline once; neither a reload nor the
        # former deadline passing may advance the paused clock or schedule audio.
        starts=lambda:page.evaluate("()=>fixtureNative.filter(x=>x.type==='restStart')")
        clock=lambda:page.evaluate("()=>Date.now()")
        await guide("rest")
        initial=await read()
        before_cancel=await cancellations()
        before_start=await starts()
        await say("Pause my rest timer")
        await expect(status).to_contain_text("Pause the current rest timer?")
        await expect(confirm).to_have_count(1)
        assert await read()==initial
        assert await cancellations()==before_cancel and await starts()==before_start
        before_pause=await clock()
        await say("confirm")
        await expect(status).to_contain_text("Rest timer paused.")
        after_pause=await clock()
        frozen=await read()
        remaining=frozen["restPausedMs"]
        assert initial["restEnd"]-after_pause <= remaining <= initial["restEnd"]-before_pause
        assert frozen=={**initial,"restEnd":0,"restPausedMs":remaining}
        assert await cancellations()==before_cancel+1 and await starts()==before_start
        await say("I did seven reps at 135 pounds")
        await expect(status).to_contain_text("Resume or skip the paused rest timer before logging another set.")
        assert await read()==frozen and await starts()==before_start
        await page.add_init_script("""(()=>{const future=Number(sessionStorage.getItem('fixtureFuture'));
          if(future){const original=Date.now;Date.now=()=>original()+future;}})()""")
        await page.evaluate("()=>sessionStorage.setItem('fixtureFuture','180000')")
        await page.reload()
        await expect(page.locator("#timer")).to_contain_text("Rest paused")
        await expect(page.locator("#restCompletion")).to_be_hidden()
        assert await clock()>initial["restEnd"]
        assert await read()==frozen and not await starts()
        await page.goto(BASE+"/#coach")
        await ask("Rest timer status")
        await expect(chat.locator(".msg.a").last).to_contain_text("Rest timer paused:")
        await ask("Resume rest")
        card=chat.locator(".cc-card").filter(has_text="Resume the paused rest timer").last
        apply=card.get_by_role("button",name="Make this change",exact=True)
        await expect(apply).to_be_visible()
        assert await read()==frozen and not await starts()
        before_resume=await clock()
        await apply.click()
        await expect(chat.locator(".msg.a").last).to_contain_text("Rest timer resumed.")
        after_resume=await clock()
        resumed=await read()
        assert before_resume+remaining <= resumed["restEnd"] <= after_resume+remaining
        assert resumed=={**initial,"restEnd":resumed["restEnd"]}
        native_resume=await starts()
        assert len(native_resume)==1 and native_resume[0]["title"]==initial["restFor"]
        assert abs(native_resume[0]["seconds"]*1000-remaining)<2000
        await page.goto(BASE+"/#train")
        await page.set_viewport_size({"width":320,"height":744})
        await page.evaluate("()=>document.documentElement.style.setProperty('--ts','1.5')")
        pause=page.locator('#timer button[data-act="rest"][data-d="pause"]')
        resume=page.locator('#timer button[data-act="rest"][data-d="resume"]')
        assert await page.locator("#timer").evaluate("""timer=>{
          const box=timer.getBoundingClientRect();
          return timer.scrollWidth<=timer.clientWidth+1&&[...timer.querySelectorAll('button')].every(button=>{
            const region=button.getBoundingClientRect();
            return region.left>=box.left&&region.right<=box.right&&region.width>=44;
          });
        }""")
        await pause.click()
        await expect(resume).to_be_visible()
        train_frozen=await read()
        assert train_frozen["restEnd"]==0 and train_frozen["restPausedMs"]>0
        await resume.click()
        await expect(pause).to_be_visible()
        assert (await read())["exercises"]==initial["exercises"]
        await page.evaluate("()=>sessionStorage.removeItem('fixtureFuture')")
        await page.set_viewport_size({"width":390,"height":844})
        await page.reload()

        await guide("rest")
        current=await read()
        await say("Pause my rest timer")
        await expect(confirm).to_have_count(1)
        newer={**current,"restEnd":current["restEnd"]+45000}
        await page.evaluate("w=>RWDB.put('kv','active',w)",newer)
        c0,s0=await cancellations(),await starts()
        await confirm.click()
        await expect(page.get_by_text(re.compile(r"rest timer changed", re.I)).first).to_be_visible()
        assert await read()==newer and await cancellations()==c0 and await starts()==s0

        # Install a mock phone voice so a fallback cannot go unnoticed.
        # Offline detailed rest text must not leave the device or use the
        # phone voice unless routine readbacks were explicitly enabled.
        for opted_in in (False,True):
            await guide("rest",spoken=True,routine_phone=opted_in)
            await page.evaluate("()=>{fixturePhoneReadbacks.length=0;fixtureInstalled=true;}")
            initial=await read()
            await say("How much rest is left?")
            await expect(status).to_contain_text("Rest timer:")
            assert await read()==initial
            await say("Skip the rest timer")
            await expect(confirm).to_be_visible()
            assert await read()==initial
            await say("confirm")
            await expect(status).to_contain_text("Rest timer skipped. Your workout log is unchanged.")
            assert await read()=={**{k:v for k,v in initial.items() if k!="restSource"}, "restEnd":0,"restFor":""}
            phone=await page.evaluate("()=>fixturePhoneReadbacks")
            if opted_in:
                assert len(phone)==3 and all(line["voice"]=="Fixture local" for line in phone),phone
                assert "Rest timer:" in phone[0]["text"]
                assert "Skip the current rest timer?" in phone[1]["text"]
                assert phone[2]["text"]=="Rest timer skipped. Your workout log is unchanged."
            else:
                assert phone==[],phone

        assert not blocked and not errors, (blocked, errors)
        print("PASS: offline spoken rest readback, reviewed early skip, stale deadline and timer isolation")
        await browser.close()

asyncio.run(main())
