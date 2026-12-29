"""Real application browser acceptance: body entries, undo, backup, offline and conflict protection."""
import asyncio, json, os
from pathlib import Path
from playwright.async_api import async_playwright, expect
from unfold import UNFOLD
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
CHROMIUM=os.environ.get("REPWRIGHT_CHROMIUM")
async def state(page):
    return await page.evaluate("async () => await RWDB.get('kv','state')")
async def save(page):
    button=page.get_by_role("button",name="Save measurements",exact=True)
    old=await button.element_handle()
    await button.click()
    await old.wait_for_element_state("hidden")
    await expect(page.locator(".toast")).to_contain_text("Measurements saved")
async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=CHROMIUM)
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,accept_downloads=True)
        await ctx.add_init_script(UNFOLD)
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await ctx.new_page(); page.set_default_timeout(10000)
        errors=[]; page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#progress")
        await page.get_by_role("link",name="Body measurements",exact=True).click()
        await expect(page.locator("#bodyDate")).to_be_visible()
        today=await page.locator("#bodyDate").input_value()
        earlier=await page.evaluate("""() => {const d=new Date();d.setDate(d.getDate()-7);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}""")
        await page.wait_for_function("()=>{const d=document.querySelector('#bodyOptional');if(d)d.open=true;return !!d}"); await page.wait_for_function("()=>{const d=document.querySelector('#bodyMethods');if(d)d.open=true;return !!d}"); await page.locator("#bodyDate").fill(earlier)
        await page.locator("#b_weight").fill("210")
        await page.locator("#bodyWeightMethod").select_option("scale")
        await page.locator("#b_bodyFatPct").fill("24")
        await page.locator("#bodyFatMethod").select_option("bia")
        await save(page)
        await page.locator("#b_weight").fill("207")
        await page.locator("#bodyWeightMethod").select_option("scale")
        await save(page)
        await page.locator("#b_bodyFatPct").fill("23")
        await page.locator("#bodyFatMethod").select_option("bia")
        await save(page)
        st=await state(page); assert st["body"][0]["weight"]==207 and st["body"][0]["bodyFatPct"]==23 and len(st["body"])==2,st["body"]
        await expect(page.locator("main")).to_contain_text("-3 lb")
        await expect(page.locator("main")).to_contain_text("-1 percentage points")
        # A failed write retains the draft and must never claim success.
        await page.locator("#b_waist").fill("42")
        await page.evaluate("() => {window.bodyWrite=RWDB.compareAndPutBody;RWDB.compareAndPutBody=async()=>{throw Error('fixture write failure')}}")
        await page.get_by_role("button",name="Save measurements",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Couldn't save")
        await expect(page.locator("#b_waist")).to_have_value("42")
        assert "waist" not in (await state(page))["body"][0]
        await page.evaluate("() => {RWDB.compareAndPutBody=window.bodyWrite}")
        await save(page)
        await page.locator(".toast button").click()
        await expect(page.locator(".toast")).to_contain_text("undone")
        assert "waist" not in (await state(page))["body"][0]
        # Same-day updates from another tab must not be overwritten by a stale form.
        other=await ctx.new_page(); await other.goto(BASE+"/#body")
        await expect(other.locator("#bodyDate")).to_be_visible()
        await other.locator("#b_neck").fill("16"); await save(other)
        await page.locator("#b_waist").fill("43")
        await page.get_by_role("button",name="Save measurements",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("another tab")
        assert (await state(page))["body"][0]["neck"]==16 and "waist" not in (await state(page))["body"][0]
        # An unrelated settings save from a stale tab must not erase the newer reading.
        await page.evaluate("""async () => {const s=await RWDB.get("kv","state");s.body=s.body.map(r=>{const copy={...r};delete copy.neck;return copy;});s.settings={...s.settings,restDefault:90};await RWDB.putStatePreservingBody(s)}""")
        assert (await state(page))["body"][0]["neck"]==16
        await page.reload(); await expect(page.locator("#bodyDate")).to_be_visible()
        delete_day=page.get_by_role("button",name="Delete measurements for "+today)
        before=(await state(page))
        await delete_day.click()
        review=page.get_by_role("dialog",name="Delete measurements for "+today+"?")
        await expect(review).to_be_visible()
        assert (await state(page))["body"]==before["body"]
        await review.get_by_role("button",name="Cancel",exact=True).click()
        assert (await state(page))["body"]==before["body"]
        await delete_day.click()
        await other.locator("#b_neck").fill("17"); await save(other)
        await review.get_by_role("button",name="Delete this entry",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("another tab")
        after_peer=(await state(page))
        assert after_peer["body"][0]["neck"]==17 and after_peer["body"][1]==before["body"][1]
        await other.close(); await page.reload(); await expect(page.locator("#bodyDate")).to_be_visible()
        await delete_day.click()
        await review.get_by_role("button",name="Delete this entry",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("deleted")
        removed=(await state(page))
        assert removed["body"]==after_peer["body"][1:] and removed["profile"]==after_peer["profile"]
        await page.locator(".toast button").click()
        await expect(page.locator(".toast")).to_contain_text("restored")
        assert (await state(page))["body"]==after_peer["body"]
        # Local service worker preserves manual measurement entry offline.
        await page.evaluate("() => navigator.serviceWorker.ready")
        await page.reload(); await expect(page.locator("#bodyDate")).to_be_visible()
        await ctx.set_offline(True); await page.reload()
        await expect(page.locator("#bodyDate")).to_be_visible()
        await page.locator("#b_waist").fill("42"); await save(page)
        assert (await state(page))["body"][0]["waist"]==42
        await ctx.set_offline(False)
        await page.goto(BASE+"/#settings/all")
        async with page.expect_download() as dl:
            await page.locator("[data-act=backup]").first.click()
        path=await (await dl.value).path()
        backup=json.loads(Path(path).read_text())
        assert backup["state"]["body"]==(await state(page))["body"]
        fresh=await browser.new_context(viewport={"width":390,"height":844})
        await fresh.add_init_script(UNFOLD)
        await fresh.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        restored=await fresh.new_page();restored.on("pageerror",lambda e:errors.append(str(e)))
        await restored.goto(BASE+"/#settings/all")
        await restored.locator("#restore").set_input_files(path)
        await restored.locator("#restoreConfirm").click()
        await expect(restored.locator(".toast")).to_contain_text("Backup restored")
        assert (await state(restored))["body"]==backup["state"]["body"]
        # Restoring again with a conflicting local weight keeps the local measurement.
        await restored.goto(BASE+"/#body");await restored.locator("#b_weight").fill("206");await restored.locator("#bodyWeightMethod").select_option("scale");await save(restored)
        await restored.goto(BASE+"/#settings/all");await restored.locator("#restore").set_input_files(path);await restored.locator("#restoreConfirm").click()
        await expect(restored.locator(".toast")).to_contain_text("conflicting measurement fields")
        assert (await state(restored))["body"][0]["weight"]==206
        # Optional measurements have their own comparisons, using only like methods.
        await restored.goto(BASE+"/#body")
        await expect(restored.locator("#bodyDate")).to_be_visible()
        first, middle, latest=await restored.evaluate("""() => [14,7,0].map(n => {
            const d=new Date(); d.setDate(d.getDate()-n);
            return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
        })""")
        for date,left,right,method in [(first,"15","17","tape"),(middle,"14","16","tape"),(latest,"13","18","clinical")]:
            await restored.locator("#bodyDate").fill(date)
            if not await restored.locator("#b_leftArm").is_visible():
                await restored.locator("#bodyOptional summary").click()
            await restored.locator("#b_leftArm").fill(left)
            await restored.locator("#b_rightArm").fill(right)
            await restored.locator("#bodyLengthMethod").select_option(method)
            await save(restored)
        additional=restored.get_by_text("More measurement trends",exact=True)
        await additional.click()
        left=restored.get_by_role("region",name="Left upper arm",exact=True)
        await expect(left).to_contain_text("No comparable previous reading")
        await expect(left).not_to_contain_text("since baseline")
        await expect(restored.get_by_role("region",name="Left thigh",exact=True)).to_have_count(0)
        # Correct only today's left arm's method. The right arm remains clinical.
        if not await restored.locator("#b_leftArm").is_visible():
            await restored.locator("#bodyOptional summary").click()
        await restored.locator("#b_leftArm").fill("13")
        await restored.locator("#bodyLengthMethod").select_option("tape")
        await save(restored)
        if not await left.is_visible():
            await additional.click()
        await expect(left).to_contain_text("-1 in since previous matching-method reading")
        await expect(left).to_contain_text("-2 in since baseline")
        right=restored.get_by_role("region",name="Right upper arm",exact=True)
        await expect(right).to_contain_text("No comparable previous reading")
        await expect(left.get_by_role("img",name="Left upper arm (in) trend")).to_be_visible()
        assert (await state(restored))["body"][0]["measurementMeta"]["rightArm"]["method"]=="clinical"
        # Legacy data can contain duplicate readings or dates entered in the future.
        before=await restored.evaluate("""async()=>{
          const cfg=await RWDB.get('kv','state');
          const day=n=>{const d=new Date();d.setDate(d.getDate()+n);
            return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
          const rows=[[-6,205],[-4,300],[-4,350],[-1,200],[2,900]].map(([n,weight])=>({
            date:day(n),weight,measurementMeta:{weight:{original:weight,unit:'lb',method:'scale',source:'manual'}}}));
          await RWDB.put('kv','state',{...cfg,settings:{...cfg.settings,bodyWeightUnit:'lb'},body:rows});
          return rows;
        }""")
        await restored.reload()
        trend=restored.get_by_role("region",name="Weight",exact=True)
        await expect(trend).to_contain_text("Latest: 200 lb")
        await expect(trend).to_contain_text("-5 lb since previous matching-method reading")
        await expect(trend).to_contain_text("Future or duplicate readings")
        for excluded in ("300 lb","350 lb","900 lb"):
            await expect(trend).not_to_contain_text(excluded)
        await expect(trend.locator("#bodyChart_weight circle")).to_have_count(2)
        await expect(restored.get_by_text("Weight: 900 lb",exact=True)).to_be_visible()
        assert (await state(restored))["body"]==before
        assert not errors,errors
        await browser.close()
    print("PASS real app: Body UI, partial saves, units, trend math, failed write, cross-tab conflict, undo, offline, backup roundtrip")
asyncio.run(main())
