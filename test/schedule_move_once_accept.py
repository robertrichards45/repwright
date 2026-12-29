"""A one-time move stays with its own program and refuses already planned dates."""
import asyncio, os
from datetime import datetime, timezone
from pathlib import Path
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,timezone_id="America/New_York",locale="en-US")
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await ctx.new_page();errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.clock.set_fixed_time(datetime(2026,12,7,12,tzinfo=timezone.utc))
        await page.goto(BASE+"/#today")
        await page.evaluate("""async()=>{
            const b=RW.makeStarterProgram(), day=b.blocks[0].days.find(d=>d.items.length);
            for(const id of ['schedule-a','schedule-b']){
              const p={...b,id,name:id,weeksTotal:2,revisions:[],
                blocks:[{...b.blocks[0],weeks:[1,2],days:[{...day,dow:1,name:id+' Monday'},{...day,dow:3,name:id+' Wednesday'}]}]};
              await RWDB.put('programs',id,p);
            }
            const s=(await RWDB.get('kv','state'))||window.__rw.state.S;
            await RWDB.put('kv','state',{...s,activeProgramId:'schedule-a',startDate:'2026-12-07',settings:{...s.settings,dashboardLayout:{order:[],hidden:[]}}});
        }""")
        await page.reload()
        preview=page.locator('details[aria-label="Optional warm-up and cool-down preview"]')
        before=await page.evaluate("()=>Promise.all([RWDB.get('programs','schedule-a'),RWDB.all('sessions'),RWDB.get('kv','active')])")
        await preview.locator("summary").click()
        await expect(preview).to_contain_text("For schedule-a Monday")
        await expect(preview).to_contain_text("Saved phase times contribute to the workout estimate.")
        await expect(preview.get_by_role("region",name="Plan warm-up note")).to_be_visible()
        after=await page.evaluate("()=>Promise.all([RWDB.get('programs','schedule-a'),RWDB.all('sessions'),RWDB.get('kv','active')])")
        assert before==after
        await page.get_by_role("button",name="Not today?").click()
        await page.get_by_role("button",name="Move to another day").click()
        d=page.get_by_role("dialog",name="Move today’s workout?")
        values=await d.locator("option").evaluate_all("(options)=>options.map(x=>x.value)")
        assert "2026-12-08" in values and "2026-12-09" not in values,values
        state=lambda:page.evaluate("()=>RWDB.get('kv','state')")
        assert not (await state()).get("dayOverrides")
        await d.get_by_label("Move to").select_option("2026-12-08")
        await page.evaluate("""async()=>{const p=await RWDB.get('programs','schedule-a');
          await RWDB.put('programs',p.id,{...p,name:'Edited in another tab'});}""")
        await d.get_by_role("button",name="Move this workout").click()
        await expect(page.locator(".toast")).to_contain_text("changed in another tab")
        assert not (await state()).get("dayOverrides")
        await page.reload()
        await page.get_by_role("button",name="Not today?").click()
        await page.get_by_role("button",name="Move to another day").click()
        await d.get_by_label("Move to").select_option("2026-12-08")
        await d.get_by_role("button",name="Move this workout").click()
        await expect(page.locator(".toast")).to_contain_text("moved to")
        prior=(await state())["dayOverrides"]
        assert prior["2026-12-08"]["from"]=="2026-12-07"
        await preview.locator("summary").click()
        await expect(preview).to_contain_text("For schedule-a Monday")
        assert (await page.evaluate("()=>RWDB.get('programs','schedule-a')"))["blocks"][0]["days"][0]["dow"]==1
        await page.goto(BASE+"/#plan")
        await page.locator('[data-act="switchPlan"][data-id="schedule-b"]').click()
        await expect(page.locator(".toast")).to_contain_text("schedule-b is active")
        assert not (await state())["dayOverrides"]
        await page.locator('[data-act="switchPlan"][data-id="schedule-a"]').click()
        await expect(page.locator(".toast")).to_contain_text("Edited in another tab is active")
        assert (await state())["dayOverrides"]==prior
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Undo",exact=True).filter(visible=True).first.click()
        await page.wait_for_function("""async()=> !Object.keys((await RWDB.get('kv','state')).dayOverrides||{}).length""")
        await page.goto(BASE+"/#coach")
        await page.get_by_role("textbox",name="Message").fill("Move today's workout to Friday just once")
        await page.get_by_role("button",name="Send",exact=True).click()
        await expect(d.get_by_label("Move to")).to_have_value("2026-12-11")
        assert not (await state())["dayOverrides"]
        await d.get_by_role("button",name="Move this workout").click()
        await expect(page.locator(".toast")).to_contain_text("moved to")
        assert (await state())["dayOverrides"]["2026-12-11"]["from"]=="2026-12-07"
        assert (await page.evaluate("()=>RWDB.get('programs','schedule-a')"))["blocks"][0]["days"][0]["dow"]==1
        # Export reflects the approved one-time move, not the original plan grid.
        # Changed export inputs invalidate the reviewed file, not the workout plan.
        await page.goto(BASE+"/#connect")
        await page.locator("#calStart").fill("2026-12-06")
        await page.locator("#calWeeks").select_option("1")
        await page.get_by_role("button",name="Review events").click()
        cal=page.locator("#calPrev")
        await expect(cal).to_contain_text("Wed, Dec 9",timeout=3000)
        await expect(cal).to_contain_text("Fri, Dec 11",timeout=3000)
        await expect(cal).not_to_contain_text("Mon, Dec 7")
        await page.locator("#calTime").fill("07:30")
        await expect(cal.get_by_role("button",name="Download calendar file")).to_have_count(0)
        await page.get_by_role("button",name="Review events").click()
        async with page.expect_download() as dload:
            await cal.get_by_role("button",name="Download calendar file").click()
        file=await dload.value
        raw=Path(await file.path()).read_bytes()
        assert file.suggested_filename=="beyondrep-workouts.ics"
        assert b"UID:rw-schedule-a-2026-12-07-1@repwright" in raw
        assert b"DTSTART:20261211T123000Z" in raw
        assert b"DTSTART:20261207" not in raw
        assert all(len(line)<=75 for line in raw.split(b"\r\n"))
        assert raw.count(b"BEGIN:VEVENT")==2 and raw.endswith(b"END:VCALENDAR\r\n")
        assert (await state())["dayOverrides"]["2026-12-11"]["from"]=="2026-12-07"
        assert not errors,errors
        await browser.close()
    print("PASS Chromium: one-time move uses an open date, stays with its program, and can be undone")

if __name__=="__main__":
    asyncio.run(main())
