"""Chromium acceptance: upgraded exercise library. Muscle and equipment chips filter, search clears, sorting
by use works, the star toggles favorites in place, long lists page with Show more, shelves show favorites and
recent lifts, and the exercise screen shows your own history, breathing and tempo. Synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def main():
    errors = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM) if CHROMIUM else await p.chromium.launch()
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(600)
        await page.evaluate("""async()=>{const now=Date.now();
          for(let i=0;i<4;i++){const t=now-(4-i)*2*864e5;const id='lib'+i;
            await RWDB.put('sessions',id,{id,name:'Push',start:t,end:t+3e6,exercises:[
              {exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[{id:'w',t:'w',w:'95',u:'lb',r:'10',done:true},{id:'a',t:'n',w:String(185+i*5),u:'lb',r:'5',done:true}]},
              ...(i===3?[{exId:'pull-up',name:'Pull-up',kind:'strength',sets:[{id:'p',t:'n',w:'',u:'lb',r:'8',done:true}]}]:[])],prs:[]});}}""")
        await page.reload(); await page.wait_for_timeout(600)
        await page.goto(BASE + "/#library"); await page.wait_for_timeout(400)
        await page.get_by_role("tab", name="Exercises", exact=True).click()
        if await page.locator("#libSafe").is_checked(): await page.locator("#libSafe").uncheck()

        # Shelves: recent lifts appear while browsing; favorites shelf appears once one is starred.
        recent = page.get_by_role("region", name="Recently logged")
        await expect(recent.get_by_role("button", name="Pull-up")).to_be_visible()
        await expect(page.get_by_role("region", name="Favorites")).to_have_count(0)

        # Muscle chip, equipment chip, and their effect on the list.
        await page.get_by_role("button", name="Chest", exact=True).click()
        await expect(page.get_by_role("button", name="Chest", exact=True)).to_have_attribute("aria-pressed", "true")
        assert await page.locator("#libM").input_value() == "chest"
        await page.get_by_role("button", name="Dumbbell", exact=True).click()
        names = await page.locator("#libList [data-act=exDetail] b").all_inner_texts()
        assert names and all("dumbbell" in n.lower() or "db" in n.lower() for n in names[:8]), names[:8]
        assert "Barbell bench press" not in names
        await expect(page.get_by_role("region", name="Recently logged")).to_have_count(0)
        await page.get_by_role("button", name="Any equipment", exact=True).click()
        await page.get_by_role("button", name="All", exact=True).click()

        # Search and clear.
        await page.locator("#libQ").fill("bench press")
        clear = page.get_by_role("button", name="Clear search")
        await expect(clear).to_be_visible()
        assert "Barbell bench press" in await page.locator("#libList").inner_text()
        await clear.click()
        assert await page.locator("#libQ").input_value() == ""
        await expect(page.locator("#libQ")).to_be_focused()

        # Sort by most logged puts the logged lifts first, with their count.
        await page.select_option("#libSort", "used")
        first = page.locator("#libList .lib-row").first
        await expect(first.locator("b")).to_have_text("Barbell bench press")
        await expect(first).to_contain_text("4× logged")

        # The star toggles a favorite in place and the shelf and count follow.
        star = first.get_by_role("button", name="Add Barbell bench press to favorites")
        await star.click()
        await expect(page.locator("#libList .lib-row").first.get_by_role("button", name="Remove Barbell bench press from favorites")).to_have_attribute("aria-pressed", "true")
        await expect(page.locator("#libFavCount")).to_have_text("1")
        assert "barbell-bench-press" in await page.evaluate("async()=>(await RWDB.get('kv','state')).favorites")
        await page.select_option("#libSort", "az")
        await expect(page.get_by_role("region", name="Favorites").get_by_role("button", name="Barbell bench press")).to_be_visible()

        # Long lists page.
        more = page.get_by_role("button", name="Show more")
        before = await page.locator("#libList .lib-row").count()
        await more.click()
        assert await page.locator("#libList .lib-row").count() > before

        # Nothing matches → a clear way back.
        await page.locator("#libQ").fill("zzzz no such lift")
        await page.get_by_role("button", name="Clear filters").click()
        await expect(page.locator("#libQ")).to_have_value("")

        # Exercise screen: your history, breathing and tempo, easier/harder.
        await page.evaluate("()=>exDetail('barbell-bench-press')")
        guide = page.get_by_role("dialog", name="Barbell bench press")
        await expect(guide.get_by_role("heading", name="Your history")).to_be_visible()
        await expect(guide.locator(".ex-history-stats")).to_contain_text("4")
        await expect(guide.locator(".ex-history-list li").first).to_contain_text("200 × 5")
        await expect(guide.get_by_role("heading", name="Breathing and tempo")).to_have_count(1)
        await expect(guide.get_by_role("heading", name="Safety")).to_have_count(1)
        await guide.get_by_role("button", name="Close", exact=True).click()
        # A date-only import counts on its entered day, not its placeholder
        # timestamp. An invalid supplied day and a calendar marker do not count.
        expected = await page.evaluate("""async()=>{
          const day=new Date(), stamp=+day-60*864e5;
          const entered=[day.getFullYear(),day.getMonth()+1,day.getDate()].map((v,i)=>String(v).padStart(i ? 2 : 4,'0')).join('-');
          const rows=[['lib-date-only',entered,210,false],['lib-bad-date','2026-02-30',990,false],['lib-marker',entered,880,true]];
          for(const [id,recordedDate,weight,completionOnly] of rows)
            await RWDB.put('sessions',id,{id,name:id,start:stamp,end:stamp+1800000,dateOnly:true,recordedDate,completionOnly,
              exercises:[{exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
                sets:[{id:'a',t:'n',w:String(weight),u:'lb',r:'5',done:true}]}],prs:[]});
          const lifts=[['lib-db-each','each',35,'lb'],['lib-db-total','total',60,'lb'],
            ['lib-db-bad','each',900,'invalid'],['lib-db-unknown',null,200,'lb']];
          for(const [id,loadBasis,weight,u] of lifts)
            await RWDB.put('sessions',id,{id,name:id,start:stamp,end:stamp+1800000,
              exercises:[{exId:'dumbbell-bench-press',name:'Dumbbell bench press',kind:'strength',loadBasis,
                sets:[{id:'a',t:'n',w:String(weight),u,r:'5',done:true}]}],prs:[]});
          return day.toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
        }""")
        await page.reload()
        await page.wait_for_function("()=>window.__brLaunch?.isReady?.()===true&&typeof exDetail==='function'")
        await page.evaluate("()=>exDetail('barbell-bench-press')")
        newest=guide.locator(".ex-history-list li").first
        await expect(newest).to_contain_text(expected)
        await expect(newest).to_contain_text("210 × 5")
        await expect(guide.locator(".ex-history-stats > div").first.locator("b")).to_have_text("5")
        await expect(guide.locator(".ex-history")).not_to_contain_text("990")
        await expect(guide.locator(".ex-history")).not_to_contain_text("880")
        await guide.get_by_role("button", name="Close", exact=True).click()
        await page.evaluate("()=>exDetail('dumbbell-bench-press')")
        db_guide = page.get_by_role("dialog", name="Dumbbell bench press")
        estimates = db_guide.locator(".ex-history-estimate")
        await expect(estimates).to_have_count(2)
        await expect(estimates.filter(has_text="Per dumbbell")).to_contain_text("Best: ~41 lb from 35 lb × 5")
        await expect(estimates.filter(has_text="Total weight")).to_contain_text("Best: ~70 lb from 60 lb × 5")
        await expect(db_guide.locator(".ex-history-stats > div").first.locator("b")).to_have_text("4")
        readback = db_guide.locator(".ex-history-list")
        for recorded in ("35 × 5 · lb per dumbbell", "60 × 5 · lb total",
                         "200 × 5 · lb (entry mode unknown)", "5 reps · load unavailable"):
            await expect(readback).to_contain_text(recorded)
        await expect(readback).not_to_contain_text("900")
        await db_guide.get_by_role("button", name="Close", exact=True).click()
        await page.evaluate("()=>exDetail('pull-up')")
        pullup = page.get_by_role("dialog", name="Pull-up")
        await expect(pullup.locator(".ex-history-list")).to_contain_text("8 reps")
        await expect(pullup.locator(".ex-history-estimate")).to_have_count(0)
        await pullup.get_by_role("button", name="Close", exact=True).click()
        await page.evaluate("()=>exDetail('dumbbell-lateral-raise')")
        await expect(page.locator("#sheet")).to_contain_text("You haven't logged this exercise yet")
        await browser.close()
    assert not errors, errors
    print("PASS Chromium 390px: library chips, search, sort, favorites, paging, shelves and exercise history")

asyncio.run(main())
