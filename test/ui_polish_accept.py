"""Forged Performance release polish (Claude UI lane, 2026-12-18) — layout regression across device classes.
Synthetic athlete, no AI, all non-loopback traffic blocked. Checks geometry rather than pixels so other lanes'
content changes don't break it:
- every main screen fits the width on a 320 px phone, a Galaxy Fold cover (344) and inner (673) screen, a 430 px
  phone and an 820 px tablet; wide screens hold a readable column (<= 720 px) without the side rail
- Train: an exercise's secondary actions sit on one swipeable row (all still reachable); larger text wraps them
- Train target line has no empty separator; rests under a minute read in seconds (Plan and Train)
- Plan: exercise names line up whether or not a row has an illustration
- 320 px: the set-number button doesn't run under the weight field
- Progress names a logged exercise by its recorded name, never its raw id
- Today shortcuts stay on one line at 390 px"""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async () => {
  const dow = new Date().getDay(), day = n => (dow + n) % 7;
  const I = (exId, ex, kind, sets, reps, load, rest) => ({exId, ex, kind, sets, reps, load, rest});
  await RWDB.put('programs','ua',{id:'ua', name:'Forged Strength 4-Day', weeksTotal:8, blocks:[{name:'Accumulate', weeks:[1,2,3,4,5,6,7,8], days:[
    {dow:day(0), name:'Upper Strength', items:[I('barbell-bench-press','Barbell bench press','main',4,'5','205 lb',150),
      I('imported-row-x','Imported cable row','acc',3,'10','',90), I('dumbbell-lateral-raise','Dumbbell lateral raise','acc',3,'12','20 lb',45)]},
    {dow:day(2), name:'Lower Strength', items:[I('back-squat','Back squat','main',4,'5','275 lb',180)]}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - 7 - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'ua', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  Object.assign(st.settings, {units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st);
  const start = Date.now() - 2 * 864e5, set = (w, r, i) => ({id:'z'+i, t:'n', w:String(w), u:'lb', r:String(r), done:true, at:start + 6e5});
  await RWDB.put('sessions','s1',{id:'s1', name:'Upper Strength', start, end:start + 3.6e6, prs:[], setCount:3,
    exercises:[{uid:'u1', exId:'imported-row-x', kind:'strength', name:'Imported cable row', sets:[set(120,10,1), set(120,10,2), set(120,10,3)]}]});
}"""
ACTIVE = """async () => { const now = Date.now();
  await RWDB.put('kv','active',{id:'pol', name:'Upper Strength', start: now - 600e3, swaps: [],
    exercises: [{uid:'a1', exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', target:{sets:3, reps:'5', rest:45},
       sets:[{id:'s1',t:'n',w:'205',u:'lb',r:'',done:false},{id:'s2',t:'n',w:'205',u:'lb',r:'',done:false}]}]}); }"""
READY = "()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S"

async def boot(browser, w, h, ts="standard"):
    ctx = await browser.new_context(viewport={"width": w, "height": h}, is_mobile=True, has_touch=True, service_workers="block")
    async def lb(r):
        u = r.request.url
        if not u.startswith(BASE + "/"): return await r.abort()
        if u.endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": False, "passcode": False})
        return await r.continue_()
    await ctx.route("**/*", lb)
    page = await ctx.new_page(); page.set_default_timeout(10000)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE + "/#today"); await page.wait_for_function(READY)
    await page.evaluate(SEED)
    await page.evaluate("async ts => { const st = await RWDB.get('kv','state'); st.settings.textSize = ts; await RWDB.put('kv','state', st); }", ts)
    await page.reload(); await page.wait_for_function(READY)
    return ctx, page, errors

async def start_active(page):
    await page.evaluate(ACTIVE); await page.reload(); await page.wait_for_function(READY)
    await page.goto(BASE + "/#train"); await expect(page.locator(".exc").first).to_be_visible()

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for (w, h) in ((320, 568), (344, 882), (430, 932), (673, 841), (820, 1180)):
            ctx, page, errors = await boot(browser, w, h)
            for route in ("today", "train", "plan", "progress", "library", "more", "settings", "coach", "fuel"):
                await page.goto(BASE + "/#" + route); await page.wait_for_timeout(300)
                m = await page.evaluate("()=>({doc:document.documentElement.scrollWidth, vw:innerWidth, main:document.querySelector('main').getBoundingClientRect().width})")
                assert m["doc"] <= m["vw"] + 1, f"{w}x{h} {route}: wider than the screen {m}"
                if w >= 600: assert m["main"] <= 721, f"{w}x{h} {route}: reading column too wide {m}"
            await start_active(page)
            r = await page.evaluate("""()=>{const row=document.querySelector('.exc>.row:has(>[data-act="exerciseFeedback"])'),kids=[...row.children];
              const tops=new Set(kids.map(k=>Math.round(k.getBoundingClientRect().top)));const set=document.querySelector('#view .sets [data-act="setType"]'),inp=document.querySelector('#view .sets input[data-in]');
              return {rows:tops.size, n:kids.length, scroll:row.scrollWidth>row.clientWidth, gap:inp.getBoundingClientRect().left-set.getBoundingClientRect().right, tgt:row.closest('.exc').querySelector('.tgt').textContent}}""")
            assert r["rows"] == 1 and r["n"] >= 6, f"{w}: exercise actions should be one row {r}"
            assert r["gap"] >= -0.5, f"{w}: set button runs under the weight field {r}"
            assert "· ·" not in r["tgt"] and "rest 45 s" in r["tgt"], f"{w}: target line {r['tgt']!r}"
            last = page.locator('.exc [data-act="busy"]').first
            await last.scroll_into_view_if_needed(); await expect(last).to_be_in_viewport()
            assert not errors, errors
            print(f"  ok {w}x{h}: screens fit, one action row ({r['n']} actions{', swipes' if r['scroll'] else ''}), target {r['tgt'].strip()!r}")
            await ctx.close()

        ctx, page, errors = await boot(browser, 390, 844)
        await page.goto(BASE + "/#plan"); await page.wait_for_timeout(300)
        xs = await page.evaluate("""()=>[...document.querySelectorAll('.plan-exercises .li:not(.plan-phase-item) .grow')].slice(0,3).map(e=>Math.round(e.getBoundingClientRect().left))""")
        assert len(xs) == 3 and max(xs) - min(xs) <= 1, f"plan names misaligned {xs}"
        await expect(page.locator(".plan-exercises", has_text="Dumbbell lateral raise")).to_contain_text("rest 45 s")
        print("  ok Plan: names aligned with and without art", xs, "· rest 45 s")
        await page.goto(BASE + "/#progress"); await page.wait_for_timeout(300)
        best = page.locator(".card", has_text="Best estimated lifts")
        await expect(best).to_contain_text("Imported cable row"); await expect(best).not_to_contain_text("imported-row-x")
        await expect(page.locator("#progEx option", has_text="Imported cable row")).to_have_count(1)
        print("  ok Progress uses the recorded exercise name")
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        lines = await page.evaluate("""()=>[...document.querySelectorAll('.today-shortcuts a')].map(a=>{const r=document.createRange();r.selectNodeContents(a);return r.getClientRects().length? Math.round(a.getBoundingClientRect().height):0})""")
        assert lines and max(lines) - min(lines) <= 1, f"today shortcuts uneven {lines}"
        print("  ok Today shortcuts even", lines)
        assert not errors, errors
        await ctx.close()

        ctx, page, errors = await boot(browser, 390, 844, "largest")
        await start_active(page)
        rows = await page.evaluate("""()=>new Set([...document.querySelector('.exc>.row:has(>[data-act="exerciseFeedback"])').children].map(k=>Math.round(k.getBoundingClientRect().top))).size""")
        assert rows > 1, "largest text keeps the wrapped action layout"
        print("  ok largest text wraps the action row", rows, "rows")
        await ctx.close()
        await browser.close()
    print("PASS UI polish: device widths, Train action row, rest labels, Plan alignment, Progress names, Today shortcuts")

asyncio.run(main())
