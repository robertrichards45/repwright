"""Program lifecycle through Plans and concurrent IndexedDB transactions. All records are synthetic."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

SEED = """async () => {
  const state = window.__rw.state.S;
  const workout = {dow:1,name:'Press day',items:[{ex:'Barbell bench press',exId:'barbell-bench-press',
    kind:'main',sets:3,reps:'8',rest:120}]};
  for (const [id,name] of [['active-plan','Active fixture'],['second-plan','Second fixture'],['race-plan','Race fixture']]) {
    const blocks = [{name:'Base',weeks:[1,2],days:[workout]}];
    await RWDB.put('programs',id,{id,name,weeksTotal:2,blocks,original:blocks,revisions:[]});
  }
  await RWDB.put('kv','state',{...state,activeProgramId:'active-plan',startDate:'2026-12-07',
    programDates:{'second-plan':'2026-11-30'},programPauses:{'second-plan':{from:123,why:'fixture pause'}},
    programSchedules:{'second-plan':{dayOverrides:{},missedDismissed:{fixture:true}}}});
  await RWDB.put('sessions','second-history',{id:'second-history',programId:'second-plan',name:'Previous fixture session',
    start:1765195200000,exercises:[],setCount:0,volumeLb:0,prs:[]});
}"""

async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        context = await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
        await context.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page = await context.new_page()
        await page.goto(BASE+"/#plan")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate(SEED)
        await page.reload()
        await expect(page.get_by_role("heading",name="Active fixture",exact=True)).to_be_visible()

        await page.evaluate("""() => {
          const put = RWDB.put;
          RWDB.put = (store,...args) => store === 'programs' ? Promise.reject(Error('fixture write failure')) : put(store,...args);
          if (RWDB.duplicateSavedPlan) {
            window.fixtureDuplicate = RWDB.duplicateSavedPlan;
            RWDB.duplicateSavedPlan = () => Promise.reject(Error('fixture write failure'));
          }
          window.fixturePut = put;
        }""")
        await page.get_by_role("button",name="Duplicate program",exact=True).click()
        await expect(page.get_by_text("Couldn’t duplicate the plan",exact=False)).to_be_visible()
        await expect(page.get_by_text("Active fixture (copy)",exact=True)).to_have_count(0)
        assert len(await page.evaluate("()=>RWDB.keys('programs')")) == 3
        await page.evaluate("""() => {
          RWDB.put = window.fixturePut;
          if (window.fixtureDuplicate) RWDB.duplicateSavedPlan = window.fixtureDuplicate;
        }""")

        history_before = await page.evaluate("()=>RWDB.get('sessions','second-history')")
        schedule_before = await page.evaluate("async()=> (await RWDB.get('kv','state')).programSchedules")
        await page.get_by_role("button",name="Archive Second fixture").click()
        await expect(page.get_by_text("Second fixture archived.",exact=True)).to_be_visible()
        await expect(page.get_by_role("button",name="Activate Second fixture")).to_have_count(0)
        archive = page.locator("#archivedPlans")
        await archive.locator("summary").click()
        await archive.get_by_role("button",name="Duplicate Second fixture").click()
        await expect(page.get_by_role("button",name="Activate Second fixture (copy)",exact=True)).to_be_visible()
        assert await page.evaluate("""async()=> (await RWDB.all('programs')).filter(([,p])=>p.name==='Second fixture (copy)')
            .every(([,p])=>!Object.hasOwn(p,'archivedAt') && p.revisions.length===0)""")
        await page.reload()
        await expect(page.get_by_role("button",name="Activate Second fixture",exact=True)).to_have_count(0)
        await archive.locator("summary").click()
        await archive.get_by_role("button",name="Restore Second fixture").click()
        await expect(page.get_by_role("button",name="Activate Second fixture",exact=True)).to_be_visible()
        await page.get_by_role("button",name="Activate Second fixture",exact=True).click()
        await expect(page.get_by_role("heading",name="Second fixture",exact=True)).to_be_visible()
        await expect(page.get_by_role("button",name="Archive Second fixture",exact=True)).to_have_count(0)
        assert await page.evaluate("()=>RWDB.get('sessions','second-history')") == history_before
        assert await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');return [s.startDate,s.pause.why,s.missedDismissed.fixture]}""") == ["2026-11-30","fixture pause",True]
        assert (await page.evaluate("async()=> (await RWDB.get('kv','state')).programSchedules"))["second-plan"] == schedule_before["second-plan"]

        assert await page.evaluate("""async()=>{
          await RWDB.put('kv','active',{id:'in-progress-fixture',programId:'race-plan',exercises:[]});
          const refused=await RWDB.setSavedPlanArchived('race-plan',true);
          await RWDB.del('kv','active');
          return refused.status;
        }""") == "running"

        # A stale tab cannot activate an archived plan or undo a concurrent activation with a settings save.
        assert await page.evaluate("""async()=>{const stale=await RWDB.get('kv','state');
          const archived=await RWDB.setSavedPlanArchived('race-plan',true);
          const refused=await RWDB.activateSavedPlan('race-plan',null,'2026-12-07',stale);
          let canceled=false;
          try{
            await RWDB.putBackup({programs:new Map(),sessions:[['backup-race',{id:'backup-race'}]],
              kv:[['state',{...stale,activeProgramId:'race-plan'}]]});
          }catch(error){canceled=error.message==='Backup records changed during restore';}
          const noPartialWrite=!(await RWDB.get('sessions','backup-race'));
          await RWDB.setSavedPlanArchived('race-plan',false);
          const [a,b]=await Promise.all([RWDB.activateSavedPlan('race-plan',null,'2026-12-07',stale),RWDB.setSavedPlanArchived('race-plan',true)]);
          await RWDB.putStatePreservingBody({...stale,settings:{...stale.settings,units:'kg'}});
          const latest=await RWDB.get('kv','state');
          return [archived.status,refused.status,a.status,b.status,latest.activeProgramId,latest.settings.units,canceled,noPartialWrite,
            (await RWDB.get('programs','race-plan')).archivedAt??null];
        }""") == ["archived","archived","activated","active","race-plan","kg",True,True,None]

        await page.reload()
        await expect(page.get_by_role("heading",name="Race fixture",exact=True)).to_be_visible()
        await page.get_by_role("button",name="Archive active plan",exact=True).click()
        await expect(page.get_by_role("dialog",name="Archive Race fixture?")).to_be_visible()
        await page.get_by_role("button",name="Cancel",exact=True).click()
        await expect(page.get_by_role("heading",name="Race fixture",exact=True)).to_be_visible()
        await page.get_by_role("button",name="Archive active plan",exact=True).click()
        await page.get_by_role("button",name="Archive plan",exact=True).click()
        await expect(page.get_by_role("heading",name="Plans",exact=True)).to_be_visible()
        assert await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');
          return [s.activeProgramId,s.programDates['race-plan'],!!(await RWDB.get('programs','race-plan')).archivedAt];
        }""") == [None,"2026-12-07",True]
        assert await page.evaluate("()=>RWDB.get('sessions','second-history')") == history_before

        await browser.close()
    print("PASS program lifecycle: durable duplication, archive and restore, workout history, remembered schedule, and stale or concurrent writes")

asyncio.run(main())
