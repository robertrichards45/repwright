"""Chromium acceptance for exercise instructions and the camera coach's failure paths (RW-P55.06). Synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
AUDIT = """() => {
  const slugJS = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const seen = new Set(), ids = [];
  for (const r of RW.EX_RAW) { seen.add(slugJS(r[0])); ids.push([slugJS(r[0]), r[0]]); }
  for (const r of window.RW_EXERCISE_REFERENCE || []) { const k = slugJS(r[1]); if (!k || seen.has(k)) continue; seen.add(k); ids.push(['ref-' + slugJS(r[0]), r[1]]); }
  const bad = [];
  for (const [id, name] of ids) {
    exDetail(id);
    const d = document.querySelector('#sheet [role=dialog]');
    const title = d && document.getElementById(d.getAttribute('aria-labelledby') || '');
    const steps = d ? d.querySelectorAll('ol li, ul li').length : 0;
    const unnamed = d ? [...d.querySelectorAll('button,a')].filter(b => !(b.textContent.trim() || b.getAttribute('aria-label'))).length : 1;
    const ref = id.startsWith('ref-');
    const credit = !ref || !!d.querySelector('a[href*="free-exercise-db"]');
    if (!title || title.textContent.trim() !== name || !steps || unnamed || !credit) bad.push({id, title:title?.textContent, steps, unnamed, credit});
  }
  closeSheet();
  return {count:ids.length, refs:ids.filter(([i]) => i.startsWith('ref-')).length, bad:bad.slice(0, 8), badCount:bad.length};
}"""
DENY = """navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM, args=["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"])
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(600)

        # Every exercise (curated and reference) opens a named dialog with written steps; reference entries credit their source.
        a = await page.evaluate(AUDIT)
        assert a["count"] > 100 and a["refs"] > 0 and a["badCount"] == 0, a

        # Keyboard: Escape dismisses the instruction sheet.
        await page.evaluate("() => exDetail(RW.EX_RAW[0][0].toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,''))")
        await expect(page.locator("#sheet")).to_be_visible()
        await page.keyboard.press("Escape"); await expect(page.locator("#sheet")).to_have_count(0)

        # Offline: after the app has loaded once, the library and its instructions still open with no connection.
        await page.evaluate("() => navigator.serviceWorker.ready"); await page.reload(); await page.wait_for_timeout(600)
        await ctx.set_offline(True)
        await page.goto(BASE + "/#library"); await page.wait_for_timeout(600)
        await page.get_by_role("tab", name="Exercises", exact=True).click()
        await page.locator("#libQ").fill("bench press"); await page.wait_for_timeout(200)
        await page.locator("#libList [data-act=exDetail]").first.click()
        await expect(page.locator("#sheet [role=dialog] h2").first).to_be_visible()
        assert await page.locator("#sheet li").count() > 0
        await page.keyboard.press("Escape")
        await ctx.set_offline(False)

        # Long guides keep their actions reachable at a narrow phone width.
        await page.set_viewport_size({"width": 320, "height": 640})
        await page.evaluate("() => exDetail('barbell-bench-press')")
        guide = page.get_by_role("dialog", name="Barbell bench press")
        content = guide.locator(".exercise-guide-content")
        await expect(guide.get_by_role("heading", name="Setup", exact=True)).to_be_visible()
        await expect(guide.get_by_role("heading", name="Execution", exact=True)).to_be_visible()
        favorite = guide.get_by_role("button", name="☆ Favorite", exact=True)
        bounds = await favorite.bounding_box()
        assert bounds and bounds["height"] >= 44 and bounds["y"] + bounds["height"] <= 640, bounds
        scroll = await content.evaluate("(el) => { el.scrollTop = el.scrollHeight; return el.scrollTop; }")
        assert scroll > 0
        await favorite.click()
        await expect(guide.get_by_role("button", name="★ Favorited", exact=True)).to_have_attribute("aria-pressed", "true")
        assert await content.evaluate("(el) => el.scrollTop") == scroll
        await guide.get_by_role("button", name="Close", exact=True).click()
        await page.set_viewport_size({"width": 390, "height": 844})

        # Keep the customer default hidden; explicitly opt into the private
        # preview fixture for the two camera failure paths below.
        await page.evaluate("""async () => {
            const settings=window.__rw.state.S.settings;
            settings.ownerFormCheckPreview=true;
        }""")
        # Pose model unavailable (e.g. first use offline): a clear message, no crash.
        await ctx.route("**/vendor/**", lambda r: r.abort())
        await page.goto(BASE + "/#camera"); await page.wait_for_timeout(600)
        await page.locator("#go").click(); await page.wait_for_timeout(1500)
        assert "pose model couldn't load" in (await page.locator("#camRoot").inner_text()), await page.locator("#camRoot").inner_text()

        # Camera permission denied: plain explanation, current app name, a way back and a retry; logging still works.
        deny = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
        async def deny_routes(route):
            if route.request.url.split("?")[0] == BASE+"/api/health":
                actual = await route.fetch()
                await route.fulfill(response=actual,json={**(await actual.json()),"formCheck":True})
            elif route.request.url.startswith(BASE+"/"): await route.continue_()
            else: await route.abort()
        await deny.route("**/*", deny_routes)
        await deny.add_init_script(DENY)
        p2 = await deny.new_page(); p2.set_default_timeout(8000); p2.on("pageerror", lambda e: errors.append(str(e)))
        await p2.goto(BASE + "/#camera"); await p2.wait_for_timeout(600)
        await p2.locator("#go").click(); await p2.wait_for_timeout(500)
        text = await p2.locator("#camRoot").inner_text()
        assert "Camera access wasn't allowed." in text and "BeyondRep home-screen app" in text and "Repwright" not in text, text
        await p2.locator("#retry").click(); await expect(p2.locator("#go")).to_be_visible()
        await p2.locator("#go").click(); await p2.wait_for_timeout(400)
        await p2.locator("#camRoot a[href='#train']").click(); await p2.wait_for_timeout(500)
        assert "#train" in p2.url
        assert not errors, errors
        await browser.close()
    print(f"PASS Chromium 390px: {a['count']} exercises ({a['refs']} reference) open named dialogs with steps and source credit; Escape closes; instructions offline; model-load failure message; camera denial explained with retry and way back")

asyncio.run(main())
