"""Chromium acceptance: exercise demonstrations (RW-P55.02/03). The animated demo opens from the library,
from the active workout in one tap and through the Coach entry point, and never changes the workout,
its sets or its timer. Synthetic data, no network beyond the local server."""
import asyncio, json, os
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
        await page.goto(BASE + "/#today")
        await page.get_by_role("button", name="Start blank workout", exact=True).wait_for()

        # Library: demo tag, full instruction screen with the animated figure and the written record.
        await page.goto(BASE + "/#library"); await page.wait_for_timeout(300)
        rec = await page.evaluate("()=>RWDemo.record('back-squat')")
        assert rec["demo"]["state"] == "review" and rec["breathing"] and rec["primary"] == ["quads"], rec
        assert rec["stabilizers"] and rec["safety"] and rec["movement"], rec
        assert (await page.evaluate("()=>RWDemo.record('sled-push').demo.state")) == "missing"
        await page.evaluate("()=>RWDemo.open('Back squat',{focus:'muscles'})")
        guide = page.get_by_role("dialog", name="Back squat")
        await expect(guide.locator("canvas.demo-canvas")).to_be_visible()
        await expect(guide.locator(".demo-review")).to_have_text("Awaiting expert review")
        for heading in ["Breathing and tempo", "Muscles", "Safety"]:
            await expect(guide.get_by_role("heading", name=heading, exact=True)).to_be_visible() if heading == "Muscles" else await expect(guide.get_by_role("heading", name=heading, exact=True)).to_have_count(1)
        await expect(guide.locator(".muscle-map .mm-pr").first).to_be_attached()
        # Controls: pause, slow motion and camera angles.
        await guide.get_by_role("button", name="Pause demonstration").click()
        await expect(guide.get_by_role("button", name="Play demonstration")).to_be_visible()
        await guide.get_by_role("button", name="Side", exact=True).click()
        await expect(guide.get_by_role("button", name="Side", exact=True)).to_have_attribute("aria-pressed", "true")
        await guide.get_by_role("button", name="Playback speed").click()
        await expect(guide.get_by_role("button", name="Playback speed")).to_have_text("½×")
        drawn = await page.evaluate("""()=>{const c=document.querySelector('#sheet canvas.demo-canvas');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
          let lit=0;for(let i=0;i<d.length;i+=40)if(d[i]+d[i+1]+d[i+2]>300)lit++;return lit;}""")
        assert drawn > 20, f"figure not drawn ({drawn})"
        await guide.get_by_role("button", name="Close", exact=True).click()
        await expect(page.locator("#sheet")).to_have_count(0)

        # Coach entry point: text requests parse into demo actions.
        intent = await page.evaluate("()=>RWDemo.intent('Hey Coach, show me from the side and slow it down')")
        assert intent == {"action": "show", "view": "side", "speed": 0.5, "focus": None}, intent

        # Active workout: one tap from the exercise, nothing about the workout changes, back returns focus.
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill("Back squat")
        await page.locator('#pickList [data-pick="back-squat"]').first.click(); await page.wait_for_timeout(300)
        before = await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','active'))")
        show = page.get_by_role("button", name="Show me how to do Back squat")
        await show.click()
        quick = page.get_by_role("dialog", name="Back squat")
        await expect(quick.locator("canvas.demo-canvas")).to_be_visible()
        await expect(quick).to_contain_text("Your workout, sets and timer keep running")
        await page.wait_for_timeout(600)
        assert await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','active'))") == before
        await quick.get_by_role("button", name="Full instructions").click()
        full = page.get_by_role("dialog", name="Back squat")
        await expect(full.get_by_role("heading", name="Breathing and tempo")).to_have_count(1)
        await full.get_by_role("button", name="Back to workout").click()
        await expect(page.locator("#sheet")).to_have_count(0)
        await expect(page.get_by_role("button", name="Back squat", exact=True)).to_be_focused()
        # Coach can open the current exercise without naming it.
        res = await page.evaluate("()=>RWDemo.open(null,{view:'rear'})")
        assert res["ok"] and res["exercise"] == "Back squat" and res["demo"] == "playing", res
        await expect(page.get_by_role("dialog", name="Back squat").get_by_role("button", name="Rear", exact=True)).to_have_attribute("aria-pressed", "true")
        assert await page.evaluate("()=>RWDemo.control('speed',0.5)")
        await page.get_by_role("button", name="Back to workout").click()
        assert await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','active'))") == before

        # Reduced motion starts paused on the first position.
        rctx = await browser.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce", service_workers="block")
        await rctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        rp = await rctx.new_page(); rp.on("pageerror", lambda e: errors.append(str(e)))
        await rp.goto(BASE + "/#library"); await rp.wait_for_timeout(600)
        await rp.evaluate("()=>RWDemo.open('Pull-up')")
        await expect(rp.get_by_role("button", name="Play demonstration")).to_be_visible()
        await rctx.close()
        await browser.close()
    assert not errors, errors
    print("PASS exercise demonstrations")

asyncio.run(main())
