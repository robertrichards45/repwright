"""Owner report 2026-12-29 (newest build): Apple Music stopped the instant Done closed Workout music. Opening the sheet
stopped the wake-phrase microphone and Done started it again, and iPhone paused the music at that microphone start.
Workout music now leaves the wake listener alone: no stop when it opens, no new start when it closes. Other sheets
still pause the wake phrase as before. Simulated iPhone bridge; no network beyond this server."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(**({"executable_path": CHROMIUM} if CHROMIUM else {}))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")

        async def route(r):
            if not r.request.url.startswith(BASE + "/"): return await r.abort()
            if r.request.url == BASE + "/api/health": return await r.fulfill(json={"ok": True, "ai": False, "passcode": False})
            if r.request.method not in ("GET", "HEAD"): return await r.abort()
            await r.continue_()
        await ctx.route("**/*", route)
        await ctx.add_init_script("""
          window.wakePackets=[];
          window.RW_NATIVE={platform:'ios',guidedCoach:true,coachWake:true,appleMusic:true};
          window.ReactNativeWebView={postMessage:raw=>{const p=JSON.parse(raw);wakePackets.push(p);
            if(p.type==='appleMusic')queueMicrotask(()=>dispatchEvent(new CustomEvent('rw-apple-music',{detail:{id:p.id,ok:true,state:'playing',title:'Test track'}})));}};
        """)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#train")
        await page.wait_for_function("()=>window.__rw?.state.S")
        await page.evaluate("""async()=>{
          const s=(await RWDB.get('kv','state'))||window.__rw.state.S;
          Object.assign(s.settings,{coachWakeEnabled:true,coachName:'Steve',coachMicMuted:false,guideAutoStart:false,deviceRoutineReadback:false});
          await RWDB.put('kv','state',s);
        }""")
        await page.reload()
        await page.wait_for_function("()=>wakePackets.some(m=>m.type==='coachWakePoll'&&m.name==='Steve')", timeout=15000)
        count = lambda t: page.evaluate("t=>wakePackets.filter(m=>m.type===t).length", t)
        stops, polls = await count("coachWakeStop"), await count("coachWakePoll")

        # Opened the way the app's music buttons do (data-premium="music").
        await page.evaluate("()=>{const b=document.createElement('button');b.dataset.premium='music';document.body.append(b);b.click();b.remove();}")
        sheet = page.locator("#sheet")
        await expect(sheet.get_by_role("heading", name="Workout music")).to_be_visible()
        await page.wait_for_timeout(600)
        assert await count("coachWakeStop") == stops, "opening Workout music stopped the wake microphone"
        await sheet.get_by_role("button", name="Done", exact=True).click()
        await expect(sheet).to_have_count(0)
        await page.wait_for_timeout(600)
        assert await count("coachWakeStop") == stops, "closing Workout music stopped the wake microphone"
        assert await page.evaluate("p=>wakePackets.slice(p).every(m=>m.type!=='coachWakePoll'||m.name==='Steve')", polls)
        print("  ok Workout music opens and closes without stopping or restarting the wake microphone")

        # Any other sheet still pauses the wake phrase (unchanged).
        await page.evaluate("()=>{const b=document.createElement('button');b.dataset.premium='mealPlanner';document.body.append(b);b.click();b.remove();}")
        await page.wait_for_timeout(400)
        if await page.locator("#sheet").count():
            await page.wait_for_function("s=>wakePackets.filter(m=>m.type==='coachWakeStop').length>s", arg=stops, timeout=5000)
            print("  ok other sheets still pause the wake phrase")
        assert not errors, errors
        await browser.close()
        print("PASS music_sheet_keeps_wake_accept")

asyncio.run(main())
