"""An athlete can repair missed check-in notes in History without changing the recorded set."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
        posts = []
        async def route(r):
            if not r.request.url.startswith(BASE + "/"):
                return await r.abort()
            if r.request.method == "POST":
                posts.append(r.request.url)
                return await r.abort()
            return await r.continue_()
        await ctx.route("**/*",route)
        page = await ctx.new_page()
        errors = []
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE)
        await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
        await page.evaluate("""async () => {
          const now=Date.now()-60000;
          await RWDB.put('sessions','repair',{id:'repair',name:'Past session',source:'repwright',
            start:now,end:now+32000,setCount:2,volumeLb:2025,prs:[],
            coachReview:{status:"ready",summary:"Prior saved review."},exercises:[{uid:'bench',
              name:'Bench press',kind:'strength',sets:[{id:'one',t:'n',r:'8',w:'135',u:'lb',done:true},
              {id:'two',t:'n',r:'7',w:'135',u:'lb',done:true}]}]});
        }""")
        await page.goto(BASE + "/#session/repair")
        await page.reload()
        await expect(page.get_by_role("heading",name="Past session")).to_be_visible()
        await page.get_by_text("Log or edit set feedback",exact=True).click()
        edit = page.get_by_role("button",name="Bench press, set 2 feedback")
        await edit.click()
        await expect(page.get_by_role("heading",name="Bench press · Set 2 feedback")).to_be_visible()
        await page.locator("#exerciseFeedbackForm textarea").fill("Too hard after rep six; missed voice check-in")
        await page.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(page.locator("[data-set-feedback]")).to_contain_text("missed voice check-in")
        baseline = await page.evaluate("() => RWDB.get('sessions','repair')")
        assert baseline["exercises"][0]["sets"][1]["feedback"]["effort"] == "hard"
        assert baseline["exercises"][0]["sets"][1]["r"] == "7" and baseline["volumeLb"] == 2025
        assert not baseline["exercises"][0]["sets"][0].get("feedback")
        assert baseline["coachReview"] == {"status":"stale","summary":"Prior saved review."}
        await page.get_by_text("Previous AI review, before the workout log was edited",exact=True).click()
        await expect(page.get_by_text("Prior saved review.",exact=True)).to_be_visible()

        # A stale editor cannot overwrite a workout changed by another tab.
        await page.get_by_text("Log or edit set feedback",exact=True).click()
        await edit.click()
        await page.evaluate("""async () => {
          const w=await RWDB.get('sessions','repair');w.exercises[0].sets[0].r='9';
          await RWDB.put('sessions','repair',w);
        }""")
        await page.locator("#exerciseFeedbackForm textarea").fill("This stale draft must not replace the note")
        await page.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(page.get_by_text("The set changed. Your feedback wasn’t saved.",exact=True)).to_be_visible()
        saved = await page.evaluate("() => RWDB.get('sessions','repair')")
        assert saved["exercises"][0]["sets"][0]["r"] == "9"
        assert saved["exercises"][0]["sets"][1]["feedback"] == baseline["exercises"][0]["sets"][1]["feedback"]
        await page.locator("#sheet").get_by_role("button",name="Cancel",exact=True).click()
        await page.evaluate("""async()=>{
          const now=Date.now();
          const seed=(id,days,w,r,extra={})=>{
            const start=now-days*86400000;
            return {id,name:id,source:'repwright',start,end:start+60000,setCount:1,volumeLb:w*r,prs:[],
              exercises:[{uid:id+'-ex',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
                sets:[{id:id+'-set',t:'n',w:String(w),r:String(r),u:'lb',done:true,at:start+5000}]}],...extra};
          };
          await RWDB.put('sessions','set-reference',seed('set-reference',3,100,8));
          await RWDB.put('sessions','set-correct',seed('set-correct',2,120,8,{workoutNote:'Original note',
            prs:[{exId:'barbell-bench-press',name:'Barbell bench press',type:'load',text:'Old record'}],
            coachReview:{status:'ready',summary:'Review before correction'}}));
          await RWDB.put('sessions','set-later',seed('set-later',1,115,8,{workoutNote:'Later note'}));
          await RWDB.put('kv','active',{id:'unrelated-active',name:'Unrelated active workout',start:now,exercises:[],swaps:[]});
        }""")
        await page.goto(BASE+"/#session/set-correct")
        await page.reload()
        async def enter_correction():
            await page.get_by_text("Correct logged weight or reps",exact=True).click()
            await page.get_by_role("button",name="Correct Barbell bench press, set 1",exact=True).click()
            await page.get_by_label("Recorded weight (lb)",exact=True).fill("100")
            await page.get_by_label("Recorded reps",exact=True).fill("7")
        await enter_correction()
        await page.evaluate("""async()=>{
          const stored=await RWDB.get('sessions','set-correct');
          stored.workoutNote='Newer note to keep';await RWDB.put('sessions',stored.id,stored);
        }""")
        await page.get_by_role("button",name="Save corrected set",exact=True).click()
        await expect(page.get_by_text("This workout changed. Reopen History before making your correction.",exact=True)).to_be_visible()
        assert (await page.evaluate("()=>RWDB.get('sessions','set-correct')"))["volumeLb"]==960
        await page.reload()
        await enter_correction()
        await page.get_by_role("button",name="Save corrected set",exact=True).click()
        await expect(page.get_by_text("Corrected set saved.",exact=True)).to_be_visible()
        corrected,later,active=await page.evaluate("""async()=>[await RWDB.get('sessions','set-correct'),
          await RWDB.get('sessions','set-later'),await RWDB.get('kv','active')]""")
        assert corrected["volumeLb"]==700 and corrected["setCount"]==1 and corrected["prs"]==[]
        assert corrected["workoutNote"]=="Newer note to keep" and corrected["coachReview"]["status"]=="stale"
        assert (corrected["exercises"][0]["sets"][0]["w"],corrected["exercises"][0]["sets"][0]["r"])==("100","7")
        assert later["workoutNote"]=="Later note" and later["volumeLb"]==920
        assert "115 lb × 8" in later["prs"][0]["text"] and "previous best 100 lb" in later["prs"][0]["text"]
        assert active["id"]=="unrelated-active"
        await page.add_init_script("""window.RW_NATIVE={heartRateImport:true};window.healthMessages=[];
          window.ReactNativeWebView={postMessage:x=>healthMessages.push(JSON.parse(x))};""")
        await page.evaluate("""async()=>{
          const start=Date.now()-1800000;
          await RWDB.put('sessions','health-correct',{id:'health-correct',name:'Test run',source:'repwright',start,
            end:start+120000,setCount:1,volumeLb:0,prs:[],exercises:[{uid:'bike',name:'Spin bike',exId:'spin-bike-intervals',
              kind:'cardio',sets:[{id:'bike-first',t:'n',done:true,min:'2',at:start+120000}]}]});
        }""")
        await page.goto(BASE+"/#session/health-correct")
        await page.reload()
        import_hr=page.get_by_role("button",name="Import Apple Watch heart rate",exact=True)
        await import_hr.click()
        await page.evaluate("""async()=>{
          const row=await RWDB.get('sessions','health-correct');
          row.workoutNote='Newer Apple Health workout note';
          await RWDB.put('sessions',row.id,row);
          const request=healthMessages.findLast(item=>item.type==='importHeartRate');
          dispatchEvent(new CustomEvent('rw-heart-rate',{detail:{id:request.id,bpm:142}}));
        }""")
        await expect(page.get_by_text("This workout changed. Reopen it before importing heart rate.",exact=True)).to_be_visible()
        stale=await page.evaluate("()=>RWDB.get('sessions','health-correct')")
        assert stale["workoutNote"]=="Newer Apple Health workout note" and not stale["exercises"][0]["sets"][0].get("hr")
        await page.reload()
        await import_hr.click()
        await page.evaluate("""()=>{
          const request=healthMessages.findLast(item=>item.type==='importHeartRate');
          dispatchEvent(new CustomEvent('rw-heart-rate',{detail:{id:request.id,bpm:142}}));
        }""")
        await expect(page.get_by_text("Avg. heart rate 142 bpm (Apple Health)",exact=False)).to_be_visible()
        measured=await page.evaluate("()=>RWDB.get('sessions','health-correct')")
        assert measured["workoutNote"]=="Newer Apple Health workout note"
        assert measured["exercises"][0]["sets"][0]["hrSource"]=="health"
        async def edit_bpm():
            await page.get_by_text("Log or edit cardio heart rate",exact=True).click()
            await page.get_by_role("button",name="Edit heart rate for Spin bike, set 1",exact=True).click()
        await edit_bpm()
        bpm=page.get_by_label("Average heart rate (bpm)",exact=True)
        await expect(bpm).to_have_value("142")
        save=page.get_by_role("button",name="Save heart rate",exact=True)
        await bpm.fill("301")
        await save.click()
        await expect(page.get_by_text("Enter a recorded average from 1 to 300 bpm.",exact=True)).to_be_visible()
        await bpm.fill("151")
        await page.evaluate("""async()=>{
          const row=await RWDB.get('sessions','health-correct');row.workoutNote='Concurrent cardio note';
          row.exercises[0].sets[0].dist='2.4';await RWDB.put('sessions',row.id,row);
        }""")
        await save.click()
        await expect(page.get_by_text("This workout changed. Reopen History before saving heart rate.",exact=True)).to_be_visible()
        await page.reload()
        await edit_bpm()
        await bpm.fill("151")
        await save.click()
        await expect(page.get_by_text("Avg. heart rate 151 bpm (entered)",exact=False)).to_be_visible()
        await expect(page.get_by_text("Saved 151 bpm in History.",exact=True)).to_be_visible()
        fixed=await page.evaluate("()=>RWDB.get('sessions','health-correct')")
        assert fixed["workoutNote"]=="Concurrent cardio note"
        assert fixed["exercises"][0]["sets"][0]["dist"]=="2.4" and fixed["exercises"][0]["sets"][0]["min"]=="2"
        assert fixed["exercises"][0]["sets"][0]["hr"]=="151" and "hrSource" not in fixed["exercises"][0]["sets"][0]
        await page.reload()
        await expect(page.get_by_text("Avg. heart rate 151 bpm (entered)",exact=False)).to_be_visible()
        await page.evaluate("""async()=>{
          const t=Date.now()-3600000;
          await RWDB.put('sessions','rir-history',{id:'rir-history',name:'Private rating fixture',
            source:'repwright',start:t,end:t+180000,workoutNote:'Private workout note',
            setCount:2,volumeLb:2025,prs:[],coachReview:{status:'ready',summary:'Prior unchanged Coach review'},
            exercises:[{uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[
              {id:'a',t:'n',done:true,at:t+30000,w:'135',r:'8',u:'lb',rir:3},
              {id:'b',t:'n',done:true,at:t+60000,w:'135',r:'7',u:'lb',rpe:'8',
                feedback:{effort:'hard',note:'Private existing set note'}}]}]});
        }""")
        await page.goto(BASE+"/#session/rir-history")
        await page.reload()
        read_rir=lambda:page.evaluate("()=>RWDB.get('sessions','rir-history')")
        unaffected=lambda:page.evaluate("async()=>[await RWDB.get('kv','active'),(await RWDB.all('sessions')).filter(([k])=>k!=='rir-history')]")
        initial=await read_rir()
        siblings=await unaffected()
        opening=page.get_by_role("button",name="Barbell bench press, set 2 reps in reserve",exact=True)
        modal=page.get_by_role("dialog",name="Edit reps in reserve")
        rating=modal.get_by_role("combobox",name="Reps in reserve",exact=True)
        save_rating=modal.get_by_role("button",name="Save rating",exact=True)
        async def edit_rir():
            await expect(page.get_by_role("heading",name="Private rating fixture")).to_be_visible()
            if not await opening.is_visible():
                await page.get_by_text("Log or edit set feedback",exact=True).click()
            await opening.click()
            await expect(modal).to_be_visible()
        await edit_rir()
        await expect(rating).to_have_value("none")
        await rating.select_option("0")
        assert await read_rir()==initial
        await modal.get_by_role("button",name="Cancel",exact=True).click()
        await expect(modal).not_to_be_visible()
        assert await read_rir()==initial
        await edit_rir()
        await rating.select_option("0")
        await save_rating.click()
        await expect(modal).not_to_be_visible()
        with_zero=await read_rir()
        expected={**initial,"exercises":[{**initial["exercises"][0],"sets":[
            initial["exercises"][0]["sets"][0],{**initial["exercises"][0]["sets"][1],"rir":0}]}]}
        assert with_zero==expected and type(with_zero["exercises"][0]["sets"][1]["rir"]) is int
        await page.reload()
        await expect(page.locator("[data-set-feedback]").filter(has_text="Private existing set note")).to_contain_text("0 reps in reserve")
        await edit_rir()
        await expect(rating).to_have_value("0")
        await rating.select_option("none")
        await save_rating.click()
        await expect(modal).not_to_be_visible()
        assert await read_rir()==initial
        await page.reload()
        await expect(page.locator("[data-set-feedback]").filter(has_text="Private existing set note")).not_to_contain_text("0 reps in reserve")
        await edit_rir()
        await rating.select_option("9")
        winner=await page.evaluate("""async()=>{
          const row=await RWDB.get('sessions','rir-history');
          row.exercises[0].sets[1].rir=4;row.workoutNote='Newer private workout note';
          await RWDB.put('sessions',row.id,row);return row;
        }""")
        await save_rating.click()
        await expect(modal.get_by_role("status")).to_contain_text("This workout changed")
        assert await read_rir()==winner and await unaffected()==siblings
        assert not posts, posts
        assert not errors, errors
        await browser.close()
    print("PASS History: repair only the exact recorded set, keep metrics, reject stale edits; no AI requests.")

asyncio.run(main())
