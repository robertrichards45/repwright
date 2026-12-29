"""Opt-in foreground reminders, overnight windows and persisted snooze, without scheduling push."""
import asyncio, os, re
from datetime import datetime, timezone, timedelta
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")



async def completed_history_accept(pw):
    browser=await pw.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
    for name,now,hour_window,record_date,record_time in [
        ("early same-day",datetime(2026,12,7,7,40,tzinfo=timezone.utc),("07:00","09:00"),"2026-12-07",""),
        ("overnight exact time",datetime(2026,12,8,0,45,tzinfo=timezone.utc),("22:00","02:00"),"2026-12-08","00:20"),
        ("overnight opening date",datetime(2026,12,8,0,45,tzinfo=timezone.utc),("22:00","02:00"),"2026-12-07",""),
    ]:
        ctx=await browser.new_context(timezone_id="UTC")
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await ctx.new_page()
        await page.clock.set_fixed_time(now)
        await page.goto(BASE+"/#settings/all")
        config=page.get_by_role("region",name="Workout reminder settings")
        await config.locator("#workoutReminderEnabled").check()
        await config.locator("#workoutReminderMode").select_option("custom")
        for switch in await config.locator("[data-workout-reminder-day]").all():
            await switch.set_checked(await switch.get_attribute("data-workout-reminder-day")=="1")
        await config.locator("#workoutReminderStart").fill(hour_window[0])
        await config.locator("#workoutReminderEnd").fill(hour_window[1])
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("settings saved")
        reminder=page.get_by_role("region",name="Workout reminder",exact=True)
        await page.goto(BASE+"/#today")
        await expect(reminder).to_be_visible()
        await page.goto(BASE+"/#history")
        await page.get_by_role("button",name="Add past workout",exact=True).click()
        form=page.locator("#pastForm")
        await form.get_by_label("Workout name").fill("Completion without set details")
        await form.get_by_label("Actual workout date").fill(record_date)
        if record_time: await form.get_by_label("Start time").fill(record_time)
        await form.get_by_role("button",name="Save selected workouts").click()
        await expect(form).to_have_count(0)
        await expect(page.get_by_text("Completion without set details",exact=True)).to_be_visible()
        await page.goto(BASE+"/#today")
        await expect(page.locator("#workoutReminderHost")).to_be_attached()
        await expect(reminder).to_have_count(0,timeout=1800)
        await page.clock.set_fixed_time(now+timedelta(days=7))
        await page.reload()
        await expect(reminder).to_be_visible()
        await ctx.close()
        print("PASS actual saved workout suppresses only its reminder:",name)
    await browser.close()


async def peer_disable_clears_native_schedule(pw):
    browser=await pw.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
    ctx=await browser.new_context(timezone_id="UTC",service_workers="block")
    await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") and "/api/" not in r.request.url else r.abort())
    now=datetime(2026,12,7,12,0,tzinfo=timezone.utc)
    page=await ctx.new_page()
    await page.add_init_script("""window.RW_NATIVE={platform:'ios',workoutReminders:true};window.reminderSchedules=[];
        window.ReactNativeWebView={postMessage:raw=>{const item=JSON.parse(raw);if(item.type==='workoutReminders')reminderSchedules.push(item.items)}};""")
    await page.clock.set_fixed_time(now)
    await page.goto(BASE+"/#today")
    await page.wait_for_function("()=>window.__brLaunch?.isReady()")
    await page.evaluate("""()=>RWDB.put('kv','workoutReminders',{settings:{enabled:true,mode:'custom',days:[0,1,2,3,4,5,6],
        start:'18:00',end:'22:00',quietFrom:'',quietUntil:'',snoozeMinutes:30,maxSnoozes:2,tone:'direct'},action:null})""")
    await page.reload()
    await page.wait_for_function("()=>reminderSchedules.at(-1)?.length>0")
    initial=await page.evaluate("()=>reminderSchedules.length")
    peer=await ctx.new_page()
    await peer.clock.set_fixed_time(now)
    await peer.goto(BASE+"/#settings/all")
    await peer.locator("#workoutReminderEnabled").uncheck()
    await peer.get_by_role("button",name="Save workout reminders").click()
    await expect(peer.locator(".toast")).to_contain_text("settings saved")
    await page.bring_to_front()
    await page.evaluate("()=>window.dispatchEvent(new Event('focus'))")
    await page.wait_for_function("n=>reminderSchedules.length>n&&reminderSchedules.at(-1).length===0",arg=initial,timeout=4000)
    await page.evaluate("()=>window.dispatchEvent(new Event('focus'))")
    # An ordinary focus refresh must not cancel the same schedule twice.
    assert await page.evaluate("n=>reminderSchedules.slice(n).filter(items=>!items.length).length",initial)==1
    # The device recovery path deliberately resends the current schedule so
    # a restarted shell can recover it. It must never resurrect the old one.
    cleared=await page.evaluate("()=>reminderSchedules.length")
    await page.evaluate("()=>window.dispatchEvent(new Event('rw-health-resume'))")
    await page.wait_for_function("n=>reminderSchedules.length>n",arg=cleared)
    assert await page.evaluate("n=>reminderSchedules.slice(n).map(items=>items.length)",cleared)==[0]
    await browser.close()
    print("PASS peer reminder disable clears iPhone schedule once, without a reload")


