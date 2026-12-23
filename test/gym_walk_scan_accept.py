"""Walk-through gym scan (owner, 2026-12-22): pan from one side of the gym to the other, the phone keeps sharp new
views by itself, identifies the equipment from the most different ones, and asks about anything it couldn't see well.

The camera is a synthetic panning scene (canvas.captureStream) so the test needs no video file; the AI is mocked.
"""
import asyncio, json, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

# A wide, detailed "gym" (racks, plates, benches as shapes) that pans left to right at walking pace (~14% of the
# frame per second), standing in for the rear camera.
FAKE_CAMERA = r"""
(() => {
  const W = 640, H = 480, WORLD = 2600, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'); let x = 0, t0 = 0;
  const shapes = []; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 160; i++) shapes.push({x: rnd() * WORLD, y: 40 + rnd() * 380, w: 20 + rnd() * 120, h: 10 + rnd() * 160,
    c: `hsl(${Math.floor(rnd() * 360)},${30 + Math.floor(rnd() * 50)}%,${25 + Math.floor(rnd() * 50)}%)`, r: rnd() < .4});
  function draw(ts) {
    if (!t0) t0 = ts; x = Math.min(WORLD - W, ((ts - t0) / 1000) * 90);
    g.fillStyle = '#20242a'; g.fillRect(0, 0, W, H);
    for (const s of shapes) { if (s.x + s.w < x || s.x > x + W) continue; g.fillStyle = s.c;
      if (s.r) { g.beginPath(); g.arc(s.x - x, s.y, s.h / 3, 0, 7); g.fill(); } else g.fillRect(s.x - x, s.y, s.w, s.h); }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
  const stream = c.captureStream(15);
  navigator.mediaDevices.getUserMedia = async () => stream.clone();
})();
"""


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
                                        service_workers="block")
        requests = []

        async def handle(route):
            r = route.request
            if r.url == BASE + "/api/health":
                await route.fulfill(json={"ok": True, "ai": True, "provider": "openai"})
            elif r.url == BASE + "/api/ai":
                requests.append(json.loads(r.post_data))
                await route.fulfill(json={"json": {"visible": ["db", "bn", "rk"], "maybe": ["sm", "cb", "zz", "db"],
                                                   "environment": "garage", "capacities": {}}})
            elif r.url.startswith(BASE + "/") or r.url.startswith(("blob:", "data:")):
                await route.continue_()
            else:
                await route.abort()
        await ctx.route("**/*", handle)
        await ctx.add_init_script(FAKE_CAMERA)
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state')||window.__rw.state.S;
            s.settings={...(s.settings||{}),aiConsent:true,aiConsentProvider:'openai',units:'lb'};await RWDB.put('kv','state',s);}""")
        await page.goto(BASE + "/#scan")
        await page.reload()
        await expect(page.get_by_role("heading", name="Scan your gym", exact=True)).to_be_visible()

        # Walk-through is the main way in; photos remain as alternatives.
        walk = page.get_by_role("button", name="Start walk-through scan")
        await expect(walk).to_be_visible()
        await expect(page.locator('#scanGym [data-scan="camera"]')).to_be_visible()
        await walk.click()
        status = page.locator("#gymWalkStatus")
        await expect(status).to_have_text("Stand at one end of your gym, then tap Start scan.")

        # Finishing before anything new was seen asks for more; nothing is sent.
        await page.get_by_role("button", name="Start scan").click()
        await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Finish").click()
        await expect(status).to_contain_text("Pan a bit more")
        assert not requests, "nothing leaves the phone before Finish with enough views"

        # Panning collects views on its own.
        await page.wait_for_function("()=>parseInt(document.getElementById('gymWalkCount')?.textContent||'0')>=4", timeout=30000)
        await page.get_by_role("button", name="Finish").click()

        # The most different views (at most 8) go for identification once, then the review asks quick questions.
        await expect(page.locator(".scan-questions")).to_be_visible(timeout=15000)
        assert len(requests) == 1, requests
        n = len(requests[0]["images"])
        assert 2 <= n <= 8, n
        assert "walking through" in requests[0]["system"] and '"maybe"' in requests[0]["prompt"]
        questions = page.locator(".scan-question")
        await expect(questions).to_have_count(2)  # unknown ids and already-seen items are dropped
        await expect(page.locator(".scan-questions")).to_contain_text("Is there")
        for key in ["db", "bn", "rk"]:
            await expect(page.locator(f'[data-scan-equip="{key}"]')).to_be_checked()
        await expect(page.locator('[data-scan-equip="sm"]')).not_to_be_checked()

        # Yes adds the item to what was seen and checks it; No just clears the question.
        await page.locator('[data-scan-maybe="sm"][data-answer="yes"]').click()
        await expect(page.locator('[data-scan-equip="sm"]')).to_be_checked()
        await page.locator('[data-scan-maybe="cb"][data-answer="no"]').click()
        await expect(page.locator(".scan-questions")).to_have_count(0)
        await expect(page.locator('[data-scan-equip="cb"]')).not_to_be_checked()

        # The camera is released once the sheet closes.
        assert await page.evaluate("()=>!document.querySelector('.gym-walk')")
        assert not errors, errors
        await browser.close()
    print("PASS walk-through gym scan: auto-captured views, one identification, follow-up questions")


asyncio.run(main())
