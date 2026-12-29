"""Progress verdict shows comparable logged lifts without making program changes."""
import asyncio, os
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect
from unfold import UNFOLD

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,timezone_id="UTC")
        await ctx.add_init_script(UNFOLD)
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await ctx.new_page()
        errors, writes=[], []
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.on("request",lambda r:writes.append(r.url) if r.method not in ("GET","HEAD") else None)
        await page.clock.set_fixed_time(datetime(2026,12,7,12,tzinfo=timezone.utc))
        await page.goto(BASE+"/#progress")
        await page.get_by_role("link",name="Am I making progress?").click()
        trend=page.get_by_role("region",name="Comparable strength sessions")
        await expect(trend).to_contain_text("Not enough comparable evidence.")
        await page.evaluate("""async()=>{
          const dates=['2026-11-10T12:00Z','2026-11-17T12:00Z','2026-11-24T12:00Z','2026-12-02T12:00Z'];
          for(let i=0;i<dates.length;i++){
            const id='trend-'+i,start=Date.parse(dates[i]);
            await RWDB.put('sessions',id,{id,start,end:start+60000,name:'Test strength session',
              exercises:[{exId:'Barbell bench press',kind:'strength',sets:[{done:true,t:'n',w:i<2?40:45,u:'lb',r:12,rpe:7}]}]});
          }
        }""")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await ctx.set_offline(True)
        await page.reload()
        await expect(trend).to_contain_text("Matched reps at a higher load")
        await expect(trend).to_contain_text("12 reps each")
        await expect(trend).to_contain_text("No loads change automatically.")
        await page.evaluate("""async()=>{
          const s=await RWDB.get('sessions','trend-3');
          s.equipmentToday={version:1,available:['db']};
          await RWDB.put('sessions',s.id,s);
        }""")
        await page.reload()
        await expect(trend).to_contain_text("Recent sessions didn't match")
        await expect(trend).not_to_contain_text("Matched reps at a higher load")
        await page.evaluate("""async()=>{
          for(let i=0;i<6;i++){
            const id='trend-'+i,start=Date.parse('2026-12-02T12:00Z')-i*7*864e5;
            await RWDB.put('sessions',id,{id,start,end:start+60000,name:'Comparable receipt',
              exercises:[{exId:'Barbell bench press',kind:'strength',sets:[{done:true,t:'n',w:45,u:'lb',r:12,rpe:7}]}]});
          }
        }""")
        await page.reload()
        details=trend.get_by_text("Review possible stall: Barbell bench press",exact=True)
        await details.click()
        await expect(trend.get_by_text("Worth a closer look:",exact=False)).to_be_visible()
        await expect(trend.get_by_text("Six sessions across 5 or more weeks",exact=False)).to_be_visible()
        await trend.get_by_role("link",name="Dec 2",exact=False).click()
        await expect(page.get_by_role("heading",name="Comparable receipt")).to_be_visible()
        await page.goto(BASE+"/#verdict")
        await page.evaluate("""async()=>{
          const s=await RWDB.get('sessions','trend-3');
          s.exercises[0].sets[0].rpe="";
          await RWDB.put('sessions',s.id,s);
        }""")
        await page.reload()
        await details.click()
        await expect(trend).to_contain_text("some effort ratings are missing")
        await expect(trend.get_by_text("Worth a closer look:",exact=False)).to_have_count(0)
        # Dated workout-count targets are optional, local and preserve all History entries.
        await page.evaluate("""async()=>{
          for(const [id,at,completionOnly] of [
            ["fixture-done","2026-12-07T10:00Z",false],["fixture-marked","2026-12-07T09:00Z",true],
            ["fixture-future","2026-12-07T13:00Z",false]
          ]){
            const start=Date.parse(at);
            await RWDB.put('sessions',id,{id,start,end:start+60000,name:"Synthetic workout",completionOnly,exercises:[]});
          }
        }""")
        await page.goto(BASE+"/#progress")
        await page.reload()
        targets=page.get_by_role("region",name="Workout targets")
        await expect(targets).to_be_visible()
        baseline=await page.evaluate("async()=>JSON.stringify(await RWDB.all('sessions'))")
        async def add_target(name, count, deadline):
            await targets.get_by_text("Add workout target",exact=True).click()
            await targets.get_by_label("Target name").fill(name)
            await targets.get_by_label("Number of workouts").fill(count)
            await targets.get_by_label("Deadline").fill(deadline)
            await targets.get_by_role("button",name="Save workout target").click()
            await expect(targets.get_by_text(name,exact=True)).to_be_visible()
        await add_target("Two sessions this week","2","2026-12-14")
        await add_target("Eight sessions this month","8","2027-01-03")
        await expect(targets).to_contain_text("1 of 2 workouts logged")
        await expect(targets).to_contain_text("1 of 8 workouts logged")
        await expect(targets).to_contain_text("Baseline when saved: 1 logged")
        await page.reload()
        await expect(targets).to_contain_text("Two sessions this week")
        await targets.get_by_role("button",name="Remove target: Two sessions this week").click()
        dialog=page.get_by_role("dialog")
        await dialog.get_by_role("button",name="Cancel",exact=True).click()
        await expect(targets).to_contain_text("Two sessions this week")
        await targets.get_by_role("button",name="Remove target: Two sessions this week").click()
        await dialog.get_by_role("button",name="Remove target",exact=True).click()
        await expect(targets).not_to_contain_text("Two sessions this week")
        await expect(targets).to_contain_text("Eight sessions this month")
        assert await page.evaluate("async()=>JSON.stringify(await RWDB.all('sessions'))")==baseline
        await page.evaluate("""async()=>{
          const now=Date.now(), exerciseId="leg-press-standard-stance";
          const exercise=makeExercise({exId:exerciseId,sets:2,reps:'6–8',rest:60,kind:'main'});
          for(let days=1;days<=2;days++){
            const id='leg-press-limit-'+days,start=now-days*86400000;
            const old={...exercise,feedback:{effort:'easy'},sets:exercise.sets.map(z=>({...z,done:true,w:'250',u:'lb',r:'8',rpe:'7'}))};
            await RWDB.put('sessions',id,{id,start,end:start+60000,name:'Fixture load evidence',source:'repwright',exercises:[old]});
          }
          const settings=(await RWDB.get('kv','state'))||window.__rw.state.S;
          Object.assign(settings.settings,{guideAutoStart:false,guideSpoken:false,guideEffort:false});
          await RWDB.put('kv','state',settings);
          await RWDB.put('kv','active',{id:'leg-press-today',name:'Current fixture',start:now,exercises:[exercise],swaps:[]});
        }""")
        await page.goto(BASE+"/#train")
        await page.reload()
        target=page.get_by_role("button",name="Review target",exact=True)
        await expect(target).to_be_visible()
        await page.locator(".exc-current [data-act=exMenu]").click(); await page.locator("#sheet").get_by_role("button",name="Set equipment limit",exact=True).click()
        await page.get_by_label("Maximum load (lb)",exact=True).fill("250")
        await page.get_by_role("button",name="Save equipment limit",exact=True).click()
        await expect(page.get_by_text("Equipment limit today: 250 lb.",exact=True)).to_be_visible()
        await expect(target).to_have_count(0)
        await page.reload()
        await expect(page.get_by_text("Equipment limit today: 250 lb.",exact=True)).to_be_visible()
        await page.locator('[data-in="w"][data-ei="0"][data-si="0"]').fill("260")
        await expect(page.get_by_text("A working weight is above the equipment limit. Review it before your next set.",exact=True)).to_be_visible()
        active=await page.evaluate("()=>RWDB.get('kv','active')")
        assert active["exercises"][0]["sets"][0]["w"]=="260"
        assert not active["exercises"][0]["sets"][0]["done"]
        await page.locator('[data-in="w"][data-ei="0"][data-si="0"]').fill("")
        await page.get_by_role("button",name="Edit equipment limit",exact=True).click()
        await page.get_by_label("Maximum load (lb)",exact=True).fill("")
        await page.get_by_role("button",name="Save equipment limit",exact=True).click()
        await expect(target).to_be_visible()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("This machine maxes out at two hundred fifty pounds")
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("equipment limit to 250 lb")
        assert not (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0].get("workoutLoadLimit")
        await page.get_by_role("button",name="Confirm",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("Equipment limit saved")
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["workoutLoadLimit"]=={"weight":250,"unit":"lb"}
        await expect(target).to_have_count(0)
        await page.get_by_role("button",name="Review remaining sets",exact=True).click()
        preview=page.get_by_role("dialog",name="Review remaining sets")
        weight=preview.get_by_label("Weight for remaining sets (lb)",exact=True)
        await weight.fill("255")
        await preview.get_by_role("button",name="Review changes",exact=True).click()
        await expect(preview.get_by_role("status")).to_contain_text("no higher than")
        await expect(preview.get_by_role("button",name="Apply to remaining sets",exact=True)).not_to_be_visible()
        await weight.fill("240")
        await preview.get_by_label("Reps for remaining sets",exact=True).fill("10")
        await preview.get_by_role("button",name="Review changes",exact=True).click()
        await expect(preview).to_contain_text("Apply to 2 unlogged working sets: 240 lb, 10 reps.")
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["sets"][0]["w"]==""
        await preview.get_by_role("button",name="Apply to remaining sets",exact=True).click()
        await expect(page.get_by_text("Targets updated for today only.",exact=True)).to_be_visible()
        await page.get_by_role("button",name="Complete set 1",exact=True).click()
        await expect(page.get_by_role("button",name="Undo set 1",exact=True)).to_be_visible()
        await page.get_by_role("button",name="Review remaining sets",exact=True).click()
        await weight.fill("235")
        await preview.get_by_role("button",name="Review changes",exact=True).click()
        await expect(preview).to_contain_text("Apply to 1 unlogged working set: 235 lb, keep reps.")
        await preview.get_by_role("button",name="Apply to remaining sets",exact=True).click()
        await expect(page.get_by_text("Targets updated for today only.",exact=True)).to_be_visible()
        first,second=(await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["sets"]
        assert first["done"] and (first["w"],first["r"])==("240","10")
        assert not second["done"] and (second["w"],second["r"])==("235","10")
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("Set the remaining sets to two hundred thirty pounds for nine reps")
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("1 remaining working set to 230 lb for 9 reps")
        current=(await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["sets"]
        assert (current[1]["w"],current[1]["r"])==("235","10")
        await page.get_by_role("button",name="Confirm",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("Targets updated for today only.")
        first,second=(await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["sets"]
        assert first["done"] and (first["w"],first["r"])==("240","10")
        assert not second["done"] and (second["w"],second["r"])==("230","9")
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("What's my equipment limit?")
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("250 lb")
        await expect(page.locator("#guidedStatus")).to_contain_text("not a suggested weight")
        await page.get_by_role("button",name="Edit equipment limit",exact=True).click()
        await page.get_by_label("Maximum load (lb)",exact=True).fill("225")
        await page.get_by_role("button",name="Save equipment limit",exact=True).click()
        await page.get_by_role("button",name="Skip",exact=True).click()
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("I did eight reps")
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("Tell me the weight you actually used.")
        assert not (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["sets"][1]["done"]
        assert not errors, errors
        assert not writes, writes
        await b.close()
    print("PASS Chromium: strength trends and longer stall review work offline, with evidence links and missing-effort/setup guards")

if __name__=="__main__":
    asyncio.run(main())
