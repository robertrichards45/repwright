"""Actual app: optional nutrition review, explicit completeness, read-only results, age gate."""
import asyncio,os,re
from pathlib import Path
from playwright.async_api import async_playwright,expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844})
        old_ready=asyncio.Event()
        release_old=asyncio.Event()
        looked_up=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if "/api/barcode/" not in r.request.url:
                return await r.continue_()
            code=r.request.url.rsplit("/",1)[-1]
            looked_up.append(code)
            if code=="12345678":
                old_ready.set()
                await release_old.wait()
            try:
                return await r.fulfill(json={"name":"Old product" if code=="12345678" else "Verified label fixture","serving":"100 g",
                    "nutrition":{"cal":200,"protein":10,"carbs":20,"fat":8}})
            except Exception:
                # The first request is deliberately cancelled by editing the code.
                if code!="12345678":raise
        await ctx.route("**/*",route)
        page=await ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#today")
        shortcut=page.get_by_role("region",name="Nutrition shortcut")
        await expect(shortcut.get_by_role("link",name="Open Nutrition")).to_be_visible()
        assert await page.evaluate("""()=>document.querySelector('[aria-label="Next session"]').nextElementSibling.getAttribute("aria-label")""")=="Nutrition shortcut"
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.evaluate("""async()=>{const st=await RWDB.get('kv','state')||window.__rw.state.S;await RWDB.put('kv','state',{...st,pause:{from:Date.now(),why:'fixture'}})}""")
        await page.reload()
        await expect(page.get_by_text("PROGRAM PAUSED",exact=True)).to_be_visible()
        await expect(shortcut.get_by_role("link",name="Open Nutrition")).to_be_visible()
        await page.evaluate("""async()=>{const st=await RWDB.get('kv','state');await RWDB.put('kv','state',{...st,settings:{...st.settings,nutritionOn:false}})}""")
        await page.reload()
        await expect(page.get_by_text("PROGRAM PAUSED",exact=True)).to_be_visible()
        await expect(shortcut).to_have_count(0)
        await page.evaluate("""async()=>{const st=await RWDB.get('kv','state');await RWDB.put('kv','state',{...st,pause:null,settings:{...st.settings,nutritionOn:true}})}""")
        await page.reload()
        await ctx.set_offline(True)
        await shortcut.get_by_role("link",name="Open Nutrition").click()
        await expect(page.get_by_text("Training & nutrition check-in",exact=True)).to_be_visible()
        await ctx.set_offline(False)
        await page.evaluate("""async()=>{let st=await RWDB.get('kv','state')||{};st.settings={...(st.settings||{}),bodyOn:true,nutritionOn:true};st.profile={...(st.profile||{}),age:30,foodPreferences:{calories:2200,protein:150}};const today=new Date();const ymd=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');const dates=[1,2,3,7].map(n=>{const d=new Date(today);d.setDate(d.getDate()-n);return ymd(d)});st.body=RWBody.mergeDay([],
          dates[3],{weight:{value:210,unit:'lb',method:'scale'},bodyFatPct:{value:24,unit:'%',method:'bia'}},ymd(today));st.body=RWBody.mergeDay(st.body,ymd(today),{weight:{value:207,unit:'lb',method:'scale'},bodyFatPct:{value:23,unit:'%',method:'bia'}},ymd(today));await RWDB.put('kv','state',st);for(const d of dates.slice(0,3))await RWDB.put('meals',d,[{id:d,name:'Example meal',cal:2100,protein:150,carbs:200,fat:80,src:'AI estimate'}]);}""")
        await page.reload()
        g=page.get_by_role("region",name="Training and nutrition review")
        await expect(g).to_be_visible()
        await g.get_by_text("Review my records",exact=True).click()
        await g.locator("#nrRun").click()
        await expect(g.locator("#nrOutput")).to_contain_text("unavailable")
        await g.locator("#nrEligible").check()
        await g.locator("#nrGoal").select_option("cut")
        await g.locator("#nrRun").click()
        await expect(g.locator("#nrOutput")).to_contain_text("Not enough confirmed days")
        for item in await g.locator("[data-nr-date]:enabled").all():await item.check()
        before=await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','state'))")
        await g.locator("#nrRun").click()
        await expect(g.locator("#nrOutput")).to_contain_text("2100 kcal/day")
        await expect(g.locator("#nrOutput")).to_contain_text("-3 lb")
        await expect(g.locator("#nrOutput")).to_contain_text("-1 percentage points")
        await expect(g.locator("#nrOutput")).to_contain_text("3 estimated food entries")
        await expect(g.locator("#nrOutput")).to_contain_text("No targets or plans have changed")
        await g.locator("#nrWindow").select_option("28")
        await expect(g.locator("#nrOutput")).to_be_empty()
        await expect(g.locator("[data-nr-date]")).to_have_count(28)
        await expect(g.locator("[data-nr-date]:checked")).to_have_count(3)
        await g.locator("#nrRun").click()
        await expect(g.locator("#nrOutput")).to_contain_text("3/28 days have food entries")
        await expect(g.locator("#nrOutput")).to_contain_text("shown separately from this food and workout window")
        await g.locator("[data-nr-date]:checked").first.uncheck()
        await expect(g.locator("#nrOutput")).to_be_empty()
        await g.locator("#nrRun").click()
        await expect(g.locator("#nrOutput")).to_contain_text("Not enough confirmed days")
        assert before==await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','state'))")
        await page.evaluate("""async()=>{const st=await RWDB.get('kv','state');st.profile.age=16;await RWDB.put('kv','state',st)}""")
        await page.reload()
        await expect(page.get_by_text("Adult personalized measurement and food-target review is unavailable",exact=False)).to_be_visible()
        await page.get_by_role("button",name="Scan barcode").click()
        dialog=page.get_by_role("dialog",name="Scan a food barcode")
        code=dialog.get_by_label("Barcode number")
        lookup=dialog.get_by_role("button",name="Look up product")
        photo=dialog.locator("#rwBarcodeFile")
        await photo.set_input_files({"name":"blurred.png","mimeType":"image/png","buffer":b"not an image"})
        await expect(dialog.get_by_text("Couldn’t read the barcode",exact=False)).to_be_visible()
        await photo.set_input_files(str(Path(__file__).with_name("fixtures")/"synthetic-nutrition-barcode.png"))
        await expect(code).to_have_value("9876543210128")
        await expect(dialog.get_by_text("Barcode found. Tap Look up product.",exact=True)).to_be_visible()
        assert looked_up==[]
        await code.fill("12345678")
        await lookup.click()
        await asyncio.wait_for(old_ready.wait(),timeout=5)
        await code.fill("98765432")
        await lookup.click()
        await expect(dialog.get_by_text("Verified label fixture",exact=True)).to_be_visible()
        release_old.set()
        await expect(dialog.get_by_text("Old product",exact=True)).to_have_count(0)
        await code.fill("98765431")
        await expect(dialog.get_by_role("button",name="Log reviewed serving")).to_have_count(0)
        await ctx.set_offline(True)
        await lookup.click()
        await expect(dialog.get_by_text("Product lookup needs a connection",exact=False)).to_be_visible()
        assert looked_up==["12345678","98765432"]
        await ctx.set_offline(False)
        await lookup.click()
        await expect(dialog.get_by_text("Verified label fixture",exact=True)).to_be_visible()
        target_day=re.search(r"\d{4}-\d{2}-\d{2}",await dialog.inner_text()).group()
        # A different tab can append between review and confirmation; preserve both entries.
        await page.evaluate("""async d=>{await RWDB.put('meals',d,[{id:'elsewhere',name:'Already logged',cal:45,protein:0,carbs:10,fat:0}]);}""",target_day)
        await dialog.get_by_label("Amount eaten (grams)").fill("50")
        await dialog.get_by_role("button",name="Log reviewed serving").click()
        await expect(dialog).to_have_count(0)
        logged=await page.evaluate("d=>RWDB.get('meals',d)",target_day)
        assert [(x["name"],x["cal"]) for x in logged]==[("Already logged",45),("Verified label fixture (50 g)",100)]
        assert looked_up==["12345678","98765432","98765431"]
        assert not errors,errors
        await b.close()
    print("PASS Chromium: read-only nutrition review and age gate; local barcode photo retry, stale/offline lookup protection, explicit same-day save")
asyncio.run(main())
