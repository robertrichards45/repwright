"""Chromium acceptance: exercise illustrations (Workout Guide, CC BY-SA 4.0). The exercise screen shows the
three positions in turn with Pause and single-position buttons and a visible credit; the library shows
thumbnails; reduced motion starts paused; illustrations still show offline once seen; exercises without
a matching illustration show none. Synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def loaded(locator):
    return await locator.evaluate("img => img.complete && img.naturalWidth > 0")

async def main():
    errors = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM) if CHROMIUM else await p.chromium.launch()
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#library"); await page.wait_for_timeout(800)
        # Let the service worker take control first, so illustrations land in its cache (checked offline below).
        await page.wait_for_function("() => navigator.serviceWorker && navigator.serviceWorker.ready", timeout=30000)
        if not await page.evaluate("() => !!navigator.serviceWorker.controller"):
            await page.reload(); await page.wait_for_function("() => !!navigator.serviceWorker.controller", timeout=30000)

        # Library thumbnails come from the illustrations.
        if await page.locator("#libSafe").is_checked(): await page.locator("#libSafe").uncheck()
        await page.locator("#libQ").fill("barbell bench press")
        thumb = page.locator('#libList [data-ex="barbell-bench-press"] .lib-art img')
        await expect(thumb).to_have_attribute("src", "exercise-art/bench-press/1.webp")
        await thumb.scroll_into_view_if_needed(); await page.wait_for_function(timeout=20000, expression="() => document.querySelector('#libList [data-ex=\"barbell-bench-press\"] .lib-art img')?.naturalWidth > 0")

        # Exercise screen: frames cycle, Pause holds, a number shows one position, credit is visible.
        await page.locator('#libList .lib-item[data-ex="barbell-bench-press"]').click()
        guide = page.get_by_role("dialog", name="Barbell bench press")
        stage = guide.get_by_role("img", name="Illustration of Barbell bench press, three positions shown in turn")
        await expect(stage).to_be_visible()
        frames = stage.locator("img")
        await expect(frames).to_have_count(3)
        for i in range(3): await page.wait_for_function(timeout=20000, expression=f"() => document.querySelectorAll('#sheet .ex-art-frame')[{i}].naturalWidth > 0")
        seen = set()
        for _ in range(16):
            seen.add(await page.evaluate("() => [...document.querySelectorAll('#sheet .ex-art-frame')].map(f => +getComputedStyle(f).opacity).indexOf(Math.max(...[...document.querySelectorAll('#sheet .ex-art-frame')].map(f => +getComputedStyle(f).opacity)))"))
            await page.wait_for_timeout(300)
        assert seen == {0, 1, 2}, f"frames shown: {seen}"
        await guide.get_by_role("button", name="Pause").click()
        await expect(guide.get_by_role("button", name="Play")).to_have_attribute("aria-pressed", "true")
        await guide.get_by_role("group", name="Show one position").get_by_role("button", name="3").click()
        await expect(guide.get_by_role("group", name="Show one position").get_by_role("button", name="3")).to_have_attribute("aria-pressed", "true")
        assert await page.evaluate("() => [...document.querySelectorAll('#sheet .ex-art-frame')].map(f => getComputedStyle(f).opacity)") == ["0", "0", "1"]
        await guide.get_by_role("button", name="Play").click()
        await expect(guide.get_by_role("button", name="Pause")).to_be_visible()
        credit = guide.locator(".ex-art figcaption")
        await expect(credit).to_contain_text("Workout Guide by Bryl Lim, based on Everkinetic · CC BY-SA 4.0")
        await expect(credit.get_by_role("link", name="CC BY-SA 4.0")).to_have_attribute("href", "https://creativecommons.org/licenses/by-sa/4.0/")
        await guide.get_by_role("button", name="Close", exact=True).click()

        # No matching illustration → no figure.
        await page.evaluate("() => exDetail('power-clean')")
        await expect(page.locator("#sheet .ex-art")).to_have_count(0)
        await page.evaluate("() => closeSheet()")
        # A close match says what the picture shows, and the exact match doesn't.
        await page.evaluate("() => exDetail('pendulum-squat')")
        await expect(page.locator("#sheet .ex-art-note")).to_contain_text("Similar movement shown: hack squat machine")
        await expect(page.locator("#sheet .ex-art-stage")).to_have_attribute("aria-label", "Illustration of a similar movement, hack squat machine, three positions shown in turn")
        await page.evaluate("() => closeSheet()")
        await page.evaluate("() => exDetail('barbell-bench-press')")
        await expect(page.locator("#sheet .ex-art-note")).to_have_count(0)
        await page.evaluate("() => closeSheet()")
        # Everkinetic artwork is credited to Everkinetic.
        await page.evaluate("() => exDetail('jm-press')")
        await expect(page.locator("#sheet .ex-art figcaption")).to_contain_text("Everkinetic · CC BY-SA 4.0. Recolored and resized for the app.")
        await expect(page.locator("#sheet .ex-art-note")).to_have_count(0)
        await page.evaluate("() => closeSheet()")

        # Offline: an illustration already seen still shows.
        await page.wait_for_timeout(800)
        await ctx.set_offline(True)
        await page.evaluate("() => exDetail('barbell-bench-press')")
        await page.wait_for_function(timeout=20000, expression="() => document.querySelector('#sheet .ex-art-frame.f1')?.naturalWidth > 0")
        unseen = "/exercise-art/stability-ball-hamstring-curl/1.webp"
        await page.evaluate("async path => (await caches.open('rw-exercise-art')).delete(path)", unseen)
        cached_art = await page.evaluate("""async path => {
            const r = await fetch(path);
            return [r.ok, r.headers.get("X-Exercise-Art"), !!(await (await caches.open("rw-exercise-art")).match(path))];
        }""", unseen)
        assert cached_art == [True, "unavailable", False], cached_art
        await ctx.set_offline(False)
        assert await page.evaluate("""async path => {
            const r = await fetch(path);
            return r.ok && r.headers.get("Content-Type")?.includes("image/webp") &&
                !!(await (await caches.open("rw-exercise-art")).match(path));
        }""", unseen)
        await page.evaluate("() => closeSheet()")

        # Active workout: the exercise name carries its illustration and still opens the guide by name.
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click(); await page.wait_for_timeout(300)
        name = page.get_by_role("button", name="Barbell bench press", exact=True)
        await expect(name.locator("img.nm-art")).to_have_attribute("src", "exercise-art/bench-press/1.webp")
        await name.click()
        await expect(page.get_by_role("dialog", name="Barbell bench press").locator(".ex-art")).to_be_visible()
        await page.get_by_role("button", name="Back to workout").click()
        await expect(name).to_be_focused()

        # Reduced motion starts paused on the first position.
        rctx = await browser.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce", service_workers="block")
        await rctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        rp = await rctx.new_page(); rp.on("pageerror", lambda e: errors.append(str(e)))
        await rp.goto(BASE + "/#library"); await rp.wait_for_timeout(600)
        await rp.evaluate("() => exDetail('pull-up')")
        await expect(rp.locator("#sheet .ex-art-play")).to_have_text("Play")
        await expect(rp.locator('#sheet [data-act=artStep][data-frame="1"]')).to_have_attribute("aria-pressed", "true")
        await rctx.close()
        await browser.close()
    assert not errors, errors
    print("PASS Chromium 390px: exercise illustrations cycle, pause, step, credit, library thumbnails, offline, reduced motion")

asyncio.run(main())
