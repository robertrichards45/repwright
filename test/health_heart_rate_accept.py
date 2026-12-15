"""iPhone app with Apple Watch heart-rate import on: cardio sets in Train show no heart-rate typing boxes and say the
reading comes from Apple Health (with the imported value when there is one). The web app, and the iPhone app with
the import off, keep the boxes. All non-loopback traffic blocked."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async ([since, hr]) => {
  const now = Date.now(), state = (await RWDB.get('kv','state')) ?? JSON.parse(JSON.stringify(window.__rw.state.S));
  Object.assign(state, {welcomeDismissed:true});
  Object.assign(state.settings, {autoHeartRateSince:since, aiConsent:false, guideAutoStart:false, readinessCheckIn:false});
  const sets = [{id:'a', t:'n', done:!!hr, at:now - 60000, ...(hr ? {hr, hrSource:'health'} : {})}, {id:'b', t:'n'}];
  await RWDB.put('kv','state', state);
  await RWDB.put('kv','active', {id:'hr-'+now, name:'Bike', start:now - 120000, swaps:[], exercises:[
    {uid:'bike', exId:'spin-bike-steady', name:'Spin bike — steady', kind:'cardio', target:{sets:2, reps:'10 min', rest:60}, sets}]});
}"""

async def run(browser, native, since, hr):
    ctx = await browser.new_context(viewport={"width":390, "height":844}, service_workers="block")
    async def local(r):
        if not r.request.url.startswith(BASE + "/"): return await r.abort()
        if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True, "ai":False, "passcode":False})
        return await r.continue_()
    await ctx.route("**/*", local)
    if native: await ctx.add_init_script("window.RW_NATIVE={platform:'ios',heartRateAuto:true,heartRateImport:true};")
    page = await ctx.new_page(); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE + "/#train")
    await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
    await page.evaluate(SEED, [since, hr])
    await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.ACTIVE")
    await page.goto(BASE + "/#train")
    boxes = page.locator('[data-in="hr"]')
    note = page.locator("[data-hr-health]")
    assert not errors, errors
    return ctx, boxes, note

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx, boxes, note = await run(browser, True, 1, 0)
        await expect(boxes).to_have_count(0); await expect(note).to_contain_text("comes from Apple Health after you log each set")
        print("  ok iPhone app, import on: no heart-rate boxes, says it comes from Apple Health"); await ctx.close()
        ctx, boxes, note = await run(browser, True, 1, 142)
        await expect(boxes).to_have_count(0); await expect(note).to_contain_text("Set 1: 142 bpm from Apple Health")
        print("  ok iPhone app, import on: shows the imported reading"); await ctx.close()
        ctx, boxes, note = await run(browser, True, 0, 0)
        await expect(boxes).to_have_count(2); await expect(note).to_have_count(0)
        print("  ok iPhone app, import off: boxes stay"); await ctx.close()
        ctx, boxes, note = await run(browser, False, 1, 0)
        await expect(boxes).to_have_count(2); await expect(note).to_have_count(0)
        print("  ok web app: boxes stay"); await ctx.close()
        await browser.close()
        print("PASS Apple Watch heart-rate import hides the typing boxes in the iPhone app only")

asyncio.run(main())
