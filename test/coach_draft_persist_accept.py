"""An unsent Coach message survives the app closing (AI Coach directive §40: nothing typed is lost): the draft is kept
on this device only, comes back after a reload, and is cleared once sent or when the chat is cleared. Provider-free."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
        sent = []
        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
            if r.request.method != "GET": sent.append(u); return await r.abort()
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate("async()=>{const s=window.__rw.state.S;s.imported=true;s.welcomeDismissed=true;await RWDB.put('kv','state',s);}")
        await page.goto(BASE+"/#coach")
        box = page.locator("#coachIn")
        await box.fill("How should I warm up my shoulders before")
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()")
        await page.goto(BASE+"/#coach")
        await expect(box).to_have_value("How should I warm up my shoulders before")
        print("  ok an unsent message comes back after the app reloads")
        await box.fill("I hurt my shoulder")
        await box.press("Enter")
        await expect(page.locator("#chat .msg.u").last).to_contain_text("I hurt my shoulder")
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()")
        await page.goto(BASE+"/#coach")
        await expect(box).to_have_value("")
        print("  ok a sent message is not restored")
        await box.fill("half typed")
        await page.locator("[data-act=clearChat]").click()
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()")
        await page.goto(BASE+"/#coach")
        await expect(box).to_have_value("")
        assert not errors, errors
        assert not any("draft" in u for u in sent), sent
        print("PASS Coach draft survives a reload and clears when sent or the chat is cleared")
        await b.close()
asyncio.run(main())