async def main():
    async with async_playwright() as pw:
        await peer_disable_clears_native_schedule(pw)
        await completed_history_accept(pw)
        b=await pw.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,timezone_id="UTC")
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        await ctx.add_init_script("""(() => {
            window.__reminderReadyAt = null;
            window.addEventListener('br-app-ready', () => {
                window.__reminderReadyAt = Date.now();
            }, {once: true});
            // Hold only the next launch's real IndexedDB open completion.
            if(sessionStorage.getItem('holdReminderTestBoot')!=='yes')return;
            sessionStorage.removeItem('holdReminderTestBoot');
            const open=IDBFactory.prototype.open;
            const success=Object.getOwnPropertyDescriptor(IDBRequest.prototype,'onsuccess');
            IDBFactory.prototype.open=function(...args){
                const request=open.apply(this,args);
                if(args[0]==='repwright')Object.defineProperty(request,'onsuccess',{set(fn){
                    success.set.call(this,event=>{
                        window.__releaseReminderTestBoot=()=>fn.call(request,event);
                    });
                }});
                return request;
            };
        })()""")
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e: errors.append(str(e)))
        await page.clock.set_fixed_time(datetime(2026,12,7,23,50,tzinfo=timezone.utc))
        await page.goto(BASE+"/#today")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.reload()
        await ctx.set_offline(True)
        await page.reload()
        card=page.get_by_role("region",name="Workout reminder",exact=True)
        await expect(card).to_have_count(0)
        await page.goto(BASE+"/#settings/all")
        config=page.get_by_role("region",name="Workout reminder settings")
        await config.locator("#workoutReminderEnabled").check()
        await config.locator("#workoutReminderMode").select_option("custom")
        await config.locator('[data-workout-reminder-day="1"]').check()
        await config.locator("#workoutReminderStart").fill("22:00")
        await config.locator("#workoutReminderEnd").fill("02:00")
        await config.locator("#workoutReminderSnooze").select_option("15")
        await config.locator("#workoutReminderMax").select_option("1")
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("settings saved")
        await page.goto(BASE+"/#today")
        await expect(card).to_be_visible()
        await expect(card).to_contain_text("Ready to move? This is your workout window.")
        # A second window must hide the card after the first snoozes it,
        # without a reload, a click on stale controls, or unrelated data writes.
        peer=await ctx.new_page()
        await peer.clock.set_fixed_time(datetime(2026,12,7,23,50,tzinfo=timezone.utc))
        await peer.goto(BASE+"/#today")
        peer_card=peer.get_by_role("region",name="Workout reminder",exact=True)
        await expect(peer_card).to_be_visible()
        await page.bring_to_front()
        await card.get_by_role("button",name="Snooze 15 min").click()
        await expect(card).to_have_count(0)
        await peer.bring_to_front()
        await expect(peer_card).to_have_count(0,timeout=4000)

        await peer.close()

        # Changing wording alone must not reset today's snooze or the release window.
        await page.goto(BASE+"/#settings/all")
        tone=config.get_by_label("Reminder tone")
        await expect(tone).to_have_value("coach")
        await tone.select_option("gentle")
        await expect(config.locator("#workoutReminderTonePreview")).to_contain_text("Your workout window is open if you feel ready.")
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("settings saved")
        await page.goto(BASE+"/#today")
        await expect(card).to_have_count(0)
        await page.clock.set_fixed_time(datetime(2026,12,8,0,6,tzinfo=timezone.utc))
        await page.reload()
        await expect(card).to_be_visible()
        await expect(card).to_contain_text("Your workout window is open if you feel ready.")
        await expect(card.get_by_role("button",name="Snooze 15 min")).to_have_count(0)
        await card.get_by_role("button",name="Skip this window").click()
        await expect(card).to_have_count(0)
        await page.reload()
        await expect(card).to_have_count(0)
        # A rotation changes this local card only, not the plan or any workout log.
        before=await page.evaluate("async()=>[await RWDB.all('programs'),await RWDB.get('kv','state')]")
        await page.goto(BASE+"/#settings/all")
        await config.locator("#workoutReminderMode").select_option("rotation")
        anchor=config.get_by_label("First day of the rotation")
        await expect(anchor).to_be_visible()
        await anchor.fill("2026-12-08")
        pattern=config.get_by_label("Rotation pattern")
        await pattern.fill("train, broken")
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("using both train and rest")
        assert await page.evaluate("async()=>(await RWDB.get('kv','workoutReminders')).settings.mode")=="custom"
        await pattern.fill("Train, Rest, Train, Rest, Rest")
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("settings saved")
        await page.reload()
        await expect(pattern).to_have_value("train, rest, train, rest, rest")
        await page.goto(BASE+"/#today")
        await expect(card).to_have_count(0) # 00:06 belongs to the earlier (pre-anchor) opening date.
        await page.clock.set_fixed_time(datetime(2026,12,8,22,15,tzinfo=timezone.utc))
        await page.reload()
        await expect(card).to_be_visible()
        await page.clock.set_fixed_time(datetime(2026,12,9,1,15,tzinfo=timezone.utc))
        await page.reload()
        await expect(card).to_be_visible()
        await page.clock.set_fixed_time(datetime(2026,12,9,22,15,tzinfo=timezone.utc))
        await page.reload()
        await page.wait_for_function("()=>Number.isFinite(window.__reminderReadyAt)")
        await expect(page.locator("#workoutReminderHost")).to_be_attached()
        await expect(card).to_have_count(0)
        # A quick Settings navigation during a slow local-storage open must
        # not expose writable controls initialized with default values.
        await page.evaluate("()=>sessionStorage.setItem('holdReminderTestBoot','yes')")
        await page.reload()
        await page.wait_for_function("()=>typeof window.__releaseReminderTestBoot==='function'")
        await page.evaluate("""()=>new Promise(resolve=>{
            window.addEventListener('hashchange',()=>resolve(),{once:true});
            location.hash='#settings/all';
        })""")
        assert await page.evaluate("()=>window.__reminderReadyAt===null")
        await expect(config).to_have_count(0)
        await page.evaluate("()=>window.__releaseReminderTestBoot()")
        await page.wait_for_function("()=>Number.isFinite(window.__reminderReadyAt)")
        await expect(config.locator("#workoutReminderMode")).to_have_value("rotation")
        await expect(pattern).to_have_value("train, rest, train, rest, rest")
        pause=config.get_by_label("Pause workout reminders through")
        await pause.fill("2026-12-10")
        # Simulate a connection status change after the real edit, before
        # Save. netDot is independent proof that the event handler ran.
        await pause.evaluate("""field=>{
            window.reminderPauseBeforeRedraw=field;
            document.querySelector('#netDot').hidden=true;
            window.dispatchEvent(new Event('offline'));
        }""")
        await expect(page.locator("#netDot")).not_to_have_attribute("hidden","")
        await expect(pause).to_have_value("2026-12-10")
        await expect(pause).to_be_focused()
        assert await pause.evaluate("field=>field===window.reminderPauseBeforeRedraw")
        # Check the unsaved edit also survives after focus moves elsewhere.
        await pause.blur()
        await pause.evaluate("""()=>{
            document.querySelector('#netDot').hidden=true;
            window.dispatchEvent(new Event('offline'));
        }""")
        await expect(page.locator("#netDot")).not_to_have_attribute("hidden","")
        await expect(pause).to_have_value("2026-12-10")
        assert not (await page.evaluate("()=>RWDB.get('kv','workoutReminders')"))["settings"].get("pauseThrough")
        # Deliberately delay this one IndexedDB save. Playwright's
        # wait_for_function treats a Promise as truthy before it resolves,
        # so an async predicate there cannot fence navigation on commit.
        await page.evaluate("""()=>{
            const save=RWDB.compareAndPutWorkoutReminders;
            RWDB.compareAndPutWorkoutReminders=async (...args)=>{
                await new Promise(resolve=>setTimeout(resolve,300));
                return save(...args);
            };
        }""")
        await config.get_by_role("button",name="Save workout reminders").click()
        for _ in range(80):
            if await page.evaluate("async()=>(await RWDB.get('kv','workoutReminders'))?.settings?.pauseThrough==='2026-12-10'"):
                break
            await asyncio.sleep(.05)
        else:
            raise AssertionError("The vacation pause never committed")
        await page.goto(BASE+"/#today")
        for day,hour,visible in [(10,22,False),(11,1,False),(13,22,True)]:
            frozen=datetime(2026,12,day,hour,15,tzinfo=timezone.utc)
            await page.clock.set_fixed_time(frozen)
            await page.reload()
            # A zero count before Today renders proves nothing. Check the same
            # document's actual boot time, durable input, and first stable card.
            await page.wait_for_function("()=>Number.isFinite(window.__reminderReadyAt)")
            snapshot=await page.evaluate("""async()=>{
                const host=document.querySelector('#workoutReminderHost');
                const saved=await RWDB.get('kv','workoutReminders');
                return {
                    boot:window.__reminderReadyAt, now:Date.now(), hasHost:!!host,
                    settings:saved?.settings, due:RWWorkoutReminders.decide(saved,new Date()),
                    rendered:[...(host?.querySelectorAll('[data-act="skipWorkoutReminder"]')||[])]
                        .map(b=>b.dataset.reminderDate)
                };
            }""")
            stamp=int(frozen.timestamp()*1000)
            assert snapshot['boot']==snapshot['now']==stamp and snapshot['hasHost'], snapshot
            settings=snapshot['settings']
            assert (settings['enabled'],settings['mode'],settings['pauseThrough'],settings['start'],settings['end'])==(
                True,'rotation','2026-12-10','22:00','02:00'),snapshot
            assert (settings['rotation']['anchor'],settings['rotation']['pattern'])==(
                '2026-12-08','train, rest, train, rest, rest'),snapshot
            expected_date='2026-12-13' if visible else None
            assert (snapshot['due'] or {}).get('scheduled')==expected_date,snapshot
            assert snapshot['rendered']==([expected_date] if visible else []),snapshot
            if visible:
                await expect(card).to_be_visible()
            else:
                await expect(card).to_have_count(0)
        # A full 18-week cycle can be entered with compact blocks and reopens without truncation.
        await page.goto(BASE+"/#settings/all")
        await config.get_by_label("Pause workout reminders through").fill("")
        await pattern.fill("train x4, rest x121, train")
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("settings saved")
        await page.reload()
        assert (await pattern.input_value()).split(", ").count("rest")==121
        await expect(config.get_by_text("126 days saved in this cycle.",exact=False)).to_be_visible()
        profiles=config.get_by_text("Saved reminder schedules",exact=True)
        await profiles.click()
        saved_name=config.get_by_label("Name for this schedule")
        saved_pick=config.get_by_role("combobox",name="Saved schedule",exact=True)
        await saved_name.fill("Night rotation")
        await config.get_by_role("button",name="Save draft as preset").click()
        await expect(saved_pick.locator("option").last).to_have_text("Night rotation")
        # Save a different draft without substituting the active overnight rotation.
        await config.locator("#workoutReminderStart").fill("08:00")
        await config.locator("#workoutReminderEnd").fill("11:00")
        await saved_name.fill("Day rotation")
        await config.get_by_role("button",name="Save draft as preset").click()
        await expect(saved_pick.locator("option").last).to_have_text("Day rotation")
        lookup=lambda:page.evaluate("()=>RWDB.get('kv','workoutReminders')")
        saved_state=await lookup()
        saved_presets=lambda:page.evaluate("()=>RWDB.get('kv','workoutReminderPresets')")
        original_presets=await saved_presets()
        assert [p['name'] for p in original_presets['presets']]==['Night rotation','Day rotation']
        assert (saved_state["settings"]["start"],saved_state["settings"]["end"])==("22:00","02:00")
        await page.reload()
        await profiles.click()
        await saved_pick.select_option("Day rotation")
        await config.get_by_role("button",name="Load into draft").click()
        await expect(config.locator("#workoutReminderStart")).to_have_value("08:00")
        assert await lookup()==saved_state and await saved_presets()==original_presets
        # Only the normal Save action activates a loaded draft. The preset lists survive schedule writes.
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("settings saved")
        assert (await lookup())["settings"]["start"]=="08:00" and await saved_presets()==original_presets
        await saved_pick.select_option("Night rotation")
        await config.get_by_role("button",name="Load into draft").click()
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("settings saved")
        assert await lookup()==saved_state and await saved_presets()==original_presets
        await saved_pick.select_option("Day rotation")
        # Updating a preset is explicit and never changes the active schedule.
        await config.get_by_role("button",name="Load into draft").click()
        await config.locator("#workoutReminderStart").fill("09:00")
        update=config.get_by_role("button",name="Update saved schedule",exact=True)
        await expect(update).to_be_visible(timeout=3000)
        await update.click()
        review=page.get_by_role("dialog",name="Update saved schedule?")
        await expect(review).to_contain_text("08:00")
        await expect(review).to_contain_text("09:00")
        await review.get_by_role("button",name="Cancel",exact=True).click()
        assert await lookup()==saved_state and await saved_presets()==original_presets
        await update.click()
        # Change just the sibling in IndexedDB after review. A stale overwrite cannot erase it.
        await page.evaluate("""async()=>{
          const stored=await RWDB.get('kv','workoutReminderPresets');
          stored.presets[0].schedule.start='21:00';
          await RWDB.put('kv','workoutReminderPresets',stored);
        }""")
        await review.get_by_role("button",name="Update preset",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("another tab")
        peer_presets=await saved_presets()
        assert peer_presets["presets"][0]["schedule"]["start"]=="21:00"
        assert peer_presets["presets"][1]==original_presets["presets"][1] and await lookup()==saved_state
        await page.reload()
        await profiles.click()
        await saved_pick.select_option("Day rotation")
        await config.get_by_role("button",name="Load into draft").click()
        await config.locator("#workoutReminderStart").fill("09:00")
        await update.click()
        await review.get_by_role("button",name="Update preset",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Schedule preset updated")
        original_presets=await saved_presets()
        assert original_presets["presets"][0]==peer_presets["presets"][0]
        assert original_presets["presets"][1]["schedule"]["start"]=="09:00"
        assert await lookup()==saved_state
        # Deleting a selected copy requires confirmation and preserves the current schedule.
        await config.get_by_role("button",name="Delete saved schedule").click()
        remove=page.get_by_role("dialog")
        await expect(remove).to_contain_text("Day rotation")
        await remove.get_by_role("button",name="Cancel",exact=True).click()
        assert await lookup()==saved_state and await saved_presets()==original_presets
        await config.get_by_role("button",name="Delete saved schedule").click()
        await remove.get_by_role("button",name="Delete preset",exact=True).click()
        await expect(saved_pick.get_by_text("Day rotation",exact=True)).to_have_count(0)
        assert (await lookup())["settings"]==saved_state["settings"]
        assert [p['name'] for p in (await saved_presets())['presets']]==['Night rotation']
        await page.goto(BASE+"/#today")
        origin=datetime(2026,12,8,22,15,tzinfo=timezone.utc)
        for offset,visible in [(4,False),(124,False),(125,True),(126,True)]:
            await page.clock.set_fixed_time(origin+timedelta(days=offset))
            await page.reload()
            if visible: await expect(card).to_be_visible()
            else: await expect(card).to_have_count(0)
        # A tab left open can still display yesterday's controls when the
        # next workout window opens, before the scheduled redraw runs.
        for offset,action in [(125,"skipWorkoutReminder"),(126,"snoozeWorkoutReminder")]:
            opening=origin+timedelta(days=offset)
            following=opening+timedelta(days=1)
            await page.clock.set_fixed_time(opening)
            await page.reload()
            await expect(card).to_be_visible()
            original=await lookup()
            # Advance Date only for the dispatched event, not the background
            # redraw timers, so the fixture reliably recreates the stale card.
            await page.evaluate("""({time,action})=>{
                const RealDate=Date;
                window.Date=class extends RealDate{
                    constructor(...args){super(...(args.length?args:[time]));}
                    static now(){return time;}
                    static [Symbol.hasInstance](value){return value instanceof RealDate;}
                };
                try {document.querySelector('[data-act="'+action+'"]').click();}
                finally{window.Date=RealDate;}
            }""",{"time":int(following.timestamp()*1000),"action":action})
            await page.clock.set_fixed_time(following)
            await expect(page.locator(".toast")).to_contain_text(
                re.compile(
                    "changed|Skipped this workout reminder window|Workout reminder snoozed"
                )
            )
            assert await lookup()==original, (action,await lookup())
            await expect(page.locator(".toast")).to_contain_text("That workout reminder window has changed.")
            await expect(card).to_be_visible()
        await card.get_by_role("button",name="Skip this window").click()
        await expect(card).to_have_count(0)
        assert (await lookup())["action"]["date"]==(origin+timedelta(days=127)).date().isoformat()
        assert before==await page.evaluate("async()=>[await RWDB.all('programs'),await RWDB.get('kv','state')]")
        assert await page.evaluate("()=>RWDB.all('sessions')")==[]
        assert not errors, errors
        await b.close()
    print("PASS Chromium: optional foreground workout reminder, local overnight window, reload-safe snooze, stale-window protection, repeating rotations, and a temporary pause")


asyncio.run(main())
