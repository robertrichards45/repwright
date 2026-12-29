"""Legs get a day between heavy patterns (directive cb5d4492, Priority 1): a six-day bodyweight conditioning plan and
a back-to-back full-body strength week are built without the same heavy leg pattern (squat, hinge, leg press, lunge)
on consecutive days. A fat-loss week always includes some cardio. Before this, the quality review flagged these plans. On-device, no AI."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async ([goal, days, minutes, gear, experience]) => { const s = window.__rw.state.S;
  await RWDB.put('kv','state',{...s, imported:true, welcomeDismissed:true, settings:{...s.settings, aiConsent:false},
    profile:{...s.profile, age:35, goals:[goal], experience, equipment:gear, limits:[], avoid:'', daysPerWeek:days, sessionMin:minutes}}); }"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for case in (["conditioning", 6, 90, ["bw"], "returning"], ["strength", 3, 45, ["bb","rk","bn","db"], "intermediate"], ["fatloss", 2, 30, ["db","bn","bd","bw"], "intermediate"]):
            ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
            async def lb(r):
                if not r.request.url.startswith(BASE+"/") or "/api/ai" in r.request.url: return await r.abort()
                if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
                return await r.continue_()
            await ctx.route("**/*", lb); page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
            await page.goto(BASE+"/#build"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
            await page.evaluate(SEED, case); await page.reload(); await page.wait_for_selector("#rwBuildCustomize")
            if case[1] == 3:  # Monday, Tuesday, Wednesday: three days in a row
                await page.evaluate("()=>{const d=document.querySelector('#rwBuildCustomize');if(!d.open)d.querySelector('summary').click()}")
                boxes = page.locator("input[name=rwBuildDay], [data-build-day]")
                if await boxes.count() >= 7:
                    for i in range(7):
                        box = boxes.nth(i); want = i in (0, 1, 2)
                        if await box.is_checked() != want: await box.click()
            await page.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await page.locator(".builder-build [data-premium=buildRules]").first.click()
            preview = page.locator(".builder-preview"); await expect(preview).to_be_visible(timeout=20000)
            text = await preview.inner_text()
            assert "back-to-back days" not in text or "load the legs" not in text, text[:1200]
            if case[0] == "fatloss":
                assert "has none" not in text and ("s brisk" in text or " min" in text), "a fat-loss week always has some cardio: " + text[:1500]
            assert not errors, errors
            print("  ok", case[0], case[1], "days")
            await ctx.close()
        await browser.close()
    print("PASS legs get a day between heavy patterns")

asyncio.run(main())
