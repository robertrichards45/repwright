"""Chromium acceptance for offline workouts and AI outages (RW-38.01-.03). Synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright, expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
FAIL = """async () => { try { await window.__rw.requestAi({task:'coach', messages:[]}, 'openai'); return {ok:true}; }
  catch (e) { return {ok:false, message:e.message, status:e.status, retryable:e.retryable === true, name:e.name}; } }"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.evaluate("() => navigator.serviceWorker.ready")
        await page.reload(); await page.wait_for_timeout(600)

        # RW-38.01: airplane mode from app launch through finish, with a reload mid-workout.
        await ctx.set_offline(True)
        await page.reload(); await page.wait_for_timeout(700)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click(); await page.wait_for_timeout(150)
        await page.get_by_role("button",name="Add set",exact=True).click()
        # The set addition renders once its local save settles. The input
        # continuity check starts after that deliberate render, not during it.
        await expect(page.locator('input[data-ei="0"][data-si="1"][data-in="r"]')).to_be_visible()
        # Connecting and disconnecting in the middle of a set entry must not
        # replace the focused input, move its caret, or drop the next digit.
        entry=page.locator('input[data-ei="0"][data-si="0"][data-in="w"]')
        await entry.fill("13")
        await entry.evaluate("field=>{window.editingWorkoutWeight=field;field.setSelectionRange(1,1);}")
        net=page.locator("#netDot")
        # The notice follows the browser's reported connection state (BR-QA-006), so it is shown for the drop below.
        for offline in [False,True]:
            await ctx.set_offline(offline)
            if offline: await expect(net).to_be_visible()
            else: await expect(net).to_be_hidden()
            assert await entry.evaluate("field=>field===window.editingWorkoutWeight && document.activeElement===field && field.selectionStart===1")
            await expect(entry).to_have_value("13")
        await entry.press("End")
        await page.keyboard.type("5")
        await expect(entry).to_have_value("135")
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].sets[0].w==='135'")

        async def log(si, w, r):
            await page.locator(f'input[data-ei="0"][data-si="{si}"][data-in="w"]').fill(w)
            await page.locator(f'input[data-ei="0"][data-si="{si}"][data-in="r"]').fill(r)
            await page.locator(f'[data-act=doneSet][data-ei="0"][data-si="{si}"]').click(); await page.wait_for_timeout(200)
        await log(0, "135", "8")
        # Local rest timer runs offline.
        assert await page.evaluate("() => !!window.__rw.state.ACTIVE.exercises[0].sets[0].done")
        await expect(page.get_by_role("button", name="Skip", exact=True).first).to_be_visible()
        await page.get_by_role("button", name="Skip", exact=True).first.click()
        # AI says it is unavailable instead of answering.
        offline = await page.evaluate("async () => { try { await window.__rw.aiCall({task:'coach'}, 'Coach questions', {interactive:false}); return 'answered'; } catch (e) { return e.message; } }")
        assert "offline" in offline.lower() and "works offline" in offline, offline
        await page.reload(); await page.wait_for_timeout(800)
        back = await page.evaluate("() => { const a = window.__rw.state.ACTIVE; return a && a.exercises[0].sets.map(s => [s.w, s.r, !!s.done]); }")
        assert back and back[0] == ["135", "8", True], back
        await page.goto(BASE + "/#train"); await page.wait_for_timeout(500)
        await log(1, "135", "7")
        await _finish_tap(page, page.locator("[data-act=finishW]").first); await page.wait_for_timeout(900)
        await page.evaluate("() => document.getElementById('sheet')?.remove()")
        sessions = await page.evaluate("async () => (await RWDB.all('sessions')).map(x => x[1])")
        assert len(sessions) == 1 and [s["r"] for s in sessions[0]["exercises"][0]["sets"] if s.get("done")] == ["8", "7"], sessions
        assert await page.evaluate("() => !window.__rw.state.ACTIVE")
        # BR-QA-006: a load that starts offline and has the connection back before the page finishes never fires an
        # "online" event. The notice must clear and the first AI request must not be refused as offline.
        await ctx.set_offline(True); await page.wait_for_timeout(200)
        await page.reload(); await page.wait_for_timeout(300)
        await ctx.set_offline(False)
        await expect(net).to_be_hidden()
        probe = await page.evaluate("async () => { try { await window.__rw.aiCall({task:'coach'}, 'Coach questions', {interactive:false}); return 'answered'; } catch (e) { return e.message; } }")
        assert "offline" not in probe.lower(), probe

        # RW-38.03: rate limit, outage behind a proxy (HTML error page), dropped connection and timeout all give a
        # plain, retryable message; no reply is invented; a user cancel stays a cancel.
        async def ai(handler):
            await page.unroute("**/api/ai"); await page.route("**/api/ai", handler)
            return await page.evaluate(FAIL)
        r = await ai(lambda route: route.fulfill(status=429, content_type="application/json", body='{"error":"Too many AI requests — wait a minute."}'))
        assert not r["ok"] and r["status"] == 429 and r["retryable"] and "wait a minute" in r["message"], r
        r = await ai(lambda route: route.fulfill(status=503, content_type="text/html", body="<html>Bad gateway</html>"))
        assert not r["ok"] and r["retryable"] and "having trouble" in r["message"] and "<" not in r["message"], r
        r = await ai(lambda route: route.abort("connectionreset"))
        assert not r["ok"] and r["retryable"] and "Couldn’t reach the AI service" in r["message"] and "saved on this phone" in r["message"], r
        async def hang(route): await asyncio.sleep(3); await route.abort()
        await page.evaluate("() => { window.__rwAiTimeoutMs = 400; }")
        r = await ai(hang)
        assert not r["ok"] and r["retryable"] and "took too long" in r["message"], r
        await page.evaluate("() => { delete window.__rwAiTimeoutMs; }")
        cancel = await page.evaluate("""async () => { const c = new AbortController(); const p = window.__rw.requestAi({task:'coach'}, 'openai', c.signal).catch(e => e.name); setTimeout(() => c.abort(), 50); return await p; }""")
        assert cancel == "AbortError", cancel
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: full workout in airplane mode with stable input during reconnects, rest timer and mid-workout reload; AI reports offline instead of answering; 429, HTML 503, dropped connection and timeout give plain retryable messages; user cancel stays a cancel")

asyncio.run(main())
