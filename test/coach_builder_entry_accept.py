"""An explicit typed Coach plan request opens an editable draft without an AI call."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        requests=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):return await r.abort()
            requests.append(r.request.url)
            return await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page();errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#coach")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await ctx.set_offline(True);await page.reload()
        await page.get_by_role("textbox",name="Message").fill("Build me a workout plan for strength, 4 days per week, 40 minutes. I don't like full body workouts.")
        await page.get_by_role("button",name="Send",exact=True).click()
        d=page.get_by_role("dialog",name="Draft a new workout plan")
        await expect(d.get_by_label("Primary goal")).to_have_value("strength")
        await expect(d.get_by_label("Sessions per week")).to_have_value("4")
        await expect(d.get_by_label("Minutes per session")).to_have_value("40")
        await d.get_by_role("button",name="Open plan builder").click()
        banner=page.get_by_role("region",name="Coach plan setup")
        await expect(banner).to_contain_text("4 sessions per week")
        await expect(page.locator("#rwBuildDays")).not_to_have_value("4")
        await banner.get_by_role("button",name="Use draft settings").click()
        await expect(page.locator("#rwBuildGoal")).to_have_value("strength")
        await expect(page.locator("#rwBuildDays")).to_have_value("4")
        await expect(page.locator("#rwBuildMinutes")).to_have_value("40")
        await expect(page.locator("#rwBuildSplit")).to_have_value("focusedAuto")
        await page.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await page.locator('.builder-build [data-premium="buildRules"]').first.click()
        await expect(page.locator(".builder-split-summary")).to_contain_text("Upper / lower")
        assert not await page.locator(".builder-session-title",has_text="Full body").count()
        assert await page.evaluate("()=>RWDB.all('programs')")==[]
        await page.evaluate("""async()=>{
          const sample=RW.makeStarterProgram(),day=sample.blocks[0].days.find(d=>d.items.some(i=>i.ex==='Barbell bench press'));
          const base={...sample,id:'coach-fixture-plan',name:'Fixture program',weeksTotal:1,revisions:[],
            blocks:[{...sample.blocks[0],weeks:[1],days:[{...day,dow:1,name:'Monday fixture'}]}]};
          const st=(await RWDB.get('kv','state'))||window.__rw.state.S;
          await RWDB.put('programs',base.id,base);
          await RWDB.put('kv','state',{...st,activeProgramId:base.id});
        }""")
        await page.goto(BASE+"/#coach");await page.reload()
        await page.get_by_role("textbox",name="Message").fill("Move my Monday workout to Friday in my saved plan")
        await page.get_by_role("button",name="Send",exact=True).click()
        review=page.get_by_role("dialog",name="Review a saved plan change")
        await expect(review).to_contain_text("Monday fixture")
        get=lambda:page.evaluate("()=>RWDB.get('programs','coach-fixture-plan')")
        assert (await get())["blocks"][0]["days"][0]["dow"]==1
        await review.get_by_role("button",name="Review in Plan editor").click()
        await expect(page.get_by_label("Day of week")).to_have_value("5")
        assert (await get())["blocks"][0]["days"][0]["dow"]==1
        await page.get_by_role("button",name="Save changes").click()
        await expect(page.locator(".toast")).to_contain_text("Saved")
        assert (await get())["blocks"][0]["days"][0]["dow"]==5
        assert (await get())["revisions"][0]["blocks"][0]["days"][0]["dow"]==1
        await page.goto(BASE+"/#coach")
        m=page.get_by_role("textbox",name="Message")
        send=page.get_by_role("button",name="Send",exact=True)
        await m.fill("Set my warm-up to 16 minutes for Friday in my saved plan")
        await send.click()
        await expect(page.locator(".toast")).to_contain_text("whole number from 1 to 15")
        assert "phaseTargets" not in (await get())["blocks"][0]["days"][0]
        await m.fill("Set my warm-up to 7 minutes for Friday in my saved plan")
        await send.click()
        phase=page.get_by_role("dialog",name="Review a phase target change")
        await expect(phase).to_contain_text("Warm-up: no target → 7 min")
        await phase.get_by_role("button",name="Cancel").click()
        assert "phaseTargets" not in (await get())["blocks"][0]["days"][0]
        await m.fill("Set my warm-up to 7 minutes for Friday in my saved plan")
        await send.click()
        await phase.get_by_role("button",name="Review in Plan editor").click()
        await expect(page.get_by_label("Warm-up target minutes")).to_have_value("7")
        assert "phaseTargets" not in (await get())["blocks"][0]["days"][0]
        await page.get_by_role("button",name="Save changes").click()
        await expect(page.locator(".toast")).to_contain_text("Saved")
        assert (await get())["blocks"][0]["days"][0]["phaseTargets"]["warmup"]==7
        await page.goto(BASE+"/#coach")
        await m.fill("Clear my warm-up target for Friday in my saved plan")
        await send.click()
        await expect(phase).to_contain_text("Warm-up: 7 min → no target")
        await phase.get_by_role("button",name="Review in Plan editor").click()
        await expect(page.get_by_label("Warm-up target minutes")).to_have_value("")
        await page.evaluate("""async()=>{const p=await RWDB.get('programs','coach-fixture-plan');
          await RWDB.put('programs',p.id,{...p,name:'Newer name from a second tab'});}""")
        await page.get_by_role("button",name="Save changes").click()
        await expect(page.locator(".toast")).to_contain_text("changed in another tab")
        assert (await get())["blocks"][0]["days"][0]["phaseTargets"]["warmup"]==7
        assert not await page.evaluate("()=>RWDB.get('kv','active')")
        await page.goto(BASE+"/#coach"); await page.reload()
        pre=(await get())["blocks"][0]["days"][0]["items"]
        idx=next(i for i,item in enumerate(pre) if item["ex"]=="Barbell bench press")
        await m.fill("Reduce Barbell bench press to 6 sets on Friday in my saved plan")
        await send.click()
        await expect(page.locator(".toast")).to_contain_text("Choose fewer sets")
        assert (await get())["blocks"][0]["days"][0]["items"]==pre
        await m.fill("Reduce Barbell bench press to 2 sets on Friday in my saved plan")
        await send.click()
        volume=page.get_by_role("dialog",name="Review fewer planned sets")
        await expect(volume).to_contain_text("4 sets → 2 sets")
        await volume.get_by_role("button",name="Review in Plan editor").click()
        await expect(page.locator(f'[data-ed="{idx}"][data-k="sets"]')).to_have_value("2")
        assert (await get())["blocks"][0]["days"][0]["items"]==pre
        await page.get_by_role("button",name="Save changes").click()
        await expect(page.locator(".toast")).to_contain_text("Saved")
        after=(await get())["blocks"][0]["days"][0]
        assert after["items"]==[dict(item,sets=2) if i==idx else item for i,item in enumerate(pre)]
        assert after["phaseTargets"]["warmup"]==7 and not await page.evaluate("()=>RWDB.get('kv','active')")
        # A natural request can target a whole workout or a single section.
        # Neither request changes a different day or a later week.
        tomorrow_dow = await page.evaluate("""async()=>{
          const tomorrow=new Date(); tomorrow.setDate(tomorrow.getDate()+1);
          const dow=tomorrow.getDay();
          const p=await RWDB.get('programs','coach-fixture-plan');
          const bench=p.blocks[0].days[0].items.find(i=>i.ex==='Barbell bench press');
          const main={...bench,kind:'main',sets:4,rest:90};
          const accessory={...bench,kind:'acc',sets:8,rest:180};
          const day={dow,name:'Upper day',items:[main,accessory],phaseTargets:{version:1,warmup:5,cooldown:4}};
          const monday=new Date(tomorrow); monday.setDate(monday.getDate()-((dow+6)%7));
          const weekStart=new Date(+monday-monday.getTimezoneOffset()*60000).toISOString().slice(0,10);
          const other={...day,dow:(dow+1)%7,name:'Other day'};
          await RWDB.put('programs',p.id,{...p,weeksTotal:2,blocks:[{name:'Base',weeks:[1,2],days:[day,other]}]});
          const st=await RWDB.get('kv','state');
          await RWDB.put('kv','state',{...st,startDate:weekStart,dayOverrides:{}});
          return dow;
        }""")
        await page.goto(BASE+"/#coach"); await page.reload()
        async def say(text):
            await m.fill(text)
            await send.click()
        def workout(program, week, dow):
            return next(d for b in program["blocks"] if week in b["weeks"] for d in b["days"] if d["dow"]==dow)
        before = await get()
        await say("Could you make the warm-up block about 8 minutes?")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Which workout should I change?")
        await say("Just tomorrow")
        await expect(page.locator(".cc-card").last).to_contain_text("Warm-up")
        assert await get()==before
        await page.locator(".cc-card").last.get_by_role("button",name="Save to my plan",exact=True).click()
        await expect(page.locator(".cc-card").last).to_contain_text("Saved")
        after_section = await get()
        first = workout(after_section,1,tomorrow_dow)
        assert first["phaseTargets"]["warmup"]==8 and first["phaseTargets"]["cooldown"]==4
        assert first["items"]==workout(before,1,tomorrow_dow)["items"]
        assert workout(after_section,2,tomorrow_dow)==workout(before,2,tomorrow_dow)
        assert workout(after_section,1,(tomorrow_dow+1)%7)==workout(before,1,(tomorrow_dow+1)%7)
        await say("Can you fit tomorrow's whole workout into half an hour?")
        await expect(page.locator(".cc-card").last).to_contain_text("Fit Upper day into about 30 minutes")
        assert await get()==after_section
        await page.locator(".cc-card").last.get_by_role("button",name="Save to my plan",exact=True).click()
        await expect(page.locator(".cc-card").last).to_contain_text("Saved")
        after_workout = await get()
        changed = workout(after_workout,1,tomorrow_dow)
        assert changed["items"][0]==first["items"][0] and changed["items"]!=first["items"]
        assert changed["phaseTargets"]==first["phaseTargets"]
        assert await page.evaluate("day=>RWCoachActions.estimateDayMinutes(day)",changed)<=30
        assert workout(after_workout,2,tomorrow_dow)==workout(after_section,2,tomorrow_dow)
        await say("Can you fit tomorrow's whole workout into 15 minutes?")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("still takes about")
        assert await get()==after_workout
        await say("Can you shorten tomorrow's cool-down a bit?")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("How many minutes should the cool-down be?")
        await say("Three minutes")
        await expect(page.locator(".cc-card").last).to_contain_text("Cool-down")
        assert await get()==after_workout
        await page.locator(".cc-card").last.get_by_role("button",name="Cancel",exact=True).click()
        await expect(page.locator(".cc-card").last).to_contain_text("Cancelled")
        assert await get()==after_workout
        await page.clock.set_fixed_time("2026-12-08T12:00:00Z")
        await page.evaluate("""async()=>{
          const p=await RWDB.get('programs','coach-fixture-plan');
          const fixture=p.blocks[0].days.find(d=>d.name==='Upper day');
          const main={...fixture.items[0],kind:'main',sets:4,rest:90};
          const accessory={...main,kind:'acc',sets:8,rest:180};
          const days=[1,3,5].map(dow=>({dow,name:({1:'Monday strength',3:'Wednesday strength',5:'Friday strength'})[dow],
            items:[main,accessory],phaseTargets:{version:1,warmup:5,cooldown:4}}));
          await RWDB.put('programs',p.id,{...p,weeksTotal:4,blocks:[{name:'Base',weeks:[1,2,3,4],days}]});
          const st=await RWDB.get('kv','state');
          await RWDB.put('kv','state',{...st,startDate:'2026-12-07',dayOverrides:{}});
        }""")
        await page.reload()
        before_batch = await get()
        await say("Set the warm-up to eight minutes on Monday and Wednesday next week")
        batch = page.locator(".cc-card").last
        await expect(batch).to_contain_text("Selected dates only")
        await expect(batch).to_contain_text("Monday strength")
        await expect(batch).to_contain_text("Wednesday strength")
        assert await get()==before_batch
        await batch.get_by_role("button",name="Save to my plan",exact=True).click()
        await expect(batch).to_contain_text("Saved")
        batch_sections = await get()
        for dow in (1,3):
            actual=workout(batch_sections,2,dow)
            prior=workout(before_batch,2,dow)
            assert actual=={**prior,"phaseTargets":{**prior["phaseTargets"],"warmup":8}}
            assert workout(batch_sections,3,dow)==workout(before_batch,3,dow)
        assert workout(batch_sections,2,5)==workout(before_batch,2,5)
        await say("Set the cool-down to 6 minutes on Monday and Thursday next week")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Nothing changed.")
        assert await get()==batch_sections
        await say("Can you fit my Monday and Wednesday workouts into half an hour next week?")
        await expect(batch).to_contain_text("Fit 2 workouts into about 30 minutes each")
        assert await get()==batch_sections
        await batch.get_by_role("button",name="Save to my plan",exact=True).click()
        await expect(batch).to_contain_text("Saved")
        after_batch = await get()
        for dow in (1,3):
            actual=workout(after_batch,2,dow)
            prior=workout(batch_sections,2,dow)
            assert actual["items"][0]==prior["items"][0]
            assert actual["items"]!=prior["items"]
            assert actual["phaseTargets"]==prior["phaseTargets"]
            assert await page.evaluate("day=>RWCoachActions.estimateDayMinutes(day)",actual)<=30
        assert workout(after_batch,2,5)==workout(batch_sections,2,5)
        assert not any("/api/ai" in v for v in requests)
        assert not errors,errors
        await b.close()
    print("PASS Chromium: typed plan creation, rescheduling, and scoped workout and section changes work offline with review")

if __name__=="__main__":
    asyncio.run(main())
