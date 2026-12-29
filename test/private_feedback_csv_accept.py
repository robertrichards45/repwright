"""Only explicitly exporting the private file includes workout notes."""
import asyncio
import csv
import os
from pathlib import Path
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
CHROMIUM=os.environ.get("REPWRIGHT_CHROMIUM")

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=CHROMIUM)
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,accept_downloads=True)
        external=[]
        async def route(r):
            if r.request.url.startswith(BASE+"/"):
                await r.continue_()
            else:
                external.append(r.request.url); await r.abort()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        downloads=[]
        errors=[]
        page.on("download",lambda d:downloads.append(d))
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#settings/data")
        await page.get_by_role("button",name="Private notes (CSV)",exact=True).wait_for()
        await page.evaluate("""async () => {
          const t=Date.now()-120000;
          await RWDB.put('sessions','notes',{id:'notes',source:'repwright',name:'Workout notes fixture',
            start:t,end:t+59000,dateOnly:true,recordedDate:'2026-10-14',setCount:1,volumeLb:100,prs:[],workoutNote:'Next time, slow down',
            coachReview:{status:'ready',summary:'Generated advice not exported'},exercises:[
              {uid:'e',exId:'bench',name:'Bench press',kind:'strength',feedback:{effort:'easy',note:'Exercise felt fine'},
                sets:[{id:'s',done:true,t:'n',w:'100',r:'1',u:'lb',hr:'151',feedback:{effort:'hard',stoppedEarly:true,note:'=1+1\\r\\nPrivate note'}}]}]});
          const regular=new Date(2026,9,15,12).getTime();
          await RWDB.put('sessions','regular-notes',{id:'regular-notes',name:'Timed notes fixture',
            start:regular,end:regular+59000,workoutNote:'Regular workout note',exercises:[]});
        }""")
        await page.reload()
        async with page.expect_download() as original:
            await page.get_by_role("button",name="Sets (CSV)",exact=True).click()
        default_csv=Path(await (await original.value).path()).read_text()
        assert "2026-10-14" in default_csv and "Regular workout note" not in default_csv
        assert "Exercise felt fine" not in default_csv and "Private note" not in default_csv and "Next time, slow down" not in default_csv

        await page.get_by_role("button",name="Private notes (CSV)",exact=True).click()
        await expect(page.get_by_role("heading",name="Download private training notes?")).to_be_visible()
        await expect(page.get_by_text("This saves 4 entries",exact=False)).to_be_visible()
        assert len(downloads)==1
        await page.get_by_role("button",name="Cancel",exact=True).click()

        await page.get_by_role("button",name="Private notes (CSV)",exact=True).click()
        async with page.expect_download() as private:
            await page.get_by_role("button",name="Download notes CSV",exact=True).click()
        artifact=await private.value
        assert artifact.suggested_filename.startswith("beyondrep-private-training-notes-")
        path=await artifact.path()
        with Path(path).open(newline="") as handle:
            rows=list(csv.DictReader(handle))
        assert [x["scope"] for x in rows]==["workout","exercise","set","workout"], rows
        assert [x["date"] for x in rows]==["2026-10-14"]*3+["2026-10-15"], rows
        assert [x["note"] for x in rows]==["Next time, slow down","Exercise felt fine","'=1+1\nPrivate note","Regular workout note"]
        assert rows[2]["set"]=="1" and rows[2]["effort"]=="Too hard" and rows[2]["stopped_early"]=="yes"
        assert "151" not in Path(path).read_text() and "Generated advice not exported" not in Path(path).read_text()
        assert not errors,errors
        await browser.close()
    print("PASS private CSV: explicit download, note scopes and safe spreadsheet text, ordinary export unchanged.")

asyncio.run(main())
