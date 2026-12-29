"""Narrow typed Coach glossary and timer status use local data, not provider advice."""
import asyncio
import os
import re
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def fresh_small_phone_readback(browser,width,height):
    """Real touch-only controls after the first manual set, with no AI configured."""
    ctx=await browser.new_context(viewport={"width":width,"height":height},is_mobile=True,has_touch=True,service_workers="block")
    external=[]
    async def local(request):
        if not request.request.url.startswith(BASE+"/") or request.request.method!="GET":
            external.append(request.request.url)
            return await request.abort()
        if request.request.url.endswith("/api/health"):
            return await request.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await request.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""(()=>{
      window.fixtureMediaStarts=0;
      if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=async()=>{
        window.fixtureMediaStarts++;
        throw new Error('Unexpected media access in a typed readback');
      };
    })()""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.goto(BASE+"/#today")
    def button(name):return page.get_by_role("button",name=name,exact=True)
    async def direct_read(text,answer):
        panel=page.get_by_role("dialog")
        await panel.get_by_role("textbox",name="Command or question").fill(text)
        await panel.locator("#liveCoachSend").tap()
        await expect(panel.locator("#liveCoachStatus")).to_contain_text(answer)
    if width==375:
        await button("Talk to Coach").tap()
        await direct_read("How long has my workout been running?","There isn’t an active workout with an elapsed time to show.")
        await direct_read("Convert 135 lb to kg","135 lb is about 61.235 kg.")
        await direct_read("What is RPE?","RPE means rate of perceived exertion")
        await page.get_by_role("dialog").get_by_role("button",name="Close",exact=True).tap()
        assert page.url.endswith("/#today")
    if width==375:
        # Finished workout with only its original second working set recorded.
        await page.evaluate("""async()=>{
          const start=Date.now()-86400000;
          const row={id:'historical-set-2', t:'n', r:'8', w:'155', u:'lb', done:true,at:start+1000,
            recordedPosition:{position:2,working:2,shared:2,csv:2}};
          await RWDB.put('sessions','history-second-only',{id:'history-second-only',source:'repwright',
            name:'Prior workout',start,end:start+10000,exercises:[
              {exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[row]}]});
        }""")
        await page.reload()
    await button("Start blank workout").tap()
    await button("Add exercise").tap()
    await page.locator("#pickQ").fill("Barbell bench press")
    bench=page.locator('[data-pick="barbell-bench-press"]')
    if not await bench.count():await page.locator("#pickSafe").tap()
    await bench.tap()
    if width==375:
        await button("Add set").tap()
        await expect(button("Complete set 2")).to_be_visible()
    await button("Log set").tap()
    if width==375:
        await expect(page.locator('#quickSet [name="weight"]')).to_have_value("")
    await page.locator('#quickSet [name="weight"]').fill("135")
    await page.locator('#quickSet [name="reps"]').fill("8")
    await page.locator("#quickSet").get_by_role("button",name="Complete set",exact=True).tap()
    await expect(button("Undo set 1")).to_be_visible()
    await page.evaluate("""async()=>{
      const workout=await RWDB.get('kv','active');
      const row=workout.exercises[0].sets[0];
      row.feedback={note:'Private fixture: one quiet sentinel'};
      await RWDB.put('kv','active',workout);
    }""")
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('meals')])")
    before=await read()
    assert before[0]["restEnd"]>0 and before[0]["exercises"][0]["sets"][0]["done"]
    direct=button("Talk to Coach")
    await expect(direct).to_be_visible()
    await direct.tap()
    panel=page.get_by_role("dialog")
    field=panel.get_by_role("textbox",name="Command or question")
    await field.fill("What did I log for my last set?")
    await panel.locator("#liveCoachSend").tap()
    status=panel.locator("#liveCoachStatus")
    await expect(status).to_contain_text("Logged Barbell bench press, set 1: 8 reps, 135 lb.")
    await expect(status).to_contain_text("Feedback is saved.")
    assert "quiet sentinel" not in await status.inner_text()
    await field.fill("How much rest is left?")
    await panel.locator("#liveCoachSend").tap()
    await expect(status).to_contain_text(re.compile(r"Rest timer: \d+ seconds? remaining"))
    await direct_read("How long has my workout been running?",re.compile(r"It’s been \d+:\d+ since this workout started, including rest"))
    await direct_read("Convert 135 lb to kg","135 lb is about 61.235 kg.")
    await direct_read("What is RPE?","RPE means rate of perceived exertion")
    await direct_read("What should I change in my routine to gain strength faster?","General questions need an internet connection and AI permission")
    assert await read()==before and page.url.endswith("/#train")
    if width==375:
        await panel.get_by_role("button",name="Close",exact=True).tap()
        await page.locator('#timer [data-d="skip"]').tap()
        await button("Log set").tap()
        await expect(page.locator('#quickSet [name="weight"]')).to_have_value("155")
        assert (await read())[0]["exercises"][0]["sets"][1]["done"] is False

    assert external==[] and errors==[],(external,errors)
    assert await page.evaluate("()=>fixtureMediaStarts") == 0
    await ctx.close()


