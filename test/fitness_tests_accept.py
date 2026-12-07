"""Offline custom test rules, versioned result history and safe storage."""
import asyncio,os,json
from datetime import datetime, timezone
from playwright.async_api import async_playwright,expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,accept_downloads=True)
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#fitnesstests");await page.evaluate("()=>navigator.serviceWorker.ready");await page.reload();await ctx.set_offline(True);await page.reload()
        g=page.get_by_role("region",name="Fitness test preparation")
        source_list=g.locator('details[aria-label="Official fitness test references"]')
        await source_list.locator("summary").click()
        await expect(source_list).to_contain_text("does not import their scoring tables")
        await expect(source_list.get_by_role("link")).to_have_count(9)
        await expect(source_list.get_by_role("link",name="Army Fitness Test",exact=True)).to_have_attribute("href","https://www.army.mil/aft/")
        for item in await source_list.get_by_role("link").all():
            assert await item.get_attribute("rel")=="noopener noreferrer"
        assert await page.evaluate("()=>RWDB.get('kv','fitnessTests')") is None
        # Fix the wall-clock date for the reviewed-source window. Keep timers running normally.
        await page.clock.set_fixed_time(datetime(2026, 12, 7, 15, 0, tzinfo=timezone.utc))
        await page.reload()
        await source_list.locator("summary").click()
        await source_list.get_by_role("button",name="Use female-category practice template").click()
        await expect(g.get_by_role("status")).to_contain_text("Practice draft only")
        await expect(g.locator("#ftName")).to_have_value("Coast Guard recruiting practice (female category)")
        await expect(g.locator('[data-ft-row="0"][data-ft-key="minimum"]')).to_have_value("15")
        await expect(g.locator('[data-ft-row="1"][data-ft-key="minimum"]')).to_have_value("69")
        await expect(g.locator('[data-ft-row="2"][data-ft-key="minimum"]')).to_have_value("905")
        await g.get_by_role("button",name="Save confirmed rules").click()
        await expect(g.get_by_role("alert")).to_contain_text("Confirm")
        assert await page.evaluate("()=>RWDB.get('kv','fitnessTests')") is None
        await g.get_by_role("button",name="Cancel",exact=True).click()
        await page.clock.set_fixed_time(datetime(2027, 3, 8, 15, 0, tzinfo=timezone.utc))
        await page.reload()
        await source_list.locator("summary").click()
        await expect(source_list).to_contain_text("unavailable until the source is reviewed again")
        await expect(source_list.get_by_role("button",name="Use female-category practice template")).to_have_count(0)
        await page.clock.set_fixed_time(datetime(2026, 12, 7, 15, 0, tzinfo=timezone.utc))
        await g.get_by_role("button",name="Create custom test").click()
        await g.locator("#ftName").fill("Custom fitness example")
        async def event(i,label,protocol,unit,direction,minimum):
            for k,v in [("label",label),("protocol",protocol),("minimum",minimum)]:await g.locator(f'[data-ft-row="{i}"][data-ft-key="{k}"]').fill(v)
            for k,v in [("unit",unit),("direction",direction)]:await g.locator(f'[data-ft-row="{i}"][data-ft-key="{k}"]').select_option(v)
        await event(0,"Push-ups","One minute","rep","at-least","30")
        await g.get_by_role("button",name="Add event",exact=True).click()
        await event(1,"Run","1.5 miles","s","at-most","720")
        await g.get_by_role("button",name="Save confirmed rules").click()
        await expect(g.get_by_role("alert")).to_contain_text("Confirm")
        await g.locator("#ftConfirmRules").check()
        await g.get_by_role("button",name="Save confirmed rules").click()
        await expect(g).to_contain_text("Confirmed custom rules saved")
        await g.get_by_role("button",name="Open",exact=True).click()
        await g.locator('[data-ft-reading="0"]').fill("30")
        await g.locator("#ftProtocol").check()
        await g.get_by_role("button",name="Review results").click()
        await expect(g).to_contain_text("Incomplete results")
        await g.locator('[data-ft-reading="1"]').fill("719")
        await g.get_by_role("button",name="Review results").click()
        await expect(g).to_contain_text("Reported results meet these custom thresholds")
        await g.get_by_role("button",name="Save reviewed result").click()
        await expect(g).to_contain_text("Result saved to its original rules version")
        await g.get_by_role("button",name="New rules version").click()
        await g.locator('[data-ft-row="0"][data-ft-key="minimum"]').fill("35")
        await g.locator("#ftConfirmRules").check()
        await g.get_by_role("button",name="Save confirmed rules").click()
        await expect(g.get_by_role("button",name="Open",exact=True)).to_have_count(2)
        await page.reload();await expect(g.get_by_role("button",name="Open",exact=True)).to_have_count(2)
        state=await page.evaluate("async()=>await RWDB.get('kv','fitnessTests')")
        assert len(state["tests"])==2 and len(state["results"])==1 and state["results"][0]["fingerprint"]==state["tests"][0]["fingerprint"],state
        assert state["tests"][0]["spec"]["events"][0]["minimum"]==30
        async with page.expect_download() as dl:await g.get_by_role("button",name="Export fitness tests").click()
        path=await (await dl.value).path()
        fresh=await browser.new_context(viewport={"width":390,"height":844})
        await fresh.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        q=await fresh.new_page();q.on("pageerror",lambda e:errors.append(str(e)));await q.goto(BASE+"/#fitnesstests")
        h=q.get_by_role("region",name="Fitness test preparation");await expect(h.get_by_role("button",name="Create custom test")).to_be_visible()
        await h.locator("#ftImport").set_input_files(path);await expect(h).to_contain_text("Fitness tests imported")
        imported=await q.evaluate("async()=>await RWDB.get('kv','fitnessTests')");assert imported==state
        # Point rules use the same score engine and preserve minimum event thresholds.
        await g.get_by_role("button",name="Create custom test").click()
        await g.locator("#ftName").fill("Points example")
        await g.locator("#ftMode").select_option("points")
        await event(0,"Push-ups","One minute","rep","at-least","30")
        await g.locator('[data-ft-row="0"][data-ft-key="defaultPoints"]').fill("0")
        await g.locator('[data-ft-row="0"][data-ft-key="bandText"]').fill("30,40\n40,60")
        await g.locator("#ftPassPoints").fill("40");await g.locator("#ftTiers").fill("advanced,60")
        await g.locator("#ftConfirmRules").check();await g.get_by_role("button",name="Save confirmed rules").click()
        await expect(g).to_contain_text("Confirmed custom rules saved")
        await g.get_by_role("button",name="Open",exact=True).first.click()
        await g.locator('[data-ft-reading="0"]').fill("30");await g.locator("#ftProtocol").check()
        await g.get_by_role("button",name="Review results").click();await expect(g).to_contain_text("40 points")
        await g.get_by_role("button",name="Save reviewed result").click();await expect(g).to_contain_text("Result saved")
        await g.locator("#ftBaseline").select_option(index=1)
        await g.locator("#ftGoalKind").select_option("tier");await g.locator("#ftGoalTier").select_option("advanced")
        await g.get_by_role("button",name="Compare with target").click()
        await expect(g.locator("#ftComparison")).to_contain_text("20 points needed")
        await expect(g.locator("#ftComparison")).to_contain_text("Measured target not met")
        state=await page.evaluate("async()=>await RWDB.get('kv','fitnessTests')")
        assert len(state["tests"])==3 and len(state["results"])==2,state
        # Whole-app backup includes fitness versions and results, not just a separate file.
        await page.goto(BASE+"/#settings")
        async with page.expect_download() as full:await page.locator("[data-act=backup]").first.click()
        fullpath=await (await full.value).path()
        with open(fullpath) as bf:backup=json.load(bf)
        assert backup["fitnessTests"]==state
        third=await browser.new_context(viewport={"width":390,"height":844})
        await third.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        z=await third.new_page();z.on("pageerror",lambda e:errors.append(str(e)));await z.goto(BASE+"/#settings")
        await z.locator("#restore").set_input_files(fullpath);await z.locator("#restoreConfirm").click()
        await expect(z.locator(".toast")).to_contain_text("Backup restored")
        assert await z.evaluate("async()=>await RWDB.get('kv','fitnessTests')")==state
        # Restoring an older file without fitness data must not erase newer tests.
        old=dict(backup);old.pop("fitnessTests")
        await z.locator("#restore").set_input_files({"name":"old.json","mimeType":"application/json","buffer":json.dumps(old).encode()})
        await z.locator("#restoreConfirm").click();await expect(z.locator(".toast")).to_contain_text("Backup restored")
        assert await z.evaluate("async()=>await RWDB.get('kv','fitnessTests')")==state
        # A local edit between validation and transaction causes a rejection, never a partial restore.
        await z.evaluate("""()=>{const original=RWDB.putBackup;RWDB.putBackup=async(changes,body,fit)=>{await RWDB.put('kv','fitnessTests',{...fit.next,results:[]});return original(changes,body,fit);}}""")
        await z.locator("#restore").set_input_files(fullpath);await z.locator("#restoreConfirm").click()
        await expect(z.locator(".toast")).to_contain_text("changed in another tab")
        concurrent=await z.evaluate("async()=>await RWDB.get('kv','fitnessTests')")
        assert concurrent["tests"]==state["tests"] and concurrent["results"]==[]
        assert not errors,errors
        await browser.close()
    print("PASS real app: private custom fitness test, confirmed rules, incomplete and complete scores, version history, offline, export/import")
asyncio.run(main())
