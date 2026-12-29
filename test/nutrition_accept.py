"""Chromium acceptance for the nutrition audit (RW-P57.01, RW-P57.05). Synthetic data, external hosts blocked."""
import asyncio, csv, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def manual(page, **v):
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.locator("[data-act=manualFood]").first.click()
    for k, val in v.items():
        await page.locator(f"#mf_{k}").fill(val)
    await page.locator("[data-act=saveManual]").click()
    await page.wait_for_timeout(250)

async def direct_train_typed_portion(browser):
    """Only the deliberate typed Train panel may open a private portion review."""
    context=await browser.new_context(viewport={"width":390,"height":844},timezone_id="UTC",service_workers="block")
    posts=[]
    async def offline(route):
        url=route.request.url.split("?")[0]
        if not url.startswith(BASE+"/"):
            return await route.abort()
        if route.request.method=="POST":
            posts.append(url)
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await context.route("**/*",offline)
    writer=await context.new_page()
    await writer.route("**/passive-portion-writer",lambda r:r.fulfill(content_type="text/html",body='<script src="/db.js"></script>'))
    await writer.goto(BASE+"/passive-portion-writer")
    await context.add_init_script("""window.portionPanelBridge=[]; window.portionPanelSpeech=[]; window.portionPanelMedia=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>portionPanelBridge.push(JSON.parse(raw))};
      if(window.speechSynthesis) speechSynthesis.speak=utterance=>portionPanelSpeech.push(utterance.text);
      const play=HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play=function(){portionPanelMedia.push(this.src);return play.call(this);};
    """)
    page=await context.new_page()
    page.set_default_timeout(6000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    today="2026-12-09"
    question="I ate 1 saved portion of Turkey wrap for lunch today"
    await page.clock.install(time=today+"T12:00:00Z")
    await page.goto(BASE+"/#coach")
    await expect(page.locator("#coachIn")).to_be_visible()
    await page.evaluate("""async day=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
      Object.assign(s.settings,{nutritionOn:true,aiConsent:false,liveVoiceConsent:false,coachMicMuted:false,guideAutoStart:false});
      const now=Date.now(), at=now-1000;
      await RWDB.put('kv','state',s);
      await RWDB.put('meals','2026-12-08',[{id:'exact-portion',name:'Turkey wrap',cal:360,protein:24,fat:0,src:'manual'}]);
      await RWDB.put('meals',day,[{id:'neighbor-meal',name:'Fruit',cal:80,src:'manual'}]);
      await RWDB.put('kv','active',{id:'direct-food-workout',name:'Direct local panel workout',
        start:now-120000,restEnd:at+600000,restFor:'Bench press',restSource:{exercise:'bench',set:'first',at},swaps:[],exercises:[
          {uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:2,reps:'8',rest:120},
          sets:[{id:'first',t:'n',w:'125',r:'8',u:'lb',done:true,at},{id:'second',t:'n',w:'',r:'',u:'lb',done:false}]}]});
    }""",today)
    await page.goto(BASE+"/#train")
    await page.reload()
    await page.wait_for_function("()=>window.__rw?.state.ACTIVE?.id==='direct-food-workout' && window.__rw.restEnd()>Date.now()")
    launch=page.get_by_role("button",name="Talk to Coach",exact=True)
    direct=page.locator("#liveCoachCommand")
    food=page.get_by_role("region",name="Review saved food portion",exact=True)
    log=food.get_by_role("button",name="Log this portion",exact=True)
    dialog=page.get_by_role("dialog")
    read=lambda:page.evaluate("""day=>Promise.all([RWDB.get('meals',day),RWDB.get('meals','2026-12-08'),
      RWDB.get('kv','active'),RWDB.get('kv','chat')])""",today)
    before=await read()
    async def open_panel():
        if not await launch.is_visible():
            await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}")
        await launch.click()
        await expect(direct).to_be_visible()
    async def type_in_panel(text):
        await open_panel()
        await direct.get_by_role("textbox",name="Command or question").fill(text)
        await direct.get_by_role("button",name="Send",exact=True).click()
    assert await page.evaluate("()=>window.__rw.restEnd()")==before[2]["restEnd"]
    await open_panel()
    await direct.get_by_role("textbox",name="Command or question").fill(question)
    await direct.evaluate("node=>node.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))")
    await expect(page.locator("#liveCoachStatus")).to_contain_text("Your diary hasn’t changed.")
    await expect(food).to_have_count(0)
    assert await read()==before
    await dialog.get_by_role("button",name="Close",exact=True).click()
    await type_in_panel(question)
    await expect(food).to_be_visible()
    await expect(food).to_contain_text("Turkey wrap")
    await expect(food).to_contain_text("Lunch")
    await expect(food).to_contain_text("360")
    assert page.url.endswith("/#train") and await read()==before,"typed review is private and does not log or alter the rest"
    assert await page.evaluate("""()=>!portionPanelSpeech.length&&!portionPanelMedia.length&&
      !portionPanelBridge.some(m=>['guidedListen','guidedCue'].includes(m.type))""")
    await log.click()
    undo=dialog.get_by_role("button",name="Undo food entry",exact=True)
    await expect(undo).to_be_visible()
    after=await read()
    assert after[0][:-1]==before[0] and after[1:]==before[1:],after
    assert after[0][-1]["coachIntake"]=={"version":1,"meal":"lunch","quantity":1}
    assert after[0][-1]["name"]=="Turkey wrap" and after[0][-1]["cal"]==360 and "carbs" not in after[0][-1]
    await undo.click()
    await expect(undo).to_have_count(0)
    assert await read()==before and await page.evaluate("()=>window.__rw.restEnd()")==before[2]["restEnd"]
    await page.keyboard.press("Escape")
    await expect(dialog).to_have_count(0)

    # A peer can update the workout after the review has checked durable
    # active identity and taken its lease, but before the diary transaction.
    # Same-workout set/rest changes are valid; same ID with a newer start is not.
    async def write_from_peer(replacement=None, *, detach=False):
        await type_in_panel(question)
        await expect(log).to_be_visible()
        await page.evaluate("""()=>{
          const append=RWDB.appendReviewedFoodEntry;
          RWDB.appendReviewedFoodEntry=async args=>{
            RWDB.appendReviewedFoodEntry=append;
            await new Promise(resolve=>window.__resumePortionAppend=resolve);
            const result=await append(args);
            window.__completedPortionAppend=result;
            return result;
          };
          window.__completedPortionAppend=null;
          window.__resumePortionAppend=null;
        }""")
        await log.click()
        await page.wait_for_function("()=>typeof window.__resumePortionAppend==='function'")
        if replacement is not None:
            await writer.evaluate("w=>RWDB.put('kv','active',w)",replacement)
        if detach:
            await page.evaluate("""()=>{
              Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
              document.dispatchEvent(new Event('visibilitychange'));
            }""")
        await page.evaluate("()=>window.__resumePortionAppend()")
        await page.wait_for_function("()=>!!window.__completedPortionAppend")
        return await page.evaluate("()=>window.__completedPortionAppend")

    same_workout={**before[2],"restEnd":before[2]["restEnd"]+15000}
    same_workout={**same_workout,"exercises":[{**same_workout["exercises"][0],"sets":[
        same_workout["exercises"][0]["sets"][0],{**same_workout["exercises"][0]["sets"][1],"r":"9"}]}]}
    saved=await write_from_peer(same_workout)
    assert saved.get("saved") is True
    await expect(undo).to_be_visible()
    written=await read()
    assert written[0][:-1]==before[0] and written[0][-1]["coachIntake"]=={"version":1,"meal":"lunch","quantity":1}
    assert written[1:]==[before[1],same_workout,before[3]]
    await undo.click()
    await expect(undo).to_have_count(0)
    assert await read()==[before[0],before[1],same_workout,before[3]]
    await page.keyboard.press("Escape")
    await expect(dialog).to_have_count(0)
    await writer.evaluate("w=>RWDB.put('kv','active',w)",before[2])
    await page.reload()
    await page.wait_for_function("()=>window.__rw?.state.ACTIVE?.id==='direct-food-workout'")

    new_start={**before[2],"start":before[2]["start"]+1}
    for new_workout in (new_start,{**new_start,"id":"peer-replaced-food-workout"}):
        stale=await write_from_peer(new_workout)
        assert stale.get("saved") is False,"prior review must not append after the peer changes workout identity"
        await expect(dialog.get_by_text("The workout or check-in changed. Nothing was logged.",exact=True)).to_be_visible()
        assert await read()==[before[0],before[1],new_workout,before[3]],"the refused append leaves both diary days and the new workout exact"
        await expect(undo).to_have_count(0)
        await page.keyboard.press("Escape")
        await expect(dialog).to_have_count(0)
        await writer.evaluate("w=>RWDB.put('kv','active',w)",before[2])
        await page.reload()
        await page.wait_for_function("()=>window.__rw?.state.ACTIVE?.id==='direct-food-workout'")

    revoked=await write_from_peer(detach=True)
    assert revoked.get("saved") is False,"review hidden before the atomic append must not write"
    await expect(dialog).to_have_count(0)
    assert await read()==before
    await page.evaluate("()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));}")

    await type_in_panel(question)
    await expect(log).to_be_visible()
    hidden_log=await log.element_handle()
    await page.evaluate("""()=>{
      Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    await expect(dialog).to_have_count(0)
    await page.evaluate("()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));}")
    await hidden_log.evaluate("button=>button.click()")
    assert await read()==before and await page.evaluate("()=>window.__rw.restEnd()") == before[2]["restEnd"]

    await type_in_panel(question)
    await expect(log).to_be_visible()
    stale_log=await log.element_handle()
    replacement=await page.evaluate("""async()=>{
      const old=await RWDB.get('kv','active');
      const next={...old,id:'new-direct-food-workout',start:old.start+1};
      await RWDB.put('kv','active',next);
      return next;
    }""")
    # If the view has not reacted to the refresh yet, its explicit
    # handler must independently check the durable workout before saving.
    await stale_log.evaluate("button=>{if(button.isConnected)button.click();}")
    await expect(log).to_have_count(0)
    assert await read()==[before[0],before[1],replacement,before[3]],"a replaced workout retires the local food approval"
    await page.reload()
    await open_panel()
    await page.get_by_role("button",name="Tap to speak",exact=True).click()
    heard=await page.evaluate("()=>portionPanelBridge.findLast(m=>m.type==='guidedListen').id")
    await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[heard,question])
    await expect(page.locator("#liveCoachStatus")).to_contain_text("Your diary hasn’t changed.")
    await expect(food).to_have_count(0)
    assert page.url.endswith("/#train") and await read()==[before[0],before[1],replacement,before[3]]
    assert await page.evaluate("()=>!portionPanelSpeech.length&&!portionPanelMedia.length&&!portionPanelBridge.some(m=>m.type==='guidedCue')")
    assert not posts and not errors,(posts,errors)
    await context.close()
    print("PASS Chromium: typed Train food review requires the same workout at commit, preserves concurrent rest/sets, and never appends after lease loss")

async def correct_exact_manual_diary_entry(browser):
    """Correct a stored manual row in-place with an exact local compare-and-put."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},timezone_id="UTC",service_workers="block")
    requests=[]
    async def local(route):
        url=route.request.url.split("?")[0]
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            requests.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local)
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    await page.clock.install(time="2026-12-09T12:15:00Z")
    await page.goto(BASE+"/#fuel")
    await expect(page.get_by_role("heading",name="Nutrition",exact=True)).to_be_visible()
    await page.get_by_role("button",name="Meal planning",exact=True).click()
    await expect(page.get_by_role("button",name="Open meal planner",exact=True)).to_be_visible()
    await expect(page.get_by_role("region",name="Daily log")).to_be_hidden()
    await page.get_by_role("button",name="Daily log",exact=True).click()
    await expect(page.get_by_role("region",name="Nutrition totals")).to_be_visible()
    await manual(page,name="Pasta bowl",cal="180",protein="11",carbs="20",fat="4")
    day="2026-12-09"
    await page.evaluate("""async day=>{
      const rows=await RWDB.get('meals',day);
      rows[0].legacyMarker={source:'old import normalization',opaque:[1,'keep']};
      await RWDB.put('meals',day,[{id:'catalog',name:'Catalog food',cal:70,src:'Open Food Facts (reviewed)'},
        rows[0],{id:'reviewed',name:'Reviewed estimate',cal:120,src:'AI estimate (reviewed)'},
        {id:'cloned',name:'Saved diary copy',cal:60,src:'manual',coachIntake:{version:1,meal:'snack',quantity:1}},
        {id:'branded',name:'Branded manual import',cal:92,src:'manual',brand:'A brand'}]);
      await RWDB.put('meals','2026-12-08',[{id:'other-day',name:'Other day',cal:110,src:'manual'}]);
      await RWDB.put('kv','active',{id:'untouched-manual-food-workout',name:'Unique workout',
        start:Date.now()-30000,swaps:[],exercises:[]});
    }""",day)
    await page.reload()
    read=lambda:page.evaluate("""day=>Promise.all([RWDB.get('meals',day),RWDB.get('meals','2026-12-08'),
      RWDB.get('kv','active'),RWDB.all('sessions')])""",day)
    baseline=await read()
    for nonmanual in ("Catalog food","Reviewed estimate","Saved diary copy","Branded manual import"):
        await expect(page.get_by_role("button",name="Edit "+nonmanual,exact=True)).to_have_count(0)
    async def coach_protein(expected):
        await page.goto(BASE+"/#coach")
        field=page.locator("#coachIn")
        await expect(field).to_be_visible()
        await field.fill("How much protein have I logged today?")
        await field.press("Enter")
        await expect(page.locator("#chat .msg.a").last).to_contain_text(f"Recorded protein today: {expected} g")
        await page.goto(BASE+"/#fuel")
    await coach_protein(11)

    edit=page.get_by_role("button",name="Edit Pasta bowl",exact=True)
    dialog=page.get_by_role("dialog",name="Correct manual food entry",exact=True)
    protein=dialog.get_by_role("textbox",name="Protein (g)",exact=True)
    save=dialog.get_by_role("button",name="Save correction",exact=True)
    other=await ctx.new_page()
    await other.goto(BASE+"/#coach")
    await expect(other.locator("#coachIn")).to_be_visible()
    await page.bring_to_front()
    await edit.click()
    await expect(protein).to_have_value("11")
    await protein.fill("14")
    await other.evaluate("""async day=>{
      const rows=await RWDB.get('meals',day);
      rows[0]={...rows[0],cal:99};
      rows.push({id:'neighbor-in-new-window',name:'New neighbor',cal:20,src:'manual'});
      await RWDB.put('meals',day,rows);
    }""",day)
    current=await read()
    assert current[0][1]==baseline[0][1],"draft correction did not write"
    await page.bring_to_front()
    await save.click()
    await expect(dialog).to_have_count(0)
    saved=await read()
    expected=[{**row,"protein":14} if row["id"]==baseline[0][1]["id"] else row for row in current[0]]
    assert saved==[expected,*baseline[1:]],"same ID, order, neighbors, metadata, other day and workout all preserved"
    await page.reload()
    await edit.click()
    await expect(protein).to_have_value("14")
    await protein.fill("21")
    await other.evaluate("""async([day,id])=>{
      const rows=await RWDB.get('meals',day), found=rows.find(row=>row.id===id);
      found.cal=190;
      await RWDB.put('meals',day,rows);
    }""",[day,baseline[0][1]["id"]])
    newer=await read()
    await page.bring_to_front()
    await save.click()
    await expect(dialog.get_by_role("status")).to_contain_text("That food entry changed")
    assert await read()==newer,"a concurrently changed row must win without losing its original 14 g"
    await dialog.get_by_role("button",name="Cancel",exact=True).click()
    await page.reload()
    await coach_protein(14)

    await manual(page,name="Calculated bowl",protein="11",carbs="20")
    await page.get_by_role("button",name="Edit Calculated bowl",exact=True).click()
    await expect(dialog.get_by_role("textbox",name="Calories (calculated from macros)",exact=True)).to_have_value("124")
    await protein.fill("0")
    await dialog.get_by_role("textbox",name="Carbs (g)",exact=True).fill("")
    await save.click()
    await expect(dialog).to_have_count(0)
    final=await read()
    derived=next(row for row in final[0] if row["name"]=="Calculated bowl")
    assert derived["src"]=="manual" and derived["calFromMacros"] is True and derived["cal"]==0
    assert derived["protein"]==0 and "carbs" not in derived,"unknown and recorded zero remain distinct"
    assert final[1:]==baseline[1:]
    calculated=page.get_by_role("button",name="Edit Calculated bowl",exact=True)
    await calculated.click()
    await protein.fill("1300")
    confirmations=[]
    async def reject_large_calories(prompt):
        confirmations.append(prompt.message)
        await prompt.dismiss()
    page.once("dialog",reject_large_calories)
    await save.click()
    assert confirmations==["Save 5,200 calories for one entry?"] and await read()==final
    async def accept_large_calories(prompt):
        confirmations.append(prompt.message)
        await prompt.accept()
    page.once("dialog",accept_large_calories)
    await save.click()
    await expect(dialog).to_have_count(0)
    assert len(confirmations)==2
    await calculated.click()
    await expect(dialog.get_by_role("textbox",name="Calories (calculated from macros)",exact=True)).to_have_value("5200")
    await dialog.get_by_role("textbox",name="Food & amount",exact=True).fill("Renamed calculated bowl")
    await save.click()
    await expect(dialog).to_have_count(0)
    edited=next(row for row in (await read())[0] if row["id"]==derived["id"])
    assert edited["cal"]==5200 and edited["name"]=="Renamed calculated bowl" and edited["calFromMacros"] is True
    assert not requests,requests
    await ctx.close()


