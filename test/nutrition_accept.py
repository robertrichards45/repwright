"""Chromium acceptance for the nutrition audit (RW-P57.01, RW-P57.05). Synthetic data, external hosts blocked."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def manual(page, **v):
    await page.locator("[data-act=manualFood]").first.click()
    for k, val in v.items():
        await page.locator(f"#mf_{k}").fill(val)
    await page.locator("[data-act=saveManual]").click()
    await page.wait_for_timeout(250)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, timezone_id="America/New_York", accept_downloads=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time="2026-12-09T23:58:00-05:00")  # explicit offset: the test machine may run in UTC
        await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(500)

        # Typed amounts: thousands separators and units parse; negatives become 0; blank calories come from macros.
        await manual(page, name="Big pasta", cal="1,200 kcal", protein="40", carbs="-5", fat="20")
        await manual(page, name="Shake", cal="", protein="30", carbs="10", fat="5")
        day1 = await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")
        assert [(f["name"], f["cal"], f["carbs"]) for f in day1] == [("Big pasta", 1200, 0), ("Shake", 205, 10)], day1
        main_text = await page.inner_text("main")
        assert "10 g carbs" in main_text and "25 g fat" in main_text, main_text[:400]

        # Delete with undo.
        await page.locator("[data-act=delFood]").nth(1).click()
        await page.wait_for_timeout(200)
        assert len(await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")) == 1
        await page.get_by_role("button", name="Undo").click(); await page.wait_for_timeout(300)
        assert [f["name"] for f in await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")] == ["Big pasta", "Shake"]

        # Left open past midnight: the next entry goes to the new day, which shows as Today.
        await page.clock.fast_forward("00:05:00")
        await page.goto(BASE + "/#today"); await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(400)
        await expect(page.locator("main")).to_contain_text("Today")
        await manual(page, name="Oats", cal="300", protein="10", carbs="50", fat="6")
        assert [f["name"] for f in (await page.evaluate("async () => (await RWDB.get('meals','2026-12-10'))") or [])] == ["Oats"]
        assert len(await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")) == 2

        # Looking back at yesterday stays on yesterday (does not jump to today on re-render).
        await page.locator('[data-act=fuelDay][data-d="-1"]').click(); await page.wait_for_timeout(200)
        await page.goto(BASE + "/#today"); await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(300)
        await expect(page.locator("main")).to_contain_text("Big pasta")

        # Food CSV: BeyondRep name, no NaN even for entries missing macros.
        await page.evaluate("async () => { await RWDB.put('meals','2026-12-08',[{id:'x',name:'Old entry',cal:100,src:'manual'}]); }")
        await page.reload(); await page.wait_for_timeout(500)
        await page.goto(BASE + "/#connect"); await page.wait_for_timeout(300)
        button = page.locator("[data-act=exportFood]").first
        assert await button.count(), "no food export button"
        async with page.expect_download() as dl:
            await button.click()
        d = await dl.value
        assert d.suggested_filename.startswith("beyondrep-food-"), d.suggested_filename
        text = open(await d.path()).read()
        assert "NaN" not in text and "Old entry,100,0,0,0" in text, text

        # CSV calendar days are not instants at UTC midnight. A West/East
        # Coast journal must use the literal date, not the prior local day.
        upload = page.locator("#foodCsv")
        await page.evaluate("""async()=>{
            const prior=await RWDB.get('meals','2026-12-09');
            await RWDB.put('meals','2026-12-09',[...prior,{id:'other-view',name:'Meal saved elsewhere',cal:90,src:'manual'}]);
        }""")
        content=b"Date,Food,Calories,Protein (g),Carbs (g),Fat (g)\n2026-12-09,CSV oats,150,5,28,2\n2026-12-10,CSV eggs,140,12,0,10\n2026-02-30,Invalid date,15,0,1,0\n"
        async def import_csv(data):
            await upload.set_input_files({"name":"nutrition.csv","mimeType":"text/csv","buffer":data})
        await import_csv(content)
        await expect(page.get_by_role("status").filter(has_text="Imported 2 food entries")).to_be_visible()
        after=await page.evaluate("()=>RWDB.all('meals')")
        by_day={k:[row["name"] for row in rows] for k,rows in after}
        assert by_day["2026-12-09"]==["Big pasta","Shake","Meal saved elsewhere","CSV oats"],by_day
        assert by_day["2026-12-10"]==["Oats","CSV eggs"],by_day
        assert by_day["2026-12-08"]==["Old entry"] and "Invalid date" not in str(by_day)
        await import_csv(content)
        await expect(page.get_by_role("status").filter(has_text="Imported 0 food entries")).to_be_visible()
        assert await page.evaluate("()=>RWDB.all('meals')")==after
        # Failure after the first write rolls the entire file back.
        await page.evaluate("""()=>{
          const put=IDBObjectStore.prototype.put;
          window.putFoodFixture=put;
          IDBObjectStore.prototype.put=function(row,key){
            if(this.name==='meals'&&key==='2026-12-02')throw new Error('fixture storage error');
            return put.call(this,row,key);
          };
        }""")
        await import_csv(b"Date,Food,Calories\n2026-12-01,First test entry,10\n2026-12-02,Second test entry,20\n")
        await expect(page.get_by_role("status").filter(has_text="No food entries were imported")).to_be_visible()
        await page.evaluate("()=>{IDBObjectStore.prototype.put=window.putFoodFixture;}")
        assert await page.evaluate("()=>RWDB.all('meals')")==after

        # The live journal can be older than the saved day. Manual add,
        # remove and undo must not replace the rest of that day.
        await page.goto(BASE + "/#fuel")
        await expect(page.get_by_text("CSV eggs",exact=True)).to_be_visible()
        async def saved_elsewhere(ref,label):
            await page.evaluate("""async ([id,name])=>{
              const current=await RWDB.get('meals','2026-12-10');
              await RWDB.put('meals','2026-12-10',[...current,{id,name,cal:55,src:'manual'}]);
            }""",[ref,label])
        async def saved_names():
            return await page.evaluate("async()=>(await RWDB.get('meals','2026-12-10')).map(meal=>meal.name)")
        await saved_elsewhere("external-one","Banana from another view")
        await manual(page,name="Juice",cal="100",protein="1",carbs="24",fat="0")
        all_names=["Oats","CSV eggs","Banana from another view","Juice"]
        assert await saved_names()==all_names
        await saved_elsewhere("external-two","Yogurt from another view")
        eggs=page.locator(".li").filter(has_text="CSV eggs")
        await eggs.get_by_role("button",name="Remove",exact=True).click()
        await expect(page.get_by_role("button",name="Undo",exact=True)).to_be_visible()
        assert await saved_names()==["Oats","Banana from another view","Juice","Yogurt from another view"]
        await saved_elsewhere("external-three","Salad from another view")
        await page.get_by_role("button",name="Undo",exact=True).click()
        await expect(eggs).to_be_visible()
        assert await saved_names()==["Oats","CSV eggs","Banana from another view","Juice","Yogurt from another view","Salad from another view"]

        # Clicking a stale row never deletes a newer version of that meal.
        await page.evaluate("""async()=>{
          const entries=await RWDB.get('meals','2026-12-10');
          entries.find(entry=>entry.name==='CSV eggs').name='Corrected eggs';
          await RWDB.put('meals','2026-12-10',entries);
        }""")
        await eggs.get_by_role("button",name="Remove",exact=True).click()
        await expect(page.get_by_role("status").filter(has_text="That food entry changed")).to_be_visible()
        await expect(page.get_by_text("Corrected eggs",exact=True)).to_be_visible()
        assert "Corrected eggs" in await saved_names()
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: food amounts parse (1,200 kcal, negatives), calories from macros, carb/fat totals, delete undo, past-midnight logging goes to the new day, food CSV named BeyondRep, local dates, duplicate import, atomic rollback, and cross-window edit safety")

asyncio.run(main())
