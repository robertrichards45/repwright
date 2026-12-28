"""Chromium acceptance (RW-25.03): a brand-new user is not overwhelmed. First launch shows one welcome card
with a small set of plain choices and no pop-up; nothing asks for microphone, camera, notifications, location
or motion permission, and nothing leaves the app's own server; no AI consent prompt appears until the user
asks the Coach something. Train offers no 'Repeat a past session' before there is one. Fresh profile."""
import asyncio, os
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SPY = """window.__asked = [];
const note = n => (...a) => { window.__asked.push(n); return Promise.reject(new Error('blocked')); };
if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = note('media');
if (window.Notification) Notification.requestPermission = note('notifications');
if (navigator.geolocation) navigator.geolocation.getCurrentPosition = () => window.__asked.push('location');
if (window.DeviceMotionEvent?.requestPermission) DeviceMotionEvent.requestPermission = note('motion');"""
VISIBLE = """() => { const vis = e => { const r = e.getBoundingClientRect(); return r.width && r.height && r.top < innerHeight; };
  const main = document.querySelector('main') || document.body;
  return {actions: [...main.querySelectorAll('button,a,[role=button],input,select')].filter(vis).length,
          words: main.innerText.split(/\\s+/).filter(Boolean).length, sheet: !!document.querySelector('#sheet')}; }"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        outside = []
        async def handle(route):
            if route.request.url.startswith(BASE + "/"): return await route.continue_()
            outside.append(route.request.url); return await route.abort()
        await ctx.route("**/*", handle)
        await ctx.add_init_script(SPY)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(1200)
        first = await page.evaluate(VISIBLE)
        assert not first["sheet"], "a pop-up opened on first launch"
        # The optional Coach button makes help available before setup; the Nutrition tab (owner request) is the tenth.
        assert first["actions"] <= 10, first
        assert await page.get_by_role("button", name="Talk to Coach", exact=True).is_visible()
        assert first["words"] <= 260, first
        assert await page.get_by_text("Welcome to BeyondRep").count() == 1
        for route in ["#train", "#progress", "#coach", "#more", "#today"]:
            await page.goto(BASE + "/" + route); await page.wait_for_timeout(400)
            assert not (await page.evaluate(VISIBLE))["sheet"], f"pop-up on {route}"
        await page.goto(BASE + "/#workouts"); await page.wait_for_timeout(300)
        assert await page.get_by_text("Repeat a past session").count() == 0
        assert await page.evaluate("() => window.__asked") == [], await page.evaluate("() => window.__asked")
        assert outside == [], outside
        assert await page.get_by_text("AI permission", exact=False).count() == 0
        # After one finished workout, repeating it is offered.
        await page.evaluate("""async () => { const t = Date.now() - 864e5; await RWDB.put('sessions','s1',{id:'s1', name:'Workout', start:t, end:t+30*60e3,
          setCount:1, volumeLb:1080, exercises:[{uid:'u1', exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength',
          sets:[{id:'a', t:'n', w:'135', u:'lb', r:'8', done:true}]}], prs:[]}); }""")
        await page.reload(); await page.wait_for_timeout(500)
        await page.goto(BASE + "/#workouts"); await page.wait_for_timeout(300)
        assert await page.get_by_text("Repeat a past session").count() == 1
        assert not errors, errors
        await browser.close()
    print(f"PASS Chromium 390px: first launch shows one welcome card ({first['actions']} choices, {first['words']} words) and no pop-up on any tab; no microphone, camera, notification, location or motion request; nothing leaves the app's server; no AI prompt; 'Repeat a past session' appears only once a session exists")

asyncio.run(main())
