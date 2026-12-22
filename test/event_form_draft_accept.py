"""Event form keeps what you've changed when the screen redraws before you save (stored state finishing loading,
a status refresh). Before, a redraw in the first moments after opening the page put the saved event back and the
next Save stored the old one. Saving or removing the event still shows exactly what was saved."""
import asyncio, datetime, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ENGINE = os.environ.get("REPWRIGHT_BROWSER", "chromium")


async def main():
    async with async_playwright() as p:
        b = await (p.webkit.launch() if ENGINE == "webkit" else p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM")))
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
        async def route(r):
            u = r.request.url
            if u.startswith(("blob:", "data:")) or u.startswith(BASE + "/"):
                return await r.continue_()
            return await r.abort()
        await ctx.route("**/*", route)
        pg = await ctx.new_page(); pg.set_default_timeout(10000); errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        await pg.goto(BASE + "/#event")
        await pg.wait_for_function("window.RWDB && window.__rw?.state.S")
        date = (datetime.date.today() + datetime.timedelta(weeks=10)).isoformat()
        await pg.evaluate("async d=>{const S=window.__rw.state.S; S.eventGoal={event:'half-marathon',date:d,saved:Date.now()}; await RWDB.put('kv','state',S);}", date)
        await pg.reload()
        h2 = pg.locator("[aria-label='Event countdown'] h2")
        await expect(h2).to_have_text("Half marathon")

        # 1. Change the event, then the screen redraws twice before Save (as it does right after opening).
        await pg.select_option("#evType", "usmc-pft")
        await pg.evaluate("()=>{ render(); render(); }")
        assert await pg.input_value("#evType") == "usmc-pft", "a redraw put the saved event back"
        await pg.locator("#eventForm button.btn.pri").click()
        await expect(pg.locator("[aria-label='Event countdown']")).to_contain_text("official")
        assert (await pg.evaluate("async()=>(await RWDB.get('kv','state')).eventGoal.event")) == "usmc-pft"

        # 2. A strength goal typed in survives a redraw too, and the lift row stays open.
        await pg.select_option("#evType", "strength-milestone")
        await expect(pg.locator("#evLiftRow")).to_be_visible()
        await pg.fill("#evTarget", "275")
        await pg.evaluate("()=>render()")
        await expect(pg.locator("#evLiftRow")).to_be_visible()
        assert await pg.input_value("#evTarget") == "275"

        # 3. Remove event: nothing typed earlier comes back, the form is empty.
        await pg.locator("#evClear").click()
        await expect(pg.locator("[aria-label='Event countdown']")).to_have_count(0)
        await pg.evaluate("()=>render()")
        assert await pg.input_value("#evType") == "", await pg.input_value("#evType")
        assert await pg.input_value("#evTarget") in ("", None)
        assert (await pg.evaluate("async()=>(await RWDB.get('kv','state')).eventGoal")) is None
        assert not errors, errors
        await b.close()
    print(f"PASS event form draft ({ENGINE}): changes survive redraws before Save; save and remove show what was saved")


asyncio.run(main())
