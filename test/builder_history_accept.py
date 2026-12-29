"""A returning client (directive cb5d4492, Priority 5): with four logged workouts that ended 40 days ago, the on-device
builder says what the log shows, starts gently, and favors the exercises done regularly. With no log it says
nothing about history. On-device, no AI, loopback only."""
import asyncio, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async (withLog) => { const s = window.__rw.state.S;
  await RWDB.put('kv','state',{...s, imported:true, welcomeDismissed:true, settings:{...s.settings, aiConsent:false},
    profile:{...s.profile, age:35, goals:['muscle'], experience:'intermediate', equipment:['bb','bn','rk','db','cb','mc'], limits:[], avoid:'', daysPerWeek:3, sessionMin:60}});
  if (!withLog) return;
  const day = 864e5, set = () => ({id:Math.random().toString(36).slice(2), t:'n', w:'60', u:'lb', r:'10', done:true});
  for (const [i, ago] of [40, 44, 47, 51].entries()) { const t = Date.now() - ago * day;
    await RWDB.put('sessions','h'+i,{id:'h'+i, name:'Log', start:t, end:t + 50*60e3, source:'repwright',
      exercises:['arnold-press','hammer-curl','goblet-squat'].map((id, k) => ({uid:'u'+i+k, exId:id, name:id, kind:'strength', sets:[set(), set(), set()]}))}); } }"""

async def build(page, with_log, history=""):
    await page.goto(BASE + "/#build"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
    await page.evaluate(SEED, with_log); await page.reload(); await page.wait_for_selector("#rwBuildCustomize")
    # Hold the split constant so this fixture isolates the exercise-history preference.
    # Auto split choice legitimately differs between a returning lifter and a current one.
    await page.locator("#rwBuildSplit").select_option("full")
    if history:
        await page.evaluate("()=>{const d=document.querySelector('#rwBuildCustomize');if(!d.open)d.querySelector('summary').click()}")
        await page.locator("#rwBuildHistory").fill(history)
    await page.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await page.locator(".builder-build [data-premium=buildRules]").first.click()
    preview = page.locator(".builder-preview"); await expect(preview).to_be_visible(timeout=15000)
    return preview

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        errors = []
        for with_log, history in ((True, ""), (False, ""), (False, "I work rotating night shifts as a nurse")):
            ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
            async def lb(r):
                if not r.request.url.startswith(BASE+"/") or "/api/ai" in r.request.url: return await r.abort()
                if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
                return await r.continue_()
            await ctx.route("**/*", lb); page = await ctx.new_page(); page.on("pageerror", lambda e: errors.append(str(e)))
            preview = await build(page, with_log, history)
            text = (await preview.inner_text()).replace("\n", " ")
            if with_log:
                assert "Your log shows 4 workouts in the last 8 weeks" in text, text[:600]
                assert "40 days ago, so the plan starts with fewer sets" in text
                assert all(n in text for n in ("Arnold press","Hammer curl","Goblet squat")), "regularly logged exercises are favored"
                assert "Last time: 60 lb × 10 reps" in text, "the preview shows the last logged set"
            elif history:
                assert "You mentioned shift work, so recovery is treated as limited" in text, text[:800]
                assert "Start of workout day" in text and "couldn't turn what you wrote" not in text
                assert "2 ×" in text and "3 ×" not in text, "limited recovery keeps two sets per exercise"
            else:
                assert "Your log shows" not in text and "days ago" not in text, "no history, no history lines"
                assert "Last time:" not in text
                assert not any(n in text for n in ("Arnold press","Hammer curl","Goblet squat")), "the same build without a log picks the defaults"
            print("  ok", "returning client" if with_log else "shift work" if history else "no log")
            await ctx.close()
        assert not errors, errors
        await browser.close()
    print("PASS Builder history: returning client gets a gentle start and familiar exercises; no log says nothing")

asyncio.run(main())
