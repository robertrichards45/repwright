"""Chromium acceptance (RW-17.01): the in-workout progression suggestion across progression, recovery and
preferences, in the real app. Two qualifying sessions earn a suggestion that uses the user's saved weight jump
(converted to the workout's unit); without a saved jump it gives the generic hint; a later session with reported
pain, or one eased by the readiness check-in, removes it. Nothing changes the load automatically. Synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SEED = """async ({step, stepUnit, latest, cap, readiness, pain}) => {
  const day = 864e5, now = Date.now();
  const sets = (feedback) => [0,1,2].map(k => ({id:'z'+k+Math.random(), t:'n', w:'135', u:'lb', r:'8', rpe:'7', done:true, feedback}));
  const put = async (id, ago, extra = {}, feedback) => RWDB.put('sessions', id, {id, name:'Push', start:now - ago*day, end:now - ago*day + 3600e3,
    setCount:3, volumeLb:3240, exercises:[{uid:'u'+id, exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength',
    target:{sets:3, reps:'6-8'}, sets:sets(feedback)}], prs:[], ...extra});
  await put('p1', 6); await put('p2', 3);
  if (latest === 'pain') await put('p3', 1, {}, {effort:'pain'});
  if (latest === 'eased') await put('p3', 1, {readiness:{level:'light', applied:true}});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  st.exSetup = step ? {'barbell-bench-press': {step, stepUnit}} : {};
  await RWDB.put('kv','state', st);
  await RWDB.put('kv','active', {id:'w1', name:'Push', start:now - 60e3,
    ...(readiness ? {readiness:{level:readiness,applied:true}} : {}),
    exercises:[{uid:'a1', exId:'barbell-bench-press', name:'Barbell bench press',
    ...(cap ? {workoutLoadLimit:{weight:cap,unit:'kg'}} : {}), ...(pain ? {feedback:{effort:'pain'}} : {}),
    kind:'strength', target:{sets:3, reps:'6-8'}, sets:[0,1,2].map(k => ({id:'n'+k, t:'n', w:'135', u:'lb', r:'', done:false}))}]});
}"""

async def suggestion(browser, **seed):
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
    await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
    page = await ctx.new_page(); page.set_default_timeout(8000)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE); await page.wait_for_timeout(300)
    await page.evaluate(SEED, seed)
    await page.reload(); await page.wait_for_timeout(400)
    await page.goto(BASE + "/#train"); await page.wait_for_timeout(500)
    box = page.locator("details", has_text="Progression suggestions")
    text = ""
    if await box.count():
        await box.first.evaluate("d => d.open = true"); text = await box.first.inner_text()
    load = await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets.map(z => z.w)")
    assert load == ["135", "135", "135"], f"load changed automatically: {load}"
    assert not errors, errors
    await ctx.close()
    return text

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        t = await suggestion(browser, step=5, stepUnit="lb")
        assert "Consider adding 5 lb — your saved weight jump — to reach 140 lb" in t, t
        t = await suggestion(browser, step=2.5, stepUnit="kg")
        assert "Consider adding 5.51 lb" in t and "to reach 140.51 lb" in t, t
        t = await suggestion(browser)
        assert "smallest load increase your equipment allows" in t, t
        assert await suggestion(browser, step=5, stepUnit="lb", latest="pain") == "", "pain did not block the suggestion"
        assert await suggestion(browser, step=5, stepUnit="lb", latest="eased") == "", "an eased workout did not block the suggestion"
        assert await suggestion(browser, step=5, stepUnit="lb", cap=62) == "", "current equipment cannot support the increase"
        t = await suggestion(browser, step=5, stepUnit="lb", cap=64)
        assert "to reach 140 lb" in t, t
        assert await suggestion(browser, cap=62) == "", "the equipment cap needs a verified jump"
        assert await suggestion(browser, step=5, stepUnit="lb", pain=True) == "", "pain in today's exercise blocks the suggestion"
        assert await suggestion(browser, step=5, stepUnit="lb", readiness="light") == "", "today's readiness check-in blocks the suggestion"
        await browser.close()
    print("PASS Chromium: progression suggestion uses the saved weight jump (5 lb → 140 lb; 2.5 kg shown as 5.51 lb), falls back to the smallest-increase hint without one, disappears after a session with reported pain or one eased by the check-in, and never changes the load itself")

asyncio.run(main())
