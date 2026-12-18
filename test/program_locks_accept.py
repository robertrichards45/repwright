"""Week-specific plan locks protect shared plan writes while workout logging still works."""
import asyncio
from datetime import datetime, timezone
import os

from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as playwright:
        browser=await playwright.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        context=await browser.new_context(viewport={"width":390,"height":844},timezone_id="America/New_York",service_workers="block")
        await context.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await context.new_page()
        await page.clock.set_fixed_time(datetime(2026,12,7,15,tzinfo=timezone.utc))
        await page.goto(BASE+"/#plan")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate("""async()=>{
          const bench={exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:3,reps:'8',rest:120};
          const curl={exId:'dumbbell-curl',ex:'Dumbbell curl',kind:'acc',sets:2,reps:'10',rest:60};
          const day={dow:1,name:'Press and curl',items:[bench,curl]};
          const nextDay={dow:2,name:'Tuesday curl',items:[curl,{...curl,reps:'15'}]};
          const blocks=[{name:'Base',weeks:[1,2],days:[day,nextDay]}];
          await RWDB.put('programs','lock-plan',{id:'lock-plan',name:'Lock fixture',weeksTotal:2,blocks,original:blocks,revisions:[]});
          await RWDB.put('sessions','saved-history',{id:'saved-history',name:'Logged workout',programId:'lock-plan',
            start:1765195200000,exercises:[],volumeLb:0,setCount:0,prs:[]});
          const state=window.__rw.state.S;
          await RWDB.put('kv','state',{...state,activeProgramId:'lock-plan',startDate:'2026-12-07',
            settings:{...state.settings,readinessCheckIn:false,coachAutoApply:false},
            profile:{...state.profile,equipment:['bb','rk','bn','db'],limits:[],avoid:''}});
        }""")
        await page.reload()
        card=page.locator(".plan-session").filter(has=page.get_by_role("heading",name="Press and curl",exact=True))
        await card.get_by_text("Plan locks",exact=True).click()
        await page.get_by_role("button",name="Lock exercise Barbell bench press",exact=True).click()
        await expect(page.get_by_text("Exercise locked for Week 1.",exact=True)).to_be_visible()
        original_session=await page.evaluate("()=>RWDB.get('sessions','saved-history')")
        tuesday=page.locator(".plan-session").filter(has=page.get_by_role("heading",name="Tuesday curl",exact=True))
        await tuesday.get_by_text("Plan locks",exact=True).click()
        await expect(tuesday.get_by_role("button",name="Lock exercise Dumbbell curl (1)",exact=True)).to_be_visible()
        await expect(tuesday.get_by_role("button",name="Lock exercise Dumbbell curl (2)",exact=True)).to_be_visible()

        await page.goto(BASE+"/#edit/1:1:week")
        await page.locator('input[data-ed="0"][data-k="reps"]').fill("9")
        await page.locator('[data-act="edSave"]').click()
        await expect(page.get_by_text("Barbell bench press is locked in Week 1.",exact=False)).to_be_visible()
        assert await page.evaluate("""async()=> (await RWDB.get('programs','lock-plan')).blocks[0].days[0].items[0].reps""")=="8"
        await page.locator('input[data-ed="0"][data-k="reps"]').fill("8")
        await page.locator('input[data-ed="1"][data-k="reps"]').fill("12")
        await page.locator('[data-act="edSave"]').click()
        await expect(page.get_by_text("Saved for week 1 only.",exact=False)).to_be_visible()

        await page.goto(BASE+"/#plan")
        await page.get_by_role("tab",name="Wk 2",exact=True).click()
        await card.get_by_text("Plan locks",exact=True).click()
        await page.get_by_role("button",name="Lock workout Press and curl",exact=True).click()
        await expect(page.get_by_text("Workout locked for Week 2.",exact=True)).to_be_visible()
        before=await page.evaluate("()=>RWDB.get('programs','lock-plan')")
        await page.goto(BASE+"/#coach")
        field=page.locator("#coachIn")
        await page.wait_for_function("()=>!!document.querySelector('#coachForm')?.onsubmit")
        await field.fill("Skip Monday next week")
        await field.press("Enter")
        answers=page.locator("#chat .msg.a")
        await expect(answers.last).to_contain_text("Rest day")
        await answers.last.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Press and curl is locked in Week 2")
        result=await page.evaluate("""async()=>{
          const program=window.__rw.state.PROGS['lock-plan'], expected=JSON.stringify(program);
          const blocks=structuredClone(program.blocks);
          blocks.find(block=>block.weeks.includes(2)).days[0].items=[];
          const change={...program,blocks};
          const allowed=await RWDB.compareAndPutProgram(program.id,expected,change);
          const stored=await RWDB.readCoachProgressionEvidence(), validUntil=Date.now()+60000;
          const feedbackAccepted=await RWDB.compareAndPutFeedbackProgram(program.id,expected,change,{key:stored.key,validUntil});
          const scheduledAccepted=await RWDB.compareAndPutScheduledProgram(program.id,expected,change,{startDate:stored.state.startDate,validUntil});
          let directAccepted=true, replacedByCreate=true;
          try{await RWDB.put('programs',program.id,change);}catch{directAccepted=false;}
          try{await RWDB.createSavedPlan(change);}catch{replacedByCreate=false;}
          return {allowed,feedbackAccepted,scheduledAccepted,directAccepted,replacedByCreate};
        }""")
        assert all(result[key] is False for key in
                   ("allowed","feedbackAccepted","scheduledAccepted","directAccepted","replacedByCreate")),result
        assert await page.evaluate("()=>RWDB.get('programs','lock-plan')")==before

        await page.goto(BASE+"/#plan")
        await page.get_by_role("tab",name="Wk 2",exact=True).click()
        await card.get_by_role("button",name="Start",exact=True).click()
        await expect(page).to_have_url(BASE+"/#train")
        await expect(page.locator('[data-act="finishW"]').first).to_be_visible()
        active=await page.evaluate("()=>RWDB.get('kv','active')")
        assert active and active["wk"]==2 and len(active["exercises"])==2,active
        await page.goto(BASE+"/#plan")
        await expect(page.get_by_role("button",name="Unlock workout Press and curl",exact=True)).to_be_visible()
        await page.get_by_role("button",name="Unlock workout Press and curl",exact=True).click()
        await expect(page.get_by_text("Workout unlocked for Week 2.",exact=True)).to_be_visible()
        assert await page.evaluate("()=>RWDB.get('sessions','saved-history')")==original_session
        assert await page.evaluate("()=>RWDB.get('kv','active')")==active
        await browser.close()
    print("PASS Program Locks: shared write guard, exercise-level isolation, workout start, and history preservation")

asyncio.run(main())
