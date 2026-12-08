"""Progress verdict shows comparable logged lifts without making program changes."""
import asyncio, os
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,timezone_id="UTC")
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
        assert not errors, errors
        assert not writes, writes
        await b.close()
    print("PASS Chromium: strength trends and longer stall review work offline, with evidence links and missing-effort/setup guards")

if __name__=="__main__":
    asyncio.run(main())
