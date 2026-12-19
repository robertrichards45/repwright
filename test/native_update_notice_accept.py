"""iPhone build update notice (owner directive item 7). An older iPhone build that lacks what the current web app relies
on sees one Today card naming what the update adds and how to get it (TestFlight → Update); dismissing it keeps it
away until a different gap appears; the latest build, the browser and an active workout never show it. Simulated."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def page_for(b, native):
    ctx = await b.new_context(viewport={"width":390, "height":844}, service_workers="block")
    await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") and "/api/" not in r.request.url else r.abort())
    if native is not None:
        await ctx.add_init_script(f"window.RW_NATIVE={native};window.ReactNativeWebView={{postMessage:()=>{{}}}};")
    pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
    await pg.goto(BASE + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
    await pg.evaluate("async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});await RWDB.put('kv','state',s);}")
    await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(500)
    return ctx, pg, errors
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx, pg, errors = await page_for(b, "{platform:'ios',version:'1.4.0',watch:true}")
        card = pg.locator("#nativeUpdate")
        await expect(card).to_be_visible()
        await expect(card).to_contain_text("Apple Health retries"); await expect(card).to_contain_text("Apple Watch")
        await expect(card).to_contain_text("TestFlight")
        await card.locator('[data-act="dismissNativeUpdate"]').click()
        await expect(card).to_have_count(0)
        await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(400)
        await expect(pg.locator("#nativeUpdate")).to_have_count(0)
        # A different gap (no watch, so only the Health item) is a new notice.
        await pg.add_init_script("window.RW_NATIVE.watch=false;")
        await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(400)
        await expect(pg.locator("#nativeUpdate")).to_be_visible()
        await expect(pg.locator("#nativeUpdate")).not_to_contain_text("Apple Watch")
        # Never during a workout.
        await pg.evaluate("async()=>{await RWDB.put('kv','active',{id:'n1',name:'Upper A',start:Date.now()-60000,restEnd:0,swaps:[],exercises:[]});}")
        await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE"); await pg.wait_for_timeout(400)
        await expect(pg.locator("#nativeUpdate")).to_have_count(0)
        assert not errors, errors; await ctx.close()
        # The latest build, a latest build made without the widget (flag present but false), and the browser.
        for native in ("{platform:'ios',version:'1.7.0',watch:true,deviceChecks:true,watchKeyV2:true,liveActivity:true}",
                       "{platform:'ios',version:'1.7.0',watch:true,deviceChecks:true,watchKeyV2:true,liveActivity:false}", None):
            ctx, pg, errors = await page_for(b, native)
            await expect(pg.locator("#nativeUpdate")).to_have_count(0)
            assert not errors, errors; await ctx.close()
        await b.close()
    print("PASS native update notice: shown to older iPhone builds with what the update adds, dismissible per gap, never in the browser, the latest build or a workout")
asyncio.run(main())