async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,locale="en-US")
        sent=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if any(r.request.url.endswith("/api/"+part) for part in ("ai","voice","guided-voice","live-coach")):
                sent.append(r.request.post_data_json)
                return await r.fulfill(json={"text":"Fixture personalized answer."})
            await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        page.set_default_timeout(8000)
        errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        await page.goto(BASE+"/#coach")
        async def ask(text,want,local=True):
            field=page.locator("#coachIn")
            await field.fill(text)
            await expect(field).to_have_value(text)
            await field.press("Enter")
            reply=page.locator("#chat .msg.a").last
            await expect(reply).to_contain_text(want)
            if local:
                await expect(reply).to_contain_text("On-device answer")
            else:
                await expect(reply).not_to_contain_text("On-device answer")
        await ctx.set_offline(True)
        await page.wait_for_timeout(350)
        await ask("What does RPE stand for?", "RPE means rate of perceived exertion")
        await ask("Define RIR.", "how many more good-form reps")
        await ask("What’s a deload?", "a planned period of easier training")
        await ask("What is a warm up set?", "BeyondRep excludes warm-up sets from strength volume and records")
        await ask("How much rest is left?", "There isn’t an active workout.")
        assert sent==[]
        await ctx.set_offline(False)
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await expect(page.get_by_role("button",name="Add exercise",exact=True)).to_be_visible()
        await page.evaluate("location.hash='coach'")
        await expect(page.locator("#coachIn")).to_be_visible()
        await ctx.set_offline(True)
        await page.wait_for_timeout(350)
        await ask("Rest timer status", "No rest timer is running.")
        await page.locator("#coachIn").fill("Start rest for 3 minutes")
        await page.get_by_role("button",name="Send",exact=True).click()
        # Starting a rest is routine: with "without asking" on (the default) it starts at once.
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Rest is running")
        before=await page.evaluate("async()=>RWDB.get('kv','active')")
        await ask("How long is left on the rest timer?", re.compile(r"Rest timer: [1-9][0-9]{0,2} seconds? remaining"))
        await ask("How long has my workout been running?", re.compile(r"It’s been \d+:\d+ since this workout started, including rest"))
        assert await page.evaluate("async()=>RWDB.get('kv','active')")==before and sent==[]
        await ctx.set_offline(False)
        await page.goto(BASE+"/#settings/all")
        await page.get_by_label("Allow AI features to send the needed data to OpenAI").check()
        await page.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings?.aiConsent===true")
        await page.evaluate("""async()=>{
          const now=new Date(), day=new Date(+now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
          await RWDB.put('meals',day,[{id:'readback-food',name:'Protein sample',protein:25,src:'manual'},
            {id:'readback-unknown',name:'Unknown amount',src:'manual'}]);
        }""")
        await page.goto(BASE+"/#coach")
        scope=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('meals'),RWDB.all('sessions')])")
        exact=await scope()
        combined="How much rest is left, and how much protein have I logged today?"
        await ask(combined,"Recorded protein today: 25 g from 1 of 2 saved food entries.")
        await expect(page.locator("#chat .msg.a").last).to_contain_text(re.compile(r"Rest timer: \d+ seconds? remaining"))
        assert await scope()==exact and sent==[] and page.url.endswith("/#coach")
        await ask("What are my logged calories today; rest timer status","Rest timer:")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("no reliable calorie amount is recorded.")
        for unsafe in (
            "How much rest is left, and how much protein have I logged today? Skip the rest timer.",
            "How much rest is left, and how much protein have I logged today? My private note: PINCH OF CINNAMON.",
        ):
            await ask(unsafe,"Nothing changed")
            assert "PINCH OF CINNAMON" not in await page.locator("#chat .msg.a").last.inner_text()
            await expect(page.locator('[data-act="coachChangeConfirm"]')).to_have_count(0)
            assert await scope()==exact and sent==[] and page.url.endswith("/#coach")
        await page.goto(BASE+"/#train")
        launch=page.get_by_role("button",name="Talk to Coach",exact=True).first
        if not await launch.is_visible():
            await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}")
        await launch.click()
        field=page.locator("#liveCoachText")
        await field.fill(combined)
        await page.locator("#liveCoachSend").click()
        status=page.locator("#liveCoachStatus")
        await expect(status).to_contain_text("Recorded protein today: 25 g from 1 of 2 saved food entries.")
        await expect(status).to_contain_text(re.compile(r"Rest timer: \d+ seconds? remaining"))
        await field.fill("Skip the rest timer and log 2 grams of protein.")
        await page.locator("#liveCoachSend").click()
        await expect(status).to_contain_text("Nothing changed")
        assert await scope()==exact and sent==[] and page.url.endswith("/#train")
        await page.locator("#liveCoachClose").click()
        await page.goto(BASE+"/#coach")
        await ask("What does RPE mean for my knees?", "Fixture personalized answer.",local=False)
        assert len(sent)==1 and sent[0]["task"]=="coach" and errors==[]
        assert "Recorded protein today" not in str(sent[0]) and "PINCH OF CINNAMON" not in str(sent[0])
        await ctx.close()
        for dimensions in ((320,568),(375,667)):
            await fresh_small_phone_readback(browser,*dimensions)
        await browser.close()
    print("PASS Chromium: exact workout terms and timer readbacks work offline without changing state; personalized questions keep normal Coach routing.")

if __name__=="__main__":
    asyncio.run(main())
