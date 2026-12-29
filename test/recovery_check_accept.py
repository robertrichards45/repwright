"""Recovery check and training load (builder directive §13). A sharp jump in hard sets shows a Recovery check on
Today and a Training load card on Progress; "Make next week lighter" hands the request to Coach's reviewed
deload change, so nothing is saved until the athlete confirms; Not now hides the check for a week; a steady
month shows no check. Synthetic data, no network."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

SEED = """async (jump)=>{const DAY=864e5,now=Date.now();
  for (const k of await RWDB.keys('sessions')) await RWDB.del('sessions',k);
  const add=async (d,n)=>{const id='L'+d;await RWDB.put('sessions',id,{id,name:'Lift',start:now-d*DAY,end:now-d*DAY+3e6,
    exercises:[{exId:'back-squat',name:'Back squat',kind:'strength',sets:Array.from({length:n},(_,i)=>({id:'s'+i,t:'n',w:'100',u:'lb',r:'8',done:true}))}],prs:[]});};
  for (const d of [8,10,15,17,22,24]) await add(d,10);
  if (jump) { await add(1,12); await add(2,12); await add(4,12); } else { await add(1,10); await add(3,10); }
  const st=await RWDB.get('kv','state'); delete st.loadCheckDismissed; st.settings.coachAutoApply=false; await RWDB.put('kv','state',st);}"""

async def main():
    errors = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(10000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#import"); await page.wait_for_timeout(500)
        await page.click("text=Import plan"); await page.wait_for_timeout(800)

        # Steady month: no Recovery check, Progress says steady.
        await page.evaluate(SEED, False); await page.goto(BASE + "/#today"); await page.reload(); await page.wait_for_timeout(500)
        await expect(page.get_by_role("region", name="Recovery check")).to_have_count(0)
        await page.goto(BASE + "/#progress"); await page.wait_for_timeout(300)
        await page.locator(".progress-more>summary").click(); load = page.get_by_role("region", name="Training load")
        await expect(load).to_contain_text("Steady")
        await expect(load.get_by_role("img")).to_have_attribute("aria-label", "Hard sets per week: This week 20, 1 week ago 20, 2 weeks ago 20, 3 weeks ago 20; usual 20")

        # Big jump: Today shows the check; Progress explains it.
        await page.evaluate(SEED, True); await page.goto(BASE + "/#today"); await page.reload(); await page.wait_for_timeout(500)
        check = page.get_by_role("region", name="Recovery check")
        await expect(check).to_contain_text("36 hard sets in the last 7 days, 80% more than your usual 20")
        await page.goto(BASE + "/#progress"); await page.wait_for_timeout(300); await page.wait_for_function("()=>{const d=document.querySelector('.progress-more');if(d)d.open=true;return !!d}")
        await expect(page.get_by_role("region", name="Training load")).to_contain_text("Take it lighter")

        # Make next week lighter: Coach shows its reviewed deload card; the plan is unchanged until confirmed.
        before = await page.evaluate("async()=>{const st=await RWDB.get('kv','state');return JSON.stringify((await RWDB.get('programs',st.activeProgramId)).blocks)}")
        await page.get_by_role("region", name="Training load").get_by_role("button", name="Make next week lighter").click()
        await page.wait_for_function("()=>location.hash.startsWith('#coach')")
        await expect(page.get_by_text("Make week", exact=False).filter(has_text="deload week").first).to_be_visible(timeout=15000)
        after = await page.evaluate("async()=>{const st=await RWDB.get('kv','state');return JSON.stringify((await RWDB.get('programs',st.activeProgramId)).blocks)}")
        assert after == before

        # Not now hides the check for a week.
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await page.get_by_role("region", name="Recovery check").get_by_role("button", name="Not now").click()
        await expect(page.get_by_role("region", name="Recovery check")).to_have_count(0)
        await page.reload(); await page.wait_for_timeout(500)
        await expect(page.get_by_role("region", name="Recovery check")).to_have_count(0)
        await browser.close()
    assert not errors, errors
    print("PASS Recovery check: steady month quiet, jump flagged on Today and Progress, lighter week goes through Coach review, Not now hides it")

asyncio.run(main())