async def jump_to_saved_diary_date(browser):
    ctx=await browser.new_context(viewport={"width":320,"height":700},timezone_id="America/New_York",service_workers="block")
    posts=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            posts.append(r.request.method)
            return await r.abort()
        await r.continue_()
    await ctx.route("**/*",route)
    page=await ctx.new_page()
    page.set_default_timeout(6000)
    await page.clock.install(time="2026-12-09T23:58:00-05:00")
    await page.goto(BASE+"/#fuel")
    await page.evaluate("""async()=>{
      await RWDB.put('meals','2026-10-17',[{id:'older',name:'October lunch',cal:250,protein:12}]);
      await RWDB.put('meals','2026-12-09',[{id:'today',name:'December dinner',cal:470,protein:20}]);
    }""")
    await page.reload()
    journal=page.get_by_role("region",name="Daily log")
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); choose=page.get_by_role("button",name="Choose journal date",exact=True)
    await expect(journal).to_contain_text("December dinner")
    before=await page.evaluate("()=>RWDB.all('meals')")
    await expect(choose).to_be_visible(timeout=3000)
    draft=page.get_by_role("textbox",name="Describe a meal")
    await draft.fill("Unsaved meal")
    await choose.click()
    await expect(page.get_by_role("dialog",name="Choose journal date")).to_have_count(0)
    await expect(draft).to_have_value("Unsaved meal")
    await draft.fill("")
    await choose.click()
    dialog=page.get_by_role("dialog",name="Choose journal date")
    field=dialog.get_by_label("Journal date")
    await field.fill("2026-12-12")
    await dialog.get_by_role("button",name="Show date").click()
    await expect(dialog.get_by_role("status")).to_contain_text("today or an earlier date")
    await field.fill("2026-10-17")
    await expect(journal).to_contain_text("December dinner")
    await dialog.get_by_role("button",name="Show date").click()
    await expect(dialog).to_have_count(0)
    await expect(journal).to_contain_text("October lunch")
    await expect(journal).not_to_contain_text("December dinner")
    await expect(choose).to_be_focused()
    await page.clock.fast_forward(130_000)
    await page.evaluate("()=>window.dispatchEvent(new Event('focus'))")
    await expect(journal).to_contain_text("October lunch")
    await choose.click()
    await dialog.get_by_role("button",name="Today",exact=True).click()
    await expect(journal).to_contain_text("Nothing logged.")
    await choose.click()
    await expect(field).to_have_value("2026-12-10")
    await dialog.get_by_role("button",name="Cancel").click()
    await page.get_by_role("button",name="Previous day").click()
    await expect(journal).to_contain_text("December dinner")
    assert await page.evaluate("()=>RWDB.all('meals')")==before and not posts
    await ctx.close()

