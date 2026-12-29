"""The iPhone app builds the app passcode in (window.RW_NATIVE.appPass), so a tester never types it: the web app keeps
it as the saved passcode, sends it with AI requests, and Settings says it's built in instead of showing the field.
Without the native value the field still shows. No real AI call."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
READY = "()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S"
SEED = """async()=>{const s=(await RWDB.get('kv','state'))||window.__rw.state.S;
 Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{aiPass:''});await RWDB.put('kv','state',s);}"""

async def run(p, native):
    b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
    ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
    passes = []
    async def lb(r):
        u = r.request.url
        if not u.startswith(BASE+"/"): return await r.abort()
        if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":True})
        if "/api/" in u and r.request.method == "POST" and "/api/ai" in u:
            passes.append(r.request.headers.get("x-rw-pass")); return await r.fulfill(status=503, json={"error":"test"})
        return await r.continue_()
    await ctx.route("**/*", lb)
    if native:
        await ctx.add_init_script("window.RW_NATIVE={platform:'ios',version:'test',appPass:'built-in-test-pass'};")
    page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE+"/#today"); await page.wait_for_function(READY)
    await page.evaluate(SEED); await page.reload(); await page.wait_for_function(READY)
    saved = await page.evaluate("async()=>(await RWDB.get('kv','state')).settings.aiPass")
    live = await page.evaluate("()=>window.__rw.state.S.settings.aiPass")
    await page.goto(BASE+"/#settings/all")
    view = page.locator("#view")
    if native:
        assert live == "built-in-test-pass", live
        await page.wait_for_function("async()=>(await RWDB.get('kv','state')).settings.aiPass==='built-in-test-pass'")
        await expect(view).to_contain_text("built into the iPhone app")
        assert await page.locator("[data-setv=aiPass]").count() == 0
    else:
        assert live == "" and saved == "", (live, saved)
        await expect(page.locator("[data-setv=aiPass]")).to_have_count(1)
    assert not errors, errors
    await b.close()

async def main():
    async with async_playwright() as p:
        await run(p, True); print("  ok the iPhone app's built-in passcode is saved and Settings says it's built in")
        await run(p, False); print("  ok without the iPhone app, the passcode field still shows and nothing is filled in")
    print("PASS the iPhone app supplies the app passcode, so testers don't type it")
asyncio.run(main())
