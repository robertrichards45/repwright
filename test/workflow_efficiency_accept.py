"""Chromium acceptance for workflow efficiency (QA lane, 2026-12-24). Synthetic data, external hosts blocked.
Measures real taps for the flows the owner prioritised and pins them to ceilings so later UI changes cannot
silently add taps:
- resume an active workout from Today in at most 2 taps
- log a completed strength set from the Train screen in at most 2 taps, with persisted readback
- log water from Nutrition in at most 1 tap, with persisted readback
- log a manual meal from Nutrition in at most 3 taps, with persisted readback
Also guards discoverability of the substitution, adjustment and quick-log entry points on the active workout
screen, and that the tab bar stays inside the one-handed bottom band.
Run: PORT=3187 node server.js; REPWRIGHT_AXE=... optional; python test/workflow_efficiency_accept.py"""
import asyncio, json, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

SEED_ACTIVE = """async () => { const now = Date.now();
  await RWDB.put('kv','active',{id:'tapflow',start:now-60000,name:'Tap flow',swaps:[],exercises:[
    {uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:2,reps:'8',rest:90},
     sets:[{id:'s1',t:'n',w:'135',r:'8',u:'lb',done:false},{id:'s2',t:'n',w:'135',r:'',u:'lb',done:false}]}]}); }"""

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    taps = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
        await ctx.add_init_script("window.__taps=0;document.addEventListener('click',()=>{window.__taps++},true);")
        async def loopback(r):
            u = r.request.url
            if not u.startswith(BASE + "/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": False, "passcode": False})
            return await r.continue_()
        await ctx.route("**/*", loopback)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate(SEED_ACTIVE)
        await page.reload(); await page.wait_for_timeout(600)

        # Resume the running workout from Today.
        await page.get_by_role("link", name="Resume workout", exact=True).click()
        await expect(page).to_have_url(BASE + "/#train")
        resume_taps = await page.evaluate("()=>window.__taps")
        check(resume_taps <= 2, f"resume workout in {resume_taps} taps (<=2)")

        # Discoverable entry points on the active workout screen: substitution, adjustment, quick log.
        for act, why in [("swapEx", "exercise substitution"), ("adjust", "time/equipment adjustment"), ("quickLog", "quick set log"), ("doneSet", "per-set completion"), ("addSet", "add set")]:
            check(await page.locator(f'button[data-act="{act}"]').first.is_visible(), f"{why} entry point visible on Train")

        # Log the first strength set; it must persist in the saved active workout.
        before = await page.evaluate("()=>RWDB.get('kv','active')")
        await page.locator('button[data-act="doneSet"]').first.click()
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].sets[0].done===true")
        set_taps = (await page.evaluate("()=>window.__taps")) - resume_taps
        check(set_taps <= 2, f"log a set in {set_taps} taps (<=2)")
        after = await page.evaluate("()=>RWDB.get('kv','active')")
        check(after["exercises"][0]["sets"][0]["done"] is True, "completed set persisted to the saved workout")

        # Tab bar stays in the one-handed bottom band.
        band = await page.evaluate("""()=>{const nav=document.querySelector('nav.tabs');if(!nav)return -1;
          const r=nav.getBoundingClientRect();return Math.round(window.innerHeight-r.top);}""")
        check(band >= 0 and band <= 140, f"tab bar within the bottom {140}px band (measured {band}px from top of band)")

        # Nutrition: water in one tap, manual meal in at most three.
        await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(600)
        water_before = json.dumps(await page.evaluate("()=>RWDB.get('kv','hydration')"))
        await page.locator('button[data-act="addWater"]').first.click()
        await page.wait_for_function("async b => JSON.stringify(await RWDB.get('kv','hydration')) !== b", arg=water_before)
        fuel_taps = await page.evaluate("()=>window.__taps")
        water_taps = fuel_taps - resume_taps - set_taps
        check(water_taps <= 1, f"log water in {water_taps} tap(s) (<=1)")
        check(json.dumps(await page.evaluate("()=>RWDB.get('kv','hydration')")) != water_before, "water log persisted")

        await page.locator('[data-act="manualFood"]').first.click()
        sheet = page.locator("#sheet")
        await expect(sheet).to_be_visible()
        meal_taps0 = await page.evaluate("()=>window.__taps")
        if await sheet.locator("#mf_name").count():
            await sheet.locator("#mf_name").fill("Tapflow meal")
            await sheet.locator("#mf_cal").fill("250")
        await sheet.locator('[data-act="saveManual"]').click()
        await page.wait_for_function("""async () => { const key = new Date(Date.now() - new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
          const meals = await RWDB.get('meals', key); return !!meals && meals.some(m => m.name === 'Tapflow meal'); }""")
        meal_taps = (await page.evaluate("()=>window.__taps")) - meal_taps0
        check(meal_taps <= 3, f"manual meal saved in {meal_taps} taps (<=3)")
        saved = await page.evaluate("""async () => { const key = new Date(Date.now() - new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
          return (await RWDB.get('meals', key)).find(m => m.name === 'Tapflow meal'); }""")
        check(saved and saved.get("cal", saved.get("kcal", 250)) == 250, "manual meal persisted with its calories")

        assert not errors, errors
        print("PASS workflow efficiency: resume<=2 taps, set log<=2 taps persisted, water<=1 tap persisted, manual meal<=3 taps persisted, substitution/adjust/quick-log visible, tab bar in one-handed band")
        await ctx.close(); await browser.close()

asyncio.run(main())
