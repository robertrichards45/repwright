"""Chromium acceptance for Not today: reviewed move to an open day (tomorrow is already planned, so it is not offered), rest day and undo (RW-P58.01, PR #55 reviewed moves). Synthetic plan, external hosts blocked."""
import asyncio, datetime, os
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
FIXED_NOW = datetime.datetime(2026, 12, 7, 12, tzinfo=datetime.timezone.utc)
TODAY = (FIXED_NOW.date().weekday() + 1) % 7
TOMORROW = (TODAY + 1) % 7

async def coach_night_shift_move(browser, mode):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
        timezone_id="UTC",locale="en-US",service_workers="block")
    blocked=[]; errors=[]
    async def route(r):
        url=r.request.url.split("?",1)[0]
        if not url.startswith(BASE+"/") or r.request.method!="GET":
            blocked.append(url)
            return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await ctx.route("**/*",route)
    voiced=mode.startswith("wake-")
    if voiced:
        await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios',coachWake:true};
          window.movesMic=[];window.ReactNativeWebView={postMessage:raw=>movesMic.push(JSON.parse(raw))};""")
    page=await ctx.new_page()
    page.set_default_timeout(5000)
    page.on("pageerror",lambda err:errors.append(str(err)))
    await page.clock.set_fixed_time("2026-12-09T12:00:00Z" if mode=="daytime" else "2026-12-10T01:30:00Z")
    try:
        await page.goto(BASE+"/#today")
        await expect(page.get_by_role("button",name="Start blank workout",exact=True)).to_be_visible()
        await page.evaluate("""async voiced=>{
          const s=window.__rw.state.S;
          Object.assign(s.settings,{workoutDayStart:'03:00',aiConsent:false,guideAutoStart:false,readinessCheckIn:false});
          if(voiced)Object.assign(s.settings,{coachMicMuted:false,coachWakeEnabled:true,coachName:'Steve'});
          Object.assign(s,{activeProgramId:'night-shift',startDate:'2026-12-07',dayOverrides:{},missedDismissed:{}});
          delete s.pause;
          await RWDB.put('kv','state',s);
          await RWDB.put('programs','night-shift',{id:'night-shift',name:'Night shift plan',weeksTotal:3,blocks:[
            {name:'Synthetic Wednesday only',weeks:[1,2,3],days:[{dow:3,name:'Wednesday strength session',items:[
              {exId:'barbell-bench-press',kind:'main',sets:3,reps:'8',rest:120}]}]}]});
        }""",voiced)
        await page.reload()
        hero=page.locator(".hero")
        await expect(hero.get_by_role("heading")).to_have_text("Wednesday strength session")
        await page.goto(BASE+"/#settings/all")
        await expect(page.get_by_label("Start of workout day",exact=True)).to_have_value("03:00")
        await page.goto(BASE+"/#today")
        await expect(hero.get_by_role("heading")).to_have_text("Wednesday strength session")
        read=lambda:page.evaluate("""async()=>({
          state:await RWDB.get('kv','state'), plan:await RWDB.get('programs','night-shift'),
          active:await RWDB.get('kv','active')??null, history:await RWDB.all('sessions')})""")
        before=await read()
        if voiced:
            if mode=="wake-active":
                await page.evaluate("""()=>RWDB.put('kv','active',{id:'new-other-window',name:'Other workout',
                  start:Date.now()-1000,exercises:[],restEnd:0})""")
                before=await read()
            if mode=="wake-finished":
                await page.evaluate("""()=>RWDB.put('sessions','finished',{id:'finished',name:'Wednesday strength session',
                  programId:'night-shift',wk:1,dow:3,start:Date.now()-9000,end:Date.now()-1000,exercises:[]})""")
                before=await read()
            await page.wait_for_function("()=>movesMic.some(m=>m.type==='coachWakePoll'&&m.name==='Steve')")
            await page.evaluate("""()=>{const w=movesMic.findLast(m=>m.type==='coachWakePoll');
              dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:w.name,epoch:w.epoch}}));}""")
            panel=page.get_by_role("dialog",name="Talk to Steve",exact=True)
            await expect(panel).to_be_visible()
            await page.wait_for_function("()=>movesMic.filter(m=>m.type==='guidedListen'&&m.source==='wake').length===1")
            if mode=="wake-hidden":
                await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
                  document.dispatchEvent(new Event('visibilitychange'));}""")
            phrase="Move today’s workout to tomorrow and start a timer" if mode=="wake-compound" else "Move today’s workout to tomorrow just once"
            await page.evaluate("""text=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{
              id:movesMic.findLast(m=>m.type==='guidedListen').id,text}}))""",phrase)
            dialog=page.get_by_role("dialog",name="Move today’s workout?",exact=True)
            if mode in ("wake-review","wake-save","wake-review-active"):
                await expect(dialog).to_contain_text("Wednesday strength session")
                await expect(dialog.locator("#moveWorkoutDate")).to_have_value("2026-12-10")
                assert await read()==before
                await dialog.locator("#confirmMoveWorkout").evaluate("button=>button.click()")
                assert await read()==before
                if mode=="wake-review-active":
                    await page.evaluate("""()=>RWDB.put('kv','active',{id:'after-voice-review',name:'Another workout',
                      start:Date.now()-1000,exercises:[],restEnd:0})""")
                    before=await read()
                    await dialog.get_by_role("button",name="Move this workout",exact=True).click()
                    await expect(page.locator(".toast")).to_contain_text("schedule changed")
                elif mode=="wake-save":
                    await dialog.get_by_role("button",name="Move this workout",exact=True).click()
                    await expect(page.locator(".toast")).to_contain_text("Wednesday strength session moved to Thu, Dec 10")
                    before={**before,"state":{**before["state"],"dayOverrides":{
                        "2026-12-09":{"type":"rest","reason":"moved","wk":1,"dow":3,"to":"2026-12-10"},
                        "2026-12-10":{"type":"moved","wk":1,"dow":3,"from":"2026-12-09"}},
                        "missedDismissed":{"2026-12-07":[3]}}}
                else:
                    await dialog.get_by_role("button",name="Cancel",exact=True).click()
            elif mode=="wake-rollover":
                await expect(dialog.locator("#moveWorkoutDate")).to_have_value("2026-12-10")
                await page.clock.set_fixed_time("2026-12-10T03:00:01Z")
                await dialog.get_by_role("button",name="Move this workout",exact=True).click()
                await expect(page.locator(".toast")).to_contain_text("schedule changed")
            elif mode=="wake-hidden":
                await page.wait_for_timeout(120)
                await expect(dialog).to_have_count(0)
            else:
                await expect(panel.locator("#liveCoachStatus")).to_contain_text("Nothing was moved")
                await expect(dialog).to_have_count(0)
            assert await read()==before
            assert await page.evaluate("()=>movesMic.filter(m=>m.type==='guidedListen').length")==1
            assert not blocked and not errors,(blocked,errors)
            print("PASS exact foreground Hey Coach one-time move:",mode)
            return
        await page.locator("[data-act=notToday]").click()
        await page.locator("[data-act=moveTomorrow]").click()
        dialog=page.get_by_role("dialog",name="Move today’s workout?",exact=True)
        selector=dialog.locator("#moveWorkoutDate")
        await expect(selector).to_have_value("2026-12-10")
        assert await read()==before
        if mode!="other-done":
            await dialog.get_by_role("button",name="Cancel",exact=True).click()
            await page.goto(BASE+"/#coach")
            phrase="Can you reschedule my workout today to tomorrow?" if mode=="tomorrow" else "Move today’s workout to Thursday just once"
            await page.locator("#coachIn").fill(phrase)
            await page.get_by_role("button",name="Send",exact=True).click()
            await expect(dialog).to_contain_text("Wednesday strength session")
            await expect(selector).to_have_value("2026-12-10")
            assert await read()==before
        if mode in ("undo-active","undo-finished","undo-unrelated"):
            peer_errors=[]
            peer=await ctx.new_page()
            peer.on("pageerror",lambda err:peer_errors.append(str(err)))
            await peer.clock.set_fixed_time("2026-12-10T02:59:59Z")
            await peer.goto(BASE+"/#today")
            await page.clock.set_fixed_time("2026-12-10T02:59:59Z")
            await dialog.get_by_role("button",name="Move this workout",exact=True).click()
            note=page.locator(".toast")
            await expect(note).to_contain_text("moved to Thu, Dec 10")
            undo=note.get_by_role("button",name="Undo",exact=True)
            await page.locator("#coachIn").fill("Unsent question to Coach")
            await page.clock.set_fixed_time("2026-12-10T03:00:01Z")
            await peer.clock.set_fixed_time("2026-12-10T03:00:01Z")
            await peer.reload()
            if mode=="undo-unrelated":
                await peer.goto(BASE+"/#train")
                await peer.locator("[data-act=startEmpty]:visible").first.click()
            else:
                await peer.get_by_role("button",name="Start workout: Wednesday strength session",exact=True).click()
            await expect(peer).to_have_url(BASE+"/#train")
            await peer.wait_for_function("async()=> !!(await RWDB.get('kv','active'))")
            if mode=="undo-finished":
                await peer.locator('[data-in=w][data-ei="0"][data-si="0"]').fill("135")
                await peer.locator('[data-in=r][data-ei="0"][data-si="0"]').fill("8")
                await peer.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
                await peer.wait_for_function("async()=> (await RWDB.get('kv','active'))?.exercises[0].sets[0].done")
                await _finish_tap(peer, peer.locator('[data-act=finishW]:visible').first)
                await expect(peer.get_by_role("dialog",name="Workout complete")).to_be_visible()
            before_undo=await read()
            assert before_undo["state"]["dayOverrides"]["2026-12-10"]["from"]=="2026-12-09"
            if mode=="undo-finished":
                done=before_undo["history"][0][1]
                assert before_undo["active"] is None and (done["programId"],done["wk"],done["dow"])==("night-shift",1,3)
            else:
                active=before_undo["active"]
                assert before_undo["history"]==[] and bool(active.get("programId"))==(mode=="undo-active")
                if mode=="undo-active": assert (active["programId"],active["wk"],active["dow"])==("night-shift",1,3)
            await expect(page.locator("#coachIn")).to_be_focused()
            assert await page.evaluate("()=>window.__rw.state.ACTIVE===null&&window.__rw.state.SESS.length===0")
            await page.evaluate("""()=>{
                window.undoNotices=[];
                const collect=records=>{
                    for(const record of records)for(const node of record.addedNodes)
                        if(node.matches?.('.toast'))window.undoNotices.push(node.textContent);
                };
                new MutationObserver(collect).observe(document.body,{childList:true});
            }""")
            await undo.click()
            if mode=="undo-unrelated":
                # Poll the awaited durable value. A Promise is not a polling predicate.
                for _ in range(80):
                    if await page.evaluate("async()=> !Object.keys((await RWDB.get('kv','state')).dayOverrides||{}).length"):
                        break
                    await asyncio.sleep(.05)
                else:
                    raise AssertionError("Undo did not remove the linked overrides")
            else:
                # Another-window sync can replace the visible toast after the
                # refusal was rendered. Assert it was shown, then check durable state.
                await page.wait_for_function("""()=>undoNotices.some(t=>t.includes('This move wasn’t undone.')||
                    t.includes('is already logged; its schedule won’t be moved again.'))""")
            after=await read()
            assert (after["plan"],after["active"],after["history"])==(before_undo["plan"],before_undo["active"],before_undo["history"])
            if mode=="undo-unrelated":
                assert not after["state"]["dayOverrides"] and not after["state"]["missedDismissed"]
            else:
                assert after["state"]["dayOverrides"]==before_undo["state"]["dayOverrides"]
                assert after["state"]["missedDismissed"]==before_undo["state"]["missedDismissed"]
            assert not blocked and not errors and not peer_errors,(blocked,errors,peer_errors)
            print("PASS exact moved-workout Undo collision policy:",mode)
            return
        if mode in ("other-active","other-done","destination","destination-marked"):
            peer_errors=[]
            peer=await ctx.new_page()
            peer.on("pageerror",lambda err:peer_errors.append(str(err)))
            await peer.clock.set_fixed_time("2026-12-10T01:30:00Z")
            await peer.goto(BASE+"/#today")
            if mode.startswith("destination"):
                # A date-only History import can be recorded with the current
                # calendar date after midnight, before the workout day rolls over.
                await peer.evaluate("""async marked=>{
                  const stamp=+new Date(2026,11,10,12), id='destination-import';
                  await RWDB.put('sessions',id,{id,name:'Unrelated imported workout',start:stamp,
                    dateOnly:true,source:'past-workout',completionOnly:marked,setCount:marked?0:1,prs:[],
                    exercises:marked?[]:[{exId:'barbell-bench-press',kind:'strength',sets:[{done:true,r:'5',w:'100',u:'lb',t:'n'}]}]});
                }""",mode=="destination-marked")
            else:
                await peer.get_by_role("button",name="Start workout: Wednesday strength session",exact=True).click()
                await expect(peer).to_have_url(BASE+"/#train")
                await peer.wait_for_function("""async()=>{
                  const active=await RWDB.get('kv','active');
                  return active?.programId==='night-shift'&&active.wk===1&&active.dow===3;
                }""")
            if mode=="other-done":
                await peer.locator('[data-in=w][data-ei="0"][data-si="0"]').fill("135")
                await peer.locator('[data-in=r][data-ei="0"][data-si="0"]').fill("8")
                await peer.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
                await peer.wait_for_function("async()=> (await RWDB.get('kv','active'))?.exercises[0].sets[0].done")
                await _finish_tap(peer, peer.locator('[data-act=finishW]:visible').first)
                await expect(peer.get_by_role("dialog",name="Workout complete")).to_be_visible()
                await peer.wait_for_function("async()=> (await RWDB.get('kv','state'))?.recent?.includes('barbell-bench-press')")
            # Allow the real peer notification/refresh to run; an open Sheet
            # intentionally defers applying the fresh active and History rows.
            await page.clock.run_for(300)
            await expect(dialog).to_be_visible()
            assert await page.evaluate("()=>window.__rw.state.ACTIVE===null&&window.__rw.state.SESS.length===0")
            collision=await read()
            if mode=="other-active":
                assert collision["active"]["dow"]==3 and collision["history"]==[]
            else:
                assert collision["active"] is None and len(collision["history"])==1
                session=collision["history"][0][1]
                if mode=="other-done":
                    assert (session["programId"],session["wk"],session["dow"])==("night-shift",1,3)
                    assert session["exercises"][0]["sets"][0]["r"]=="8"
                else:
                    assert session["id"]=="destination-import" and "programId" not in session
                    assert session["completionOnly"]==(mode=="destination-marked")
            await page.evaluate("""()=>{
              const compare=RWDB.compareAndPutSchedule;
              RWDB.compareAndPutSchedule=async (...args)=>{
                const saved=await compare(...args);
                window.moveCollisionResult=saved;
                return saved;
              };
            }""")
            await dialog.get_by_role("button",name="Move this workout",exact=True).click()
            await page.wait_for_function("()=>typeof window.moveCollisionResult==='boolean'")
            after=await read()
            result=await page.evaluate("()=>window.moveCollisionResult")
            if mode=="destination-marked":
                assert result is True and after["state"]["dayOverrides"]["2026-12-10"]["from"]=="2026-12-09"
                assert after["history"]==collision["history"] and after["plan"]==collision["plan"] and after["active"] is None
            else:
                assert result is False and after==collision,(mode,result,after["state"]["dayOverrides"])
                await expect(page.locator(".toast")).to_contain_text("schedule changed")
            assert not blocked and not errors and not peer_errors,(blocked,errors,peer_errors)
            print("PASS durable peer history and active collision policy:",mode)
            return
        if mode=="rollover":
            await page.clock.set_fixed_time("2026-12-10T03:00:01Z")
        if mode=="queued-rollover":
            await page.evaluate("""()=>{
              const compare=RWDB.compareAndPutSchedule;
              RWDB.compareAndPutSchedule=(...args)=>new Promise(resolve=>{
                window.releaseMove=()=>resolve(compare(...args));
              });
            }""")
        await dialog.get_by_role("button",name="Move this workout",exact=True).click()
        if mode=="queued-rollover":
            await page.wait_for_function("()=>typeof window.releaseMove==='function'")
            await page.clock.set_fixed_time("2026-12-10T03:00:01Z")
            await page.evaluate("()=>window.releaseMove()")
        if mode in ("rollover","queued-rollover"):
            await expect(page.locator(".toast")).to_contain_text("schedule changed")
            assert await read()==before
        else:
            await expect(page.locator(".toast")).to_contain_text("Wednesday strength session moved to Thu, Dec 10")
            after=await read()
            assert after=={**before,"state":{**before["state"],"dayOverrides":{
                "2026-12-09":{"type":"rest","reason":"moved","wk":1,"dow":3,"to":"2026-12-10"},
                "2026-12-10":{"type":"moved","wk":1,"dow":3,"from":"2026-12-09"}},
                "missedDismissed":{"2026-12-07":[3]}}},after
            await page.clock.set_fixed_time("2026-12-10T03:00:01Z")
            await page.goto(BASE+"/#today")
            await page.reload()
            await expect(hero.get_by_role("heading")).to_have_text("Wednesday strength session")
            assert await read()==after
        assert not blocked and not errors,(blocked,errors)
    finally:
        await ctx.close()
    print("PASS exact Coach move on configured workout day:",mode)


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, timezone_id="UTC", locale="en-US")
        await context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await context.new_page(); page.set_default_timeout(8000)
        await page.clock.set_fixed_time(FIXED_NOW)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.evaluate("""async ([today, tomorrow]) => {
          const id = 'sched-plan', item = ex => ({exId:ex, kind:'main', sets:3, reps:'5', rest:120});
          await window.RWDB.put('programs', id, {id, name:'Schedule plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[
            {dow:today, name:'Day A', items:[item('barbell-back-squat')]}, {dow:tomorrow, name:'Day B', items:[item('barbell-bench-press')]}]}]});
          const s = await window.RWDB.get('kv','state'); const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
          await window.RWDB.put('kv','state', {...s, imported:true, activeProgramId:id, startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10)});
        }""", [TODAY, TOMORROW])
        await page.reload()
        hero = page.locator(".hero")
        await expect(hero.get_by_role("heading")).to_have_text("Day A")
        await page.locator("[data-act=notToday]").click()
        await page.locator("[data-act=moveTomorrow]").click()
        sheet = page.locator("#sheet")
        await expect(sheet).to_contain_text("Move today’s workout?")
        tomorrow_iso = (FIXED_NOW.date() + datetime.timedelta(days=1)).isoformat()
        options = await sheet.locator("select option").evaluate_all("o => o.map(x => x.value)")
        assert options and tomorrow_iso not in options, f"an already planned day was offered: {options}"
        await sheet.get_by_role("button", name="Move this workout", exact=True).click()
        moved_to = datetime.date.fromisoformat(options[0])
        await expect(page.locator(".toast")).to_contain_text(f"Day A moved to {moved_to.strftime('%a, %b')} {moved_to.day}")
        await expect(hero.get_by_role("heading")).to_have_text("Day B")
        await expect(hero).to_contain_text("TOMORROW")
        await expect(hero).to_contain_text("Today’s session was moved.")
        assert await page.evaluate("async () => (await window.RWDB.all('sessions')).length") == 0
        await hero.locator("[data-act=undoToday]").click()
        await expect(hero.get_by_role("heading")).to_have_text("Day A")
        await expect(hero).not_to_contain_text("was moved")
        await page.locator("[data-act=notToday]").click()
        await page.locator("[data-act=restToday]").click()
        await expect(hero.get_by_role("heading")).to_have_text("Day B")
        await expect(hero).to_contain_text("Rest day by choice.")
        prog = await page.evaluate("async () => (await window.RWDB.get('programs','sched-plan')).blocks[0].days.map(d => d.dow)")
        assert prog == [TODAY, TOMORROW], prog
        await page.reload()
        await expect(hero.get_by_role("heading")).to_have_text("Day B")
        assert not errors, errors
        for mode in ("named","tomorrow","rollover","queued-rollover","daytime","other-active","other-done","destination","destination-marked",
                     "undo-active","undo-finished","undo-unrelated",
                     "wake-review","wake-save","wake-review-active","wake-rollover","wake-active","wake-finished","wake-compound","wake-hidden"):
            await coach_night_shift_move(browser,mode)
        await browser.close()
    print("PASS Chromium 390px: Not today -> reviewed move to the first open day (planned tomorrow not offered), undo, rest day; plan and history unchanged; persists on reload")
asyncio.run(main())