async def save_reusable_meal_from_exact_diary(browser):
    ctx=await browser.new_context(viewport={"width":390,"height":844},timezone_id="UTC",service_workers="block")
    await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") and r.request.method=="GET" else r.abort())
    page=await ctx.new_page()
    page.set_default_timeout(6500)
    await page.clock.set_fixed_time("2026-12-09T12:00:00Z")
    await page.goto(BASE+"/#fuel")
    day="2026-12-09"
    await page.evaluate("""async day=>{
      const state=(await RWDB.get('kv','state'))??window.__rw.state.S;
      await RWDB.put('kv','state',{...state,savedMeals:[]});
      await RWDB.put('meals',day,[{id:'appeared',name:'Turkey wrap',cal:200},{id:'other',name:'Apple',cal:80}]);
    }""",day)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); open_saved=page.get_by_role("button",name="Saved meals",exact=True)
    dialog=page.get_by_role("dialog",name="Saved meals")
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await open_saved.click()
    await expect(dialog.get_by_label("Turkey wrap")).to_be_checked()
    await dialog.get_by_label("Apple").uncheck()
    await dialog.get_by_label("New meal name").fill("Lunch")
    # The durable day changes after the sheet opened; the checkbox still shows Turkey wrap.
    await page.evaluate("""async day=>{
      const items=await RWDB.get('meals',day);
      await RWDB.put('meals',day,[{id:'replacement',name:'Soup',cal:160},items[1]]);
    }""",day)
    await dialog.get_by_role("button",name="Save selected foods").click()
    await expect(page.locator(".toast")).to_contain_text("The diary changed",timeout=3500)
    assert (await page.evaluate("()=>RWDB.get('kv','state')"))["savedMeals"]==[]
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await open_saved.click()
    await expect(dialog.get_by_label("Soup")).to_be_checked()
    await dialog.get_by_label("Apple").uncheck()
    await dialog.get_by_label("New meal name").fill("Lunch")
    # A newer reusable meal from another window cannot be replaced either.
    await page.evaluate("""async()=>{
      const state=await RWDB.get('kv','state');
      await RWDB.put('kv','state',{...state,savedMeals:[{id:'peer-preset',name:'Peer meal',items:[{name:'Orange',cal:80}]}]});
    }""")
    await dialog.get_by_role("button",name="Save selected foods").click()
    await expect(page.locator(".toast")).to_contain_text("Saved meals changed")
    assert [row["id"] for row in (await page.evaluate("()=>RWDB.get('kv','state')"))["savedMeals"]]==["peer-preset"]
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await open_saved.click()
    await dialog.get_by_label("Apple").uncheck()
    await dialog.get_by_label("New meal name").fill("Lunch")
    before=await page.evaluate("d=>RWDB.get('meals',d)",day)
    await dialog.get_by_role("button",name="Save selected foods").click()
    await expect(page.locator(".toast")).to_contain_text("Meal saved.")
    result=(await page.evaluate("()=>RWDB.get('kv','state')"))["savedMeals"]
    assert len(result)==2 and result[0]["id"]=="peer-preset" and result[1]["name"]=="Lunch"
    assert result[1]["items"]==[{"name":"Soup","cal":160}]
    assert await page.evaluate("d=>RWDB.get('meals',d)",day)==before
    await ctx.close()

