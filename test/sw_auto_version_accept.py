"""Chromium: the served service worker installs under the web-build cache name and precaches every app file."""
import asyncio, json, os, urllib.request
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def main():
    web = json.load(urllib.request.urlopen(BASE + "/api/health"))["web"]
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context()
        page = await ctx.new_page()
        await page.goto(BASE + "/#today")
        count = 0
        for _ in range(120):   # wait_for_function does not await promises, so poll
            count = await page.evaluate("async name => (await caches.keys()).includes(name) ? (await (await caches.open(name)).keys()).length : 0", f"rw-{web}")
            if count > 60: break
            await page.wait_for_timeout(500)
        keys = await page.evaluate("() => caches.keys()")
        assert f"rw-{web}" in keys, (web, keys)
        cached = await page.evaluate("async name => { const c = await caches.open(name); const ks = await c.keys(); return ks.map(r => new URL(r.url).pathname); }", f"rw-{web}")
        for f in ("/app.js", "/app-update.js", "/nutrition-core.js", "/design-premium.css"):
            assert f in cached, (f, len(cached))
        await b.close()
    print("PASS service worker named after the web build, every app file precached")
asyncio.run(main())
