"""The saved plan editor refuses stale writes, including weekday swaps, retaining edit history."""
import asyncio, os
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,timezone_id="UTC")
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await ctx.new_page(); page.set_default_timeout(6500); errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.clock.set_fixed_time(datetime(2026,12,7,12,tzinfo=timezone.utc))
        await page.goto(BASE+"/#today")
        await page.evaluate("""async()=>{
          const base=RW.makeStarterProgram();
          const sample=base.blocks[0].days.find(d=>d.items.length);
          const p={...base,id:'fixture-plan',name:'Fixture plan',weeksTotal:3,original:base.blocks,revisions:[],
            blocks:[{...base.blocks[0],weeks:[1,2,3],days:[{...sample,dow:1,name:'First fixture'},{...sample,dow:3,name:'Other fixture'}]}]};
          const st=(await RWDB.get('kv','state'))||window.__rw.state.S;
          await RWDB.put('programs',p.id,p);
          await RWDB.put('kv','state',{...st,activeProgramId:p.id,startDate:'2026-12-07'});
        }""")
        await page.goto(BASE+"/#edit/1:1");await page.reload()
        d=page.get_by_label("Day of week")
        # A taken weekday swaps the two workouts on save; name it before any write.
        await expect(d.locator('option[value="3"]')).to_contain_text("swaps with Other fixture")
        await d.select_option("3")
        get=lambda:page.evaluate("()=>RWDB.get('programs','fixture-plan')")
        assert [x["dow"] for x in (await get())["blocks"][0]["days"]]==[1,3]
        assert (await get())["revisions"]==[]
        await page.evaluate("""async()=>{
          const x=await RWDB.get('programs','fixture-plan');
          await RWDB.put('programs',x.id,{...x,name:'Newer name from another tab'});
        }""")
        await page.get_by_role("button",name="Save changes").click()
        await expect(page.locator(".toast")).to_contain_text("changed in another tab")
        assert (await get())["name"]=="Newer name from another tab"
        assert [x["dow"] for x in (await get())["blocks"][0]["days"]]==[1,3]
        assert (await get())["revisions"]==[]
        await page.reload()
        await d.select_option("5")
        await page.get_by_role("button",name="Save changes").click()
        await expect(page.locator(".toast")).to_contain_text("Saved")
        await page.wait_for_function("""async()=> (await RWDB.get('programs','fixture-plan'))?.blocks[0].days[0].dow===5""")
        after=await get()
        assert after["name"]=="Newer name from another tab"
        assert [x["dow"] for x in after["blocks"][0]["days"]]==[5,3]
        assert [x["dow"] for x in after["revisions"][0]["blocks"][0]["days"]]==[1,3]
        await page.goto(BASE+"/#revisions")
        await page.get_by_role("button",name="Restore",exact=True).first.click()
        await expect(page.get_by_role("dialog",name="Restore plan version?")).to_be_visible()
        assert [x["dow"] for x in (await get())["blocks"][0]["days"]]==[5,3]
        await page.evaluate("""async()=>{
          const x=await RWDB.get('programs','fixture-plan');
          await RWDB.put('programs',x.id,{...x,name:'Another newer plan name'});
        }""")
        await page.get_by_role("button",name="Restore this version").click()
        await expect(page.locator(".toast")).to_contain_text("changed in another tab")
        assert (await get())["name"]=="Another newer plan name"
        await page.reload()
        await page.get_by_role("button",name="Restore",exact=True).first.click()
        await page.get_by_role("button",name="Restore this version").click()
        await expect(page.locator(".toast")).to_contain_text("Plan version restored")
        restored=await get()
        assert [x["dow"] for x in restored["blocks"][0]["days"]]==[1,3]
        assert [x["dow"] for x in restored["revisions"][0]["blocks"][0]["days"]]==[5,3]
        await page.evaluate("""async()=>{
          const now=Date.now();
          await RWDB.put("sessions","past-kept",{id:"past-kept",start:now-86400000,end:now-86300000,name:"Already logged",exercises:[]});
          await RWDB.put("kv","active",{id:"active-kept",start:now,name:"In progress",exercises:[],swaps:[]});
        }""")
        await page.goto(BASE+"/#plan")
        active_plan=page.get_by_role("region",name="Active plan")
        await expect(active_plan).to_be_visible()
        await expect(page.get_by_role("region",name="Training schedule")).to_be_visible()
        await active_plan.get_by_role("button",name="Saved plans",exact=False).click()
        await expect(page.get_by_role("heading",name="Saved plans")).to_be_focused()
        await page.get_by_role("tab",name="Wk 2",exact=True).click()
        await page.get_by_role("link",name="Edit",exact=True).first.click()
        await expect(page).to_have_url(BASE+"/#edit/2:1")
        await page.reload()
        before=await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.get('sessions','past-kept')]")
        edit=page.get_by_label("Apply changes to")
        await edit.select_option("week")
        reps=page.locator('[data-ed][data-k="reps"]').nth(1)
        original_reps=await reps.input_value()
        await reps.fill("13")
        await page.get_by_label("Day of week").select_option("5")
        await page.get_by_role("button",name="Save changes").click()
        await expect(page.locator(".toast")).to_contain_text("Saved for week 2 only")
        await expect(page.get_by_role("tab",name="Wk 2",exact=True)).to_have_attribute("aria-selected","true")
        await page.wait_for_function("""async()=> (await RWDB.get('programs','fixture-plan'))?.blocks[1]?.weeks?.length===1""")
        single=await get()
        assert [x["weeks"] for x in single["blocks"]]==[[1],[2],[3]]
        assert [x["dow"] for x in single["blocks"][0]["days"]]==[1,3]
        assert [x["dow"] for x in single["blocks"][1]["days"]]==[5,3]
        assert [x["dow"] for x in single["blocks"][2]["days"]]==[1,3]
        assert [block["days"][0]["items"][1]["reps"] for block in single["blocks"]]==[original_reps,"13",original_reps]
        assert single["revisions"][0]["blocks"][0]["weeks"]==[1,2,3]
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.get('sessions','past-kept')]")==before
        await page.reload()
        assert (await get())["blocks"]==single["blocks"]
        # Applying a completed-session swap must not overwrite a newer plan.
        async def finish_with_swap(session_id):
            await page.evaluate("""async id=>{
              const stored=await RWDB.get('programs','fixture-plan');
              const main={kind:'main',exId:'barbell-curl',ex:'Barbell curl',sets:1,reps:'8',rest:60};
              for(const block of stored.blocks)for(const day of block.days)
                if(day.dow===1)day.items=[main,...day.items.filter(x=>x.kind==='warmup')];
              await RWDB.put('programs',stored.id,stored);
              const e=makeExercise({...main,exId:'dumbbell-curl',ex:'Dumbbell curl'});
              Object.assign(e.sets[0],{done:true,at:Date.now()-60000,w:'20',r:'8',u:'lb'});
              await RWDB.put('kv','active',{id,name:'Temporary swap workout',programId:stored.id,dow:1,wk:1,
                start:Date.now()-120000,exercises:[e],swaps:[{from:'barbell-curl',to:'dumbbell-curl'}]});
            }""",session_id)
            await page.goto(BASE+"/#train")
            await page.reload()
            await _finish_tap(page, page.locator('[data-act="finishW"]').first)
            await expect(page.get_by_role("heading",name="Workout complete")).to_be_visible()
            await page.locator('#sheet [data-swap]').first.check()
        await finish_with_swap("swap-stale")
        await page.evaluate("""async()=>{
          const stored=await RWDB.get('programs','fixture-plan');
          stored.name='Newer saved plan during recap';
          await RWDB.put('programs',stored.id,stored);
        }""")
        await page.get_by_role("button",name="Apply selected",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("plan changed")
        plan=await get()
        assert plan["name"]=="Newer saved plan during recap"
        assert plan["blocks"][0]["days"][0]["items"][0]["exId"]=="barbell-curl"
        assert (await page.evaluate("()=>RWDB.get('sessions','swap-stale')"))["exercises"][0]["exId"]=="dumbbell-curl"
        await page.reload()
        await finish_with_swap("swap-fresh")
        await page.get_by_role("button",name="Apply selected",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Routine updated")
        plan=await get()
        assert plan["name"]=="Newer saved plan during recap"
        assert plan["blocks"][0]["days"][0]["items"][0]["exId"]=="dumbbell-curl"
        assert plan["revisions"][0]["blocks"][0]["days"][0]["items"][0]["exId"]=="barbell-curl"
        assert (await page.evaluate("()=>RWDB.get('sessions','past-kept')"))==before[1]
        assert not errors,errors
        await b.close()
    print("PASS Chromium: stale weekday swaps and saves refused; valid edit and history preserved")

if __name__=="__main__":
    asyncio.run(main())