async def protect_reviewed_meal_outline(browser):
    ctx=await browser.new_context(viewport={"width":390,"height":844},timezone_id="America/New_York",service_workers="block")
    mock_ai=False
    mock_calls=[]
    async def local(r):
        url=r.request.url.split("?")[0]
        if url==BASE+"/api/ai" and r.request.method=="POST" and mock_ai:
            mock_calls.append(r.request.post_data_json["task"])
            return await r.fulfill(json={"json":{"schedule":[["lentils","chickpeas","beans"]]}})
        if not url.startswith(BASE+"/") or r.request.method!="GET":
            return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":mock_ai,"provider":"openai" if mock_ai else None,"passcode":False})
        await r.continue_()
    await ctx.route("**/*",local)
    peer=await ctx.new_page()
    await peer.route("**/outline-peer",lambda r:r.fulfill(content_type="text/html",body='<script src="/db.js"></script>'))
    await peer.goto(BASE+"/outline-peer")
    page=await ctx.new_page()
    page.set_default_timeout(6000)
    await page.goto(BASE+"/#fuel")
    async def build():
        await page.get_by_role("button",name="Meal planning",exact=True).click()
        await page.get_by_role("button",name="Open meal planner",exact=True).click()
        sheet=page.get_by_role("dialog",name="Meal planner")
        await sheet.get_by_text("Set meal times (optional)",exact=True).click()
        await sheet.get_by_label("Meal 1 time").fill("22:00")
        await sheet.get_by_label("Meal 2 time").fill("02:00")
        await sheet.get_by_role("button",name="Build offline",exact=True).click()
        await expect(sheet.locator("time").first).to_have_text("22:00")
        return sheet.get_by_role("button",name="Save this meal outline",exact=True)
    save=await build()
    await peer.evaluate("""async()=>{
      const s=await RWDB.get('kv','state')||{};
      const mealOutline=[['peer-a','peer-b']];
      await RWDB.put('kv','state',{...s,mealOutline,mealOutlineTimes:{outlineKey:JSON.stringify(mealOutline),slots:['20:00','23:00']}});
    }""")
    await save.click()
    await expect(page.locator("#mpPreview")).to_contain_text("A saved meal outline changed")
    pair=await peer.evaluate("""async()=>{const s=await RWDB.get('kv','state');return [s.mealOutline,s.mealOutlineTimes.slots]}""")
    assert pair==[[["peer-a","peer-b"]],["20:00","23:00"]]
    await page.reload()
    save=await build()
    await peer.evaluate("""async()=>{
      const s=await RWDB.get('kv','state');
      await RWDB.put('kv','state',{...s,profile:{...s.profile,foodPreferences:{diet:'vegan',avoid:'egg'}},settings:{...s.settings,peerSetting:true}});
    }""")
    await save.click()
    await expect(page.locator("#mpPreview")).to_contain_text("Your saved food choices changed")
    assert await peer.evaluate("async()=> (await RWDB.get('kv','state')).profile.foodPreferences.diet")=="vegan"
    await page.reload()
    save=await build()
    await peer.evaluate("""async()=>{
      const s=await RWDB.get('kv','state');
      await RWDB.put('kv','state',{...s,settings:{...s.settings,anotherSetting:'keep'},savedMeals:[{id:'peer-preset',name:'Peer meal',items:[]}]});
    }""")
    await save.evaluate("b=>{b.click();b.click();}")
    await expect(page.get_by_role("button",name="Saved on this device",exact=True)).to_be_disabled()
    saved=await peer.evaluate("()=>RWDB.get('kv','state')")
    assert saved["profile"]["foodPreferences"]=={"diet":"vegan","avoid":"egg"}
    assert saved["settings"]["anotherSetting"]=="keep" and saved["savedMeals"][0]["id"]=="peer-preset"
    assert saved["mealOutline"]!=pair[0] and saved["mealOutlineTimes"]["slots"][:2]==["22:00","02:00"]
    # A fresh intentional review in the same sheet may replace its own previous save.
    await page.get_by_label("Meal 1 time").fill("21:45")
    await page.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await page.locator(".builder-build [data-premium=buildRules]").first.click()
    await page.get_by_role("button",name="Save this meal outline",exact=True).click()
    await expect(page.get_by_role("button",name="Saved on this device",exact=True)).to_be_disabled()
    await page.reload()
    await page.get_by_role("button",name="Meal planning",exact=True).click()
    await page.get_by_role("button",name="Open meal planner",exact=True).click()
    await page.get_by_role("button",name="View saved outline",exact=True).click()
    await expect(page.locator("#mpPreview time").first).to_have_text("21:45")
    # The existing optional assisted preview still survives its consent sheet; HTTP is mocked.
    mock_ai=True
    await page.reload()
    await page.get_by_role("button",name="Meal planning",exact=True).click()
    await page.get_by_role("button",name="Open meal planner",exact=True).click()
    await page.get_by_label("Meals per day").select_option("3")
    await page.get_by_role("button",name="Build with AI",exact=True).click()
    await page.get_by_role("button",name="Allow AI features",exact=True).click()
    plan=page.get_by_role("dialog",name="Meal plan")
    await expect(plan.locator("time").first).to_have_text("21:45")
    await plan.get_by_role("button",name="Save this meal outline",exact=True).click()
    await expect(plan.get_by_role("button",name="Saved on this device",exact=True)).to_be_disabled()
    assert mock_calls==["json"]
    assert await page.evaluate("()=>RWDB.all('meals')")==[]
    await ctx.close()
    print("PASS exact meal outline and overnight times survive, preserving recent peer settings and rejecting stale reviews")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, timezone_id="America/New_York", accept_downloads=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time="2026-12-09T23:58:00-05:00")  # explicit offset: the test machine may run in UTC
        await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(500)

        # Typed amounts: thousands separators and units parse; negatives become 0; blank calories come from macros.
        await manual(page, name="Big pasta", cal="1,200 kcal", protein="40", carbs="-5", fat="20")
        await manual(page, name="Shake", cal="", protein="30", carbs="10", fat="5")
        day1 = await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")
        assert [(f["name"], f["cal"], f["carbs"]) for f in day1] == [("Big pasta", 1200, 0), ("Shake", 205, 10)], day1
        main_text = await page.inner_text("main")
        totals=page.get_by_role("region",name="Nutrition totals")
        await expect(totals.locator(".fuel-metric").filter(has_text="Carbs")).to_contain_text("10 g")
        await expect(totals.locator(".fuel-metric").filter(has_text="Fat")).to_contain_text("25 g")

        # Delete with undo.
        await page.locator("[data-act=delFood]").nth(1).click()
        await page.wait_for_timeout(200)
        assert len(await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")) == 1
        await page.get_by_role("button", name="Undo").click(); await page.wait_for_timeout(300)
        assert [f["name"] for f in await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")] == ["Big pasta", "Shake"]

        # Left open past midnight: the next entry goes to the new day, which shows as Today.
        await page.clock.fast_forward("00:05:00")
        await page.goto(BASE + "/#today"); await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(400)
        await expect(page.locator("main")).to_contain_text("Today")
        await manual(page, name="Oats", cal="300", protein="10", carbs="50", fat="6")
        assert [f["name"] for f in (await page.evaluate("async () => (await RWDB.get('meals','2026-12-10'))") or [])] == ["Oats"]
        assert len(await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")) == 2

        # Looking back at yesterday stays on yesterday (does not jump to today on re-render).
        await page.locator('[data-act=fuelDay][data-d="-1"]').click(); await page.wait_for_timeout(200)
        await page.goto(BASE + "/#today"); await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(300)
        await expect(page.locator("main")).to_contain_text("Big pasta")

        # Food CSV: BeyondRep name, no NaN even for entries missing macros.
        await page.evaluate("async () => { await RWDB.put('meals','2026-12-08',[{id:'x',name:'Old entry',cal:100,src:'manual'}]); }")
        await page.reload(); await page.wait_for_timeout(500)
        await page.goto(BASE + "/#fuel")
        await page.get_by_text("Food log files",exact=True).click()
        button = page.locator("[data-act=exportFood]").first
        assert await button.count(), "no food export button"
        async with page.expect_download() as dl:
            await button.click()
        d = await dl.value
        assert d.suggested_filename.startswith("beyondrep-food-"), d.suggested_filename
        text = open(await d.path()).read()
        assert "NaN" not in text, text
        header,*food_export=list(csv.reader(text.splitlines()))
        assert header[:7]==["Date","Food","Calories","Protein (g)","Carbs (g)","Fat (g)","Source"],header
        assert header[7:]==["Meal","Saved portions"],header
        old=next(row for row in food_export if row[1]=="Old entry")
        assert old==["2026-12-08","Old entry","100","","","","manual","",""],old

        # CSV calendar days are not instants at UTC midnight. A West/East
        # Coast journal must use the literal date, not the prior local day.
        upload = page.locator("#foodCsv")
        await page.evaluate("""async()=>{
            const prior=await RWDB.get('meals','2026-12-09');
            await RWDB.put('meals','2026-12-09',[...prior,{id:'other-view',name:'Meal saved elsewhere',cal:90,src:'manual'}]);
        }""")
        content=b"Date,Food,Calories,Protein (g),Carbs (g),Fat (g)\n2026-12-09,CSV oats,150,5,28,2\n2026-12-10,CSV eggs,140,12,0,10\n2026-02-30,Invalid date,15,0,1,0\n"
        async def import_csv(data):
            await upload.set_input_files({"name":"nutrition.csv","mimeType":"text/csv","buffer":data})
        await import_csv(content)
        await expect(page.get_by_role("status").filter(has_text="Imported 2 food entries")).to_be_visible()
        after=await page.evaluate("()=>RWDB.all('meals')")
        by_day={k:[row["name"] for row in rows] for k,rows in after}
        assert by_day["2026-12-09"]==["Big pasta","Shake","Meal saved elsewhere","CSV oats"],by_day
        assert by_day["2026-12-10"]==["Oats","CSV eggs"],by_day
        assert by_day["2026-12-08"]==["Old entry"] and "Invalid date" not in str(by_day)
        await import_csv(content)
        await expect(page.get_by_role("status").filter(has_text="Imported 0 food entries")).to_be_visible()
        assert await page.evaluate("()=>RWDB.all('meals')")==after
        # A negative or unparseable cell is an amount of zero, exactly as typed and
        # manual entry already treat it: an import can never subtract from a day.
        await import_csv(b"Date,Food,Calories,Protein (g),Carbs (g),Fat (g)\n2026-12-03,Negative row,-250,-10,0,0\n2026-12-03,Blank row,,5,1,1\n")
        await expect(page.get_by_role("status").filter(has_text="Imported 2 food entries")).to_be_visible()
        imported=await page.evaluate("()=>RWDB.get('meals','2026-12-03')")
        negative=next(row for row in imported if row["name"]=="Negative row")
        assert [negative["cal"],negative["protein"],negative["carbs"],negative["fat"]]==[0,0,0,0],negative
        blank=next(row for row in imported if row["name"]=="Blank row")
        assert [blank["cal"],blank["protein"]]==[0,5],blank
        assert all(value>=0 for row in imported for value in (row["cal"],row["protein"],row["carbs"],row["fat"])),imported
        await page.evaluate("async()=>{await RWDB.del('meals','2026-12-03');}")

        # Re-importing the app’s own export must not duplicate every row: the
        # Source column is kept and identity includes it.
        await page.evaluate("async()=>{await RWDB.del('meals','2026-12-04');}")
        await page.evaluate("""async()=>{await RWDB.put('meals','2026-12-04',[{id:'rt1',name:'Round trip bar',cal:120.375,protein:12.3456,carbs:1.234560001,fat:0.75,src:'manual'}]);}""")
        await page.reload(); await page.wait_for_timeout(600)
        await page.locator("details.fuel-files summary").click(); await page.wait_for_timeout(200)
        async with page.expect_download() as exported:
            await page.get_by_role("button", name="Export food CSV").click()
        export_path=await (await exported.value).path()
        export_text=open(export_path).read()
        assert "Round trip bar,120.375,12.3456,1.234560001,0.75,manual" in export_text, export_text
        await import_csv(export_text.encode())
        await expect(page.get_by_role("status").filter(has_text="Imported 0 food entries")).to_be_visible()
        round_trip=await page.evaluate("()=>RWDB.get('meals','2026-12-04')")
        assert [row["name"] for row in round_trip]==["Round trip bar"],round_trip
        assert round_trip[0]["cal"]==120.375 and round_trip[0]["src"]=="manual",round_trip
        # A different source with the same name and amount is a different entry.
        await import_csv(b"Date,Food,Calories,Source\n2026-12-04,Round trip bar,120.4,import\n")
        await page.wait_for_function("()=>/Imported 1 food entr/.test(document.querySelector('.toast')?.innerText||'')")
        await page.evaluate("async()=>{await RWDB.del('meals','2026-12-04');}")

        # BeyondRep CSV keeps unknown distinct from zero and retains repeated portions.
        precise=b"Date,Food,Calories,Protein (g),Carbs (g),Fat (g),Source,Meal,Saved portions\n2026-12-04,Portion,50.125,,0,1.125,manual,,\n2026-12-04,Portion,50.125,,0,1.125,manual,,\n2026-12-04,Portion,50.125,0,0,1.125,manual,,\n"
        await import_csv(precise)
        await expect(page.get_by_role("status").filter(has_text="Imported 3 food entries")).to_be_visible()
        precise_rows=await page.evaluate("()=>RWDB.get('meals','2026-12-04')")
        assert [r.get("protein") for r in precise_rows]==[None,None,0],precise_rows
        assert [r["cal"] for r in precise_rows]==[50.125]*3 and [r["fat"] for r in precise_rows]==[1.125]*3
        await import_csv(precise)
        await expect(page.get_by_role("status").filter(has_text="Imported 0 food entries")).to_be_visible()
        assert await page.evaluate("()=>RWDB.get('meals','2026-12-04')")==precise_rows
        await page.evaluate("async()=>{await RWDB.put('meals','2026-12-04',[(await RWDB.get('meals','2026-12-04'))[0]]);}")
        await import_csv(precise)
        await expect(page.get_by_role("status").filter(has_text="Imported 2 food entries")).to_be_visible()
        partial=await page.evaluate("()=>RWDB.get('meals','2026-12-04')")
        assert partial[0]==precise_rows[0] and [r.get("protein") for r in partial]==[None,None,0]
        await page.evaluate("async()=>{await RWDB.del('meals','2026-12-04');}")

        # Failure after the first write rolls the entire file back.
        await page.evaluate("""()=>{
          const put=IDBObjectStore.prototype.put;
          window.putFoodFixture=put;
          IDBObjectStore.prototype.put=function(row,key){
            if(this.name==='meals'&&key==='2026-12-02')throw new Error('fixture storage error');
            return put.call(this,row,key);
          };
        }""")
        await import_csv(b"Date,Food,Calories\n2026-12-01,First test entry,10\n2026-12-02,Second test entry,20\n")
        await expect(page.get_by_role("status").filter(has_text="No food entries were imported")).to_be_visible()
        await page.evaluate("()=>{IDBObjectStore.prototype.put=window.putFoodFixture;}")
        assert await page.evaluate("()=>RWDB.all('meals')")==after

        # The live journal can be older than the saved day. Manual add,
        # remove and undo must not replace the rest of that day.
        await page.goto(BASE + "/#fuel")
        await expect(page.get_by_text("CSV eggs",exact=True)).to_be_visible()
        async def saved_elsewhere(ref,label):
            await page.evaluate("""async ([id,name])=>{
              const current=await RWDB.get('meals','2026-12-10');
              await RWDB.put('meals','2026-12-10',[...current,{id,name,cal:55,src:'manual'}]);
            }""",[ref,label])
        async def saved_names():
            return await page.evaluate("async()=>(await RWDB.get('meals','2026-12-10')).map(meal=>meal.name)")
        await saved_elsewhere("external-one","Banana from another view")
        await manual(page,name="Juice",cal="100",protein="1",carbs="24",fat="0")
        all_names=["Oats","CSV eggs","Banana from another view","Juice"]
        assert await saved_names()==all_names
        await saved_elsewhere("external-two","Yogurt from another view")
        eggs=page.locator(".li").filter(has_text="CSV eggs")
        await eggs.get_by_role("button",name="Remove",exact=True).click()
        await expect(page.get_by_role("button",name="Undo",exact=True)).to_be_visible()
        assert await saved_names()==["Oats","Banana from another view","Juice","Yogurt from another view"]
        await saved_elsewhere("external-three","Salad from another view")
        await page.get_by_role("button",name="Undo",exact=True).click()
        await expect(eggs).to_be_visible()
        assert await saved_names()==["Oats","CSV eggs","Banana from another view","Juice","Yogurt from another view","Salad from another view"]

        # Clicking a stale row never deletes a newer version of that meal.
        await page.evaluate("""async()=>{
          const entries=await RWDB.get('meals','2026-12-10');
          entries.find(entry=>entry.name==='CSV eggs').name='Corrected eggs';
          await RWDB.put('meals','2026-12-10',entries);
        }""")
        await eggs.get_by_role("button",name="Remove",exact=True).click()
        await expect(page.get_by_role("status").filter(has_text="That food entry changed")).to_be_visible()
        await expect(page.get_by_text("Corrected eggs",exact=True)).to_be_visible()
        assert "Corrected eggs" in await saved_names()
        assert not errors, errors
        # Coach can propose exactly one previously saved portion without an
        # AI request, guessing missing macros, or touching the current workout.
        coach_ctx=await browser.new_context(viewport={"width":390,"height":844},timezone_id="America/New_York",accept_downloads=True)
        requests=[]
        async def coach_route(r):
            url=r.request.url.split("?")[0]
            if not url.startswith(BASE+"/"): return await r.abort()
            if url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if r.request.method=="POST":
                requests.append(url)
                return await r.abort()
            await r.continue_()
        await coach_ctx.route("**/*",coach_route)
        coach=await coach_ctx.new_page()
        coach.set_default_timeout(8000)
        coach.on("pageerror",lambda e:errors.append(str(e)))
        await coach.clock.install(time="2026-12-09T23:58:00-05:00")
        await coach.goto(BASE+"/#coach")
        await coach.locator("#coachIn").wait_for()
        meal_day,source_day="2026-12-09","2026-12-07"
        await coach.evaluate("""async([day,sourceDay])=>{
          const s=window.__rw.state.S;
          Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',guideAutoStart:false});
          await RWDB.put('kv','state',s);
          await RWDB.put('meals',sourceDay,[{id:'portion-source',name:'Turkey wrap',cal:360,protein:24,fat:0,
            src:'AI estimate (reviewed)'}]);
          await RWDB.put('meals',day,[{id:'already-logged',name:'Supper snack',cal:75,src:'manual'}]);
          const now=Date.now();
          await RWDB.put('kv','active',{id:'portion-existing-workout',name:'Local active workout',
            start:now-120000,restEnd:now+600000,restFor:'Bench press',swaps:[],exercises:[
            {uid:'e',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              sets:[{id:'working-set',t:'n',w:'125',r:'8',u:'lb',done:true,at:now-1000}]}]});
        }""",[meal_day,source_day])
        await coach.reload()
        await coach.wait_for_function("()=>window.__rw?.state.ACTIVE?.id==='portion-existing-workout' && window.__rw.restEnd()>Date.now()")
        model=await coach.evaluate("()=>RWDB.get('kv','active')")
        assert await coach.evaluate("()=>window.__rw.restEnd()") == model["restEnd"] > 0
        original=await coach.evaluate("day=>RWDB.get('meals',day)",meal_day)
        before_source=await coach.evaluate("day=>RWDB.get('meals',day)",source_day)

        async def coach_ask(text):
            await coach.locator("#coachIn").fill(text)
            await coach.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()

        async def food_rows(day=meal_day):
            return await coach.evaluate("async day=>(await RWDB.get('meals',day))||[]",day)

        async def add_other(ref,name,day=meal_day):
            await coach.evaluate("""async([id,name,day])=>{
              const rows=(await RWDB.get('meals',day))||[];
              await RWDB.put('meals',day,[...rows,{id,name,cal:45,src:'manual'}]);
            }""",[ref,name,day])

        question="I ate 1 saved portion of Turkey wrap for lunch today"
        await coach_ask(question)
        await expect(coach.get_by_text("Log a saved food portion",exact=True)).to_be_visible()
        confirm=coach.get_by_role("button",name="Make this change",exact=True)
        await expect(confirm).to_be_visible()
        review=coach.locator("#chat .msg.a").last
        await expect(review).to_contain_text("Turkey wrap")
        await expect(review).to_contain_text(re.compile(r"lunch",re.I))
        await expect(review).to_contain_text(re.compile(r"360"))
        await expect(review).to_contain_text("Dec 9, 2026")
        await expect(review).to_contain_text("Carbs: not recorded")
        assert await food_rows()==original,"preview logged food before approval"
        assert await food_rows(source_day)==before_source
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==model

        # A rapid second tap must not duplicate this confirmation; an ongoing
        # diary write by another tab must not be replaced by the reviewed row.
        await add_other("before-save","Other tab before save")
        await confirm.evaluate("(button)=>{button.click();button.click();}")
        undo=coach.get_by_role("button",name="Undo",exact=True)
        await expect(undo).to_be_visible()
        committed=await food_rows()
        copied=[r for r in committed if r["name"]=="Turkey wrap"]
        assert len(copied)==1,committed
        item=copied[0]
        assert item["id"]!="portion-source" and item["cal"]==360 and item["protein"]==24 and item["fat"]==0,item
        assert "carbs" not in item and item["coachIntake"]=={"version":1,"meal":"lunch","quantity":1},item
        assert any(r["id"]=="before-save" for r in committed),committed
        assert await food_rows(source_day)==before_source
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==model
        await coach.goto(BASE+"/#fuel")
        logged_row=coach.locator(".li").filter(has_text="Turkey wrap")
        await expect(logged_row).to_contain_text("Lunch · 1 saved portion")
        await expect(logged_row).to_contain_text("Carbs not recorded")
        await expect(logged_row).to_contain_text("0F")
        await coach.goto(BASE+"/#coach")
        await add_other("before-undo","Other tab before undo")
        await undo.click()
        await coach.wait_for_function("""async day=>{
          const rows=await RWDB.get('meals',day);
          return rows.length===3&&!rows.some(row=>row.name==='Turkey wrap');
        }""",arg=meal_day)
        assert [r["id"] for r in await food_rows()]==["already-logged","before-save","before-undo"]
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==model

        # A source changed after the user reviews it is not a permission to
        # silently log the new portion. Exercise the real atomic writer.
        await coach_ask(question)
        await expect(confirm).to_be_visible()
        await coach.evaluate("""sourceDay=>{
          const write=RWDB.appendReviewedFoodEntry;
          RWDB.appendReviewedFoodEntry=async spec=>{
            RWDB.appendReviewedFoodEntry=write;
            const rows=await RWDB.get('meals',sourceDay);
            rows[0].cal=410;
            await RWDB.put('meals',sourceDay,rows);
            return write(spec);
          };
        }""",source_day)
        await confirm.click()
        await expect(review).to_contain_text(re.compile(r"changed|not logged|nothing was saved",re.I))
        assert not any(r["name"]=="Turkey wrap" for r in await food_rows())
        assert (await food_rows(source_day))[0]["cal"]==410
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==model
        # Neither vague intake nor a hypothetical can get a confirmation
        # even with consented mocked AI present.
        await coach_ask(question)
        await expect(confirm).to_be_visible()
        for rejected in ("I might eat 1 saved portion of Turkey wrap for lunch today","I ate a wrap"):
            await coach_ask(rejected)
            await expect(review).to_contain_text("Nothing was logged.")
            await expect(confirm).to_have_count(0)
        await add_other("ambiguous-source","Turkey wrap","2026-12-06")
        await coach_ask(question)
        await expect(review).to_contain_text("More than one diary portion")
        await expect(confirm).to_have_count(0)
        await coach.evaluate("()=>RWDB.del('meals','2026-12-06')")

        await coach_ask("I ate 2 saved portions of Turkey wrap for dinner yesterday")
        await expect(confirm).to_be_visible()
        await expect(review).to_contain_text("Dec 8, 2026")
        await confirm.click()
        await expect(undo).to_be_visible()
        (scaled,)=await food_rows("2026-12-08")
        assert scaled["cal"]==820 and scaled["protein"]==48 and scaled["fat"]==0 and "carbs" not in scaled,scaled
        assert scaled["coachIntake"]=={"version":1,"meal":"dinner","quantity":2},scaled
        await undo.click()
        await expect(undo).to_have_count(0)
        assert await food_rows("2026-12-08")==[]

        # Preview 8 seconds before local midnight, then click 3 seconds
        # after. This is a date rollover, not normal review expiry.
        await coach.clock.set_fixed_time("2026-12-09T23:59:52-05:00")
        await coach_ask(question)
        await expect(confirm).to_be_visible()
        await coach.clock.set_fixed_time("2026-12-10T00:00:03-05:00")
        await confirm.click()
        await expect(review).to_contain_text("correct day")
        assert [r["id"] for r in await food_rows()]==["already-logged","before-save","before-undo"]
        assert await food_rows("2026-12-10")==[]
        assert await coach.evaluate("()=>window.__rw.restEnd()") == model["restEnd"]

        # A reply about unsupported food cannot mean yes to an unrelated
        # earlier workout change. Its own explicit button still works.
        await coach_ask("Change my cool-down target to seven minutes for this workout only")
        workout_card=coach.locator("#chat .msg.a").filter(has_text="Cool-down target")
        apply_workout=workout_card.get_by_role("button",name="Make this change",exact=True)
        await expect(apply_workout).to_be_visible()
        await coach_ask("I might eat 1 saved portion of Turkey wrap for lunch today")
        await expect(review).to_contain_text("Nothing was logged.")
        await coach_ask("yes")
        await expect(review).to_contain_text("No food change is waiting for confirmation.")
        await expect(apply_workout).to_be_visible()
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==model
        assert [r["id"] for r in await food_rows()]==["already-logged","before-save","before-undo"]
        assert await food_rows("2026-12-10")==[]
        await apply_workout.click()
        await expect(review).to_contain_text("Cool-down target saved at 7 minutes")
        actual=await coach.evaluate("()=>RWDB.get('kv','active')")
        assert actual["phaseTargets"]["cooldown"]==7 and actual["restEnd"]==model["restEnd"]

        # In Train, a person can type the same exact saved portion during
        # their real rest countdown, without leaving Guided Coach.
        original_chat=await coach.evaluate("()=>RWDB.get('kv','chat')")
        await coach.goto(BASE+"/#train")
        await coach.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await coach.get_by_role("button",name="Guided Coach options",exact=True).click()
        await coach.locator("#guideSpoken").uncheck()
        await coach.locator("#guideEffort").uncheck()
        await coach.locator("#guideStart").click()
        await expect(coach.get_by_role("button",name="Type check-in",exact=True)).to_be_visible()
        await coach.get_by_role("button",name="Type check-in",exact=True).click()
        dialog=coach.get_by_role("dialog")
        await expect(dialog.get_by_role("heading",name="Coach check-in",exact=True)).to_be_visible()
        typed=dialog.locator("#guideInput")
        send=dialog.locator("#guideForm").get_by_role("button",name="Send",exact=True)
        food_review=dialog.get_by_role("region",name="Review saved food portion",exact=True)
        log_food=food_review.get_by_role("button",name="Log this portion",exact=True)
        cancel_food=food_review.get_by_role("button",name="Cancel food review",exact=True)

        async def guided_type(text):
            await typed.fill(text)
            await send.click()

        await guided_type(question)
        await expect(food_review).to_be_visible()
        await expect(food_review).to_contain_text("Turkey wrap")
        await expect(food_review).to_contain_text("Dec 10, 2026")
        await expect(food_review).to_contain_text(re.compile("lunch",re.I))
        await expect(food_review).to_contain_text("not recorded")
        assert await food_rows("2026-12-10")==[],"Guided preview logged food before review"
        await guided_type("yes")
        await expect(dialog.get_by_text("No food was logged by that reply. Use the food review buttons to confirm or cancel, or enter a new saved portion.",exact=True)).to_be_visible()
        await expect(log_food).to_be_visible()
        assert await food_rows("2026-12-10")==[],"generic yes logged food"
        await cancel_food.click()
        await expect(dialog.get_by_text("Food review canceled. Nothing was logged.",exact=True)).to_be_visible()
        await expect(log_food).to_have_count(0)
        assert await food_rows("2026-12-10")==[]

        await guided_type(question)
        await expect(log_food).to_be_visible()
        await log_food.click()
        await expect(dialog.get_by_text(re.compile(r"Logged 1 saved portion of Turkey wrap",re.I))).to_be_visible()
        (guided_row,)=await food_rows("2026-12-10")
        assert guided_row["name"]=="Turkey wrap" and guided_row["cal"]==410 and guided_row["protein"]==24 and guided_row["fat"]==0,guided_row
        assert "carbs" not in guided_row and guided_row["coachIntake"]=={"version":1,"meal":"lunch","quantity":1},guided_row
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==actual
        assert await coach.evaluate("()=>window.__rw.restEnd()")==model["restEnd"]
        assert coach.url.endswith("/#train")
        await expect(dialog.get_by_role("button",name="Undo food entry",exact=True)).to_be_visible()
        await dialog.get_by_role("button",name="Done",exact=True).click()
        await expect(typed).to_be_visible()

        # Reopening a Type check-in must not resurrect a review belonging to
        # an older dialog.
        await guided_type(question)
        await expect(log_food).to_be_visible()
        await coach.keyboard.press("Escape")
        await expect(dialog).to_have_count(0)
        await coach.get_by_role("button",name="Type check-in",exact=True).click()
        await expect(typed).to_be_visible()
        await expect(log_food).to_have_count(0)
        assert await food_rows("2026-12-10")==[guided_row]
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==actual

        await guided_type(question)
        await expect(log_food).to_be_visible()
        replacement=await coach.evaluate("""async()=>{
          const saved=await RWDB.get('kv','active');
          const next={...saved,id:'newer-workout-id',start:saved.start+1};
          await RWDB.put('kv','active',next);
          return next;
        }""")
        await log_food.click()
        await expect(dialog.get_by_text(re.compile(r"workout or check-in changed",re.I))).to_be_visible()
        assert await food_rows("2026-12-10")==[guided_row]
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==replacement
        assert await coach.evaluate("()=>RWDB.get('kv','chat')")==original_chat
        await coach.keyboard.press("Escape")
        await expect(dialog).to_have_count(0)
        await coach.goto(BASE+"/#fuel")
        await coach.get_by_text("Food log files",exact=True).click()
        async with coach.expect_download() as guided_csv:
            await coach.locator("[data-act=exportFood]").first.click()
        with open(await (await guided_csv.value).path()) as f:
            header,*rows=list(csv.reader(f))
        assert header[:7]==["Date","Food","Calories","Protein (g)","Carbs (g)","Fat (g)","Source"]
        assert ["2026-12-10","Turkey wrap","410","24","","0","AI estimate (reviewed)","Lunch","1"] in rows,rows

        # Voice input remains a deliberate one-shot local bridge. The food
        # words may open a written review, but never speak, autosave or join
        # a wake/dictated workout-feedback lane.
        await coach_ctx.add_init_script("""window.__nutritionNative=[]; window.__nutritionPhoneSpeech=[];
          window.RW_NATIVE={guidedCoach:true,platform:'ios'};
          window.ReactNativeWebView={postMessage:m=>__nutritionNative.push(JSON.parse(m))};
          if(window.speechSynthesis)window.speechSynthesis.speak=utterance=>__nutritionPhoneSpeech.push(utterance.text);
        """)
        await coach.goto(BASE+"/#train")
        await coach.reload()
        await coach.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await coach.get_by_role("button",name="Guided Coach options",exact=True).click()
        await coach.locator("#guideSpoken").check()
        await coach.locator("#guideEffort").uncheck()
        await coach.locator("#guideStart").click()
        check_in=coach.get_by_role("button",name="Voice check-in",exact=True)
        await expect(check_in).to_be_visible()
        status=coach.locator("#guidedStatus")
        rest_before=await coach.evaluate("()=>window.__rw.restEnd()")
        workout_before=await coach.evaluate("()=>RWDB.get('kv','active')")
        expected_voice_day=await food_rows("2026-12-10")
        assert rest_before==model["restEnd"] and workout_before==replacement
        assert not await coach.evaluate("()=>__nutritionNative.some(m=>m.type==='guidedListen')")

        async def voice_id():
            return await coach.evaluate("()=>__nutritionNative.findLast(m=>m.type==='guidedListen').id")

        async def emit_voice(intake_id, text):
            await coach.evaluate("""([id,text])=>{
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
            }""",[intake_id,text])

        voice_question="I just ate 1 saved portion of Turkey wrap for dinner today"
        await coach.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        wake_id=await voice_id()
        await emit_voice(wake_id,"I ate 1 saved portion of Turkey wrap for breakfast today")
        await expect(status).to_contain_text("Your diary hasn’t changed.")
        await expect(food_review).to_have_count(0)
        assert await food_rows("2026-12-10")==expected_voice_day

        await check_in.click()
        manual_id=await voice_id()
        assert manual_id!=wake_id
        await emit_voice(wake_id,voice_question)
        await expect(food_review).to_have_count(0)
        await emit_voice(manual_id,voice_question)
        await expect(food_review).to_be_visible()
        await expect(food_review).to_contain_text("Dec 10, 2026")
        await expect(food_review).to_contain_text("Dinner")
        await expect(typed).to_have_value("")
        assert await food_rows("2026-12-10")==expected_voice_day,"matched speech autosaved"
        await guided_type("yes")
        await expect(dialog.get_by_text("No food was logged by that reply. Use the food review buttons to confirm or cancel, or enter a new saved portion.",exact=True)).to_be_visible()
        assert await food_rows("2026-12-10")==expected_voice_day
        await log_food.click()
        await expect(dialog.get_by_text(re.compile(r"Logged 1 saved portion of Turkey wrap",re.I))).to_be_visible()
        voice_rows=await food_rows("2026-12-10")
        assert len(voice_rows)==len(expected_voice_day)+1,voice_rows
        voice_item=next(row for row in voice_rows if row.get("coachIntake",{}).get("meal")=="dinner")
        assert voice_item["cal"]==410 and voice_item["protein"]==24 and voice_item["fat"]==0 and "carbs" not in voice_item,voice_item
        await dialog.get_by_role("button",name="Done",exact=True).click()
        await coach.keyboard.press("Escape")
        await expect(dialog).to_have_count(0)
        await emit_voice(manual_id,voice_question)
        await expect(food_review).to_have_count(0)
        assert await food_rows("2026-12-10")==voice_rows,"replaying a consumed request changed the diary"

        # A second tab's save must become visible immediately to Guided Coach:
        # not from the Train page's loaded food cache or an OpenAI request.
        other_tab=await coach_ctx.new_page()
        await other_tab.goto(BASE+"/#fuel")
        await other_tab.wait_for_function("()=>typeof RWDB?.appendFoodEntry==='function'")
        await other_tab.evaluate("""()=>RWDB.appendFoodEntry('2026-12-10',{
          id:'side-tab-snack',name:'Private diary fixture marker',cal:90,protein:7,carbs:4,fat:0,
          src:'Open Food Facts (reviewed)'
        })""")
        await other_tab.close()
        await coach.bring_to_front()
        await check_in.click()
        await emit_voice(await voice_id(),"How much protein have I logged today?")
        await expect(status).to_contain_text("Recorded protein today: 55 g from 3 of 3 saved food entries.")
        await expect(status).not_to_contain_text("Private diary fixture marker")
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==workout_before
        assert await coach.evaluate("()=>window.__rw.restEnd()")==rest_before
        assert await coach.evaluate("()=>RWDB.get('kv','chat')")==original_chat

        await coach.get_by_role("button",name="Type check-in",exact=True).click()
        await guided_type("How many calories did I log today?")
        await expect(status).to_contain_text("Recorded calories today: 910 kcal from 3 of 3 saved food entries.")
        assert coach.url.endswith("/#train") and len(await food_rows("2026-12-10"))==3
        await coach.evaluate("""()=>{
          window.__originalDiaryRead=RWDB.get;
          RWDB.get=(store,key)=>store==='meals'&&key==='2026-12-10'
            ?Promise.reject(new Error('fixture diary read failure')):__originalDiaryRead(store,key);
        }""")
        await check_in.click()
        await emit_voice(await voice_id(),"Show my logged protein today")
        await expect(status).to_contain_text("I couldn’t read the saved food log.")
        await coach.evaluate("()=>{RWDB.get=__originalDiaryRead}")
        voice_rows=await food_rows("2026-12-10")

        await coach.get_by_role("button",name="How the set felt",exact=True).click()
        await coach.get_by_role("button",name="Answer by voice",exact=True).click()
        await expect(status).to_contain_text("Listening for your feedback")
        await emit_voice(await voice_id(),"I ate 1 saved portion of Turkey wrap for a snack today")
        await expect(food_review).to_have_count(0)
        assert await food_rows("2026-12-10")==voice_rows
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==workout_before
        assert await coach.evaluate("()=>window.__rw.restEnd()")==rest_before
        assert await coach.evaluate("()=>RWDB.get('kv','chat')")==original_chat
        assert await coach.evaluate("()=>!__nutritionPhoneSpeech.length&&!__nutritionNative.some(m=>m.type==='guidedCue')")
        assert not requests,requests
        await coach_ctx.close()
        await save_reusable_meal_from_exact_diary(browser)
        await jump_to_saved_diary_date(browser)
        await direct_train_typed_portion(browser)
        await correct_exact_manual_diary_entry(browser)
        await protect_reviewed_meal_outline(browser)
        await browser.close()
    print("PASS Chromium 390px: food amounts parse (1,200 kcal, negatives), calories from macros, carb/fat totals, delete undo, past-midnight logging goes to the new day, food CSV named BeyondRep, local dates, duplicate import, atomic rollback, and reviewed offline Coach portion intake")

asyncio.run(main())
