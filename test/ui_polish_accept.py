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

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()


BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ENGINE = os.environ.get("REPWRIGHT_BROWSER", "chromium")   # chromium | webkit (iOS rendering parity, run in CI)
AXE_PATH = os.environ.get("REPWRIGHT_AXE")
SCREENS = ("today train plan progress history coach more settings library tools body checkin coachmemory connect help "
           "about profile fitnesstests planimport build planstudio event programscience revisions").split()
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
    kw = {"is_mobile": True, "has_touch": True} if ENGINE != "firefox" else {}
    ctx = await browser.new_context(viewport={"width": w, "height": h}, service_workers="block", **kw)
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
    await page.goto(BASE + "/#train"); await expect(page.locator(".card.exc").first).to_be_visible()  # the workout's exercises (a warm-up idea in an own workout starts folded)

async def main():
    async with async_playwright() as p:
        browser = await (p.webkit.launch() if ENGINE == "webkit" else p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM")))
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
        # Active workout: the current exercise, its next set and the completion percentage are marked.
        await page.evaluate("""async () => { const now = Date.now();
          await RWDB.put('kv','active',{id:'pol2', name:'Upper Strength', start: now - 600e3, swaps: [], exercises: [
            {uid:'d1', exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', target:{sets:2, reps:'5', rest:120},
             sets:[{id:'x1',t:'n',w:'205',u:'lb',r:'5',done:true,at:now-60e3},{id:'x2',t:'n',w:'205',u:'lb',r:'5',done:true,at:now-30e3}]},
            {uid:'d2', exId:'dumbbell-lateral-raise', name:'Dumbbell lateral raise', kind:'strength', target:{sets:3, reps:'12', rest:60},
             sets:[{id:'y1',t:'n',w:'20',u:'lb',r:'12',done:true,at:now-5e3},{id:'y2',t:'n',w:'20',u:'lb',r:'',done:false},{id:'y3',t:'n',w:'20',u:'lb',r:'',done:false}]}]}); }""")
        await page.reload(); await page.wait_for_function(READY); await page.goto(BASE + "/#train")
        cur = page.locator(".exc.exc-current")
        await expect(cur).to_have_count(1); await expect(cur).to_contain_text("Dumbbell lateral raise")
        await expect(cur.locator("[data-exc-status]")).to_have_text("Now · set 2 of 3 · 1 more after this")
        await expect(cur.locator("tr.set-next")).to_have_count(1)
        await expect(page.locator(".exc.exc-done [data-exc-status]")).to_contain_text("All 2 sets logged")
        await expect(page.locator(".train-pct")).to_have_text(" · 60%")
        await expect(page.get_by_role("progressbar", name="3 of 5 sets logged", exact=True)).to_have_count(1)
        print("  ok active workout: current exercise, next set, finished exercise and 60% marked")
        assert not errors, errors
        await ctx.close()

        # A brand-new install: Training load explains itself instead of showing zero bars marked "Steady".
        kw = {"is_mobile": True, "has_touch": True}
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block", **kw)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") and "/api/" not in r.request.url else (r.fulfill(json={"ok": True, "ai": False, "passcode": False}) if r.request.url.endswith("/api/health") else r.abort()))
        page = await ctx.new_page(); await page.goto(BASE + "/#progress"); await page.wait_for_function(READY)
        load = page.get_by_role("region", name="Training load")
        await expect(load).to_contain_text("After a few logged workouts"); await expect(load).not_to_contain_text("Steady")
        await expect(load.locator(".load-bar")).to_have_count(0)
        print("  ok new install: Training load empty state, no zero bars or verdict")
        await ctx.close()

        # Readiness check-in groups are spaced; the workout recap puts its number tiles side by side.
        ctx, page, errors = await boot(browser, 390, 844)
        await page.evaluate("async()=>{const st=await RWDB.get('kv','state');st.settings.readinessCheckIn=true;await RWDB.put('kv','state',st)}")
        await page.reload(); await page.wait_for_function(READY); await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Start workout").first.click()
        await expect(page.locator("#sheet .chips").nth(1)).to_be_visible()
        gap = await page.evaluate("""()=>{const g=[...document.querySelectorAll('#sheet .chips')];if(g.length<2)return null;
          const lab=g[1].previousElementSibling.getBoundingClientRect(), prev=g[0].getBoundingClientRect();return lab.top-prev.bottom}""")
        assert gap is not None and gap >= 12, f"check-in groups run together ({gap})"
        await page.get_by_role("button", name="Skip", exact=True).click(); await page.wait_for_timeout(300)
        await expect(page).to_have_url(BASE + "/#train")
        await page.locator('[data-act="doneSet"]').first.click(); await page.wait_for_timeout(200)
        await _finish_tap(page, page.get_by_role("button", name="Finish", exact=True).first)
        await expect(page.locator("#sheet .grid2 > .kpi").nth(1)).to_be_visible()
        tops = await page.evaluate("()=>[...document.querySelectorAll('#sheet .grid2 > .kpi')].map(k=>Math.round(k.getBoundingClientRect().top))")
        assert len(tops) >= 2 and len(set(tops)) == 1, f"recap tiles should sit side by side {tops}"
        print(f"  ok check-in groups spaced ({round(gap)} px); recap tiles side by side")
        await ctx.close()

        # Finish with unlogged sets asks first (#942); Keep going keeps the workout; all logged finishes in one tap.
        ctx, page, errors = await boot(browser, 390, 844)
        await start_active(page)
        await page.locator('.exc [data-act="doneSet"][aria-pressed="false"]').first.click(); await page.wait_for_timeout(250)
        await page.locator('[data-act="finishW"]').first.click()
        dlg = page.locator("#sheet")
        await expect(dlg).to_contain_text("Finish with 1 set not logged?")
        await dlg.get_by_role("button", name="Keep going", exact=True).click()
        await expect(page.locator(".card.exc").first).to_be_visible()
        assert await page.evaluate("async()=>!!(await RWDB.get('kv','active'))"), "Keep going must keep the workout"
        await page.locator('.exc [data-act="doneSet"][aria-pressed="false"]').first.click(); await page.wait_for_timeout(250)
        await page.locator('[data-act="finishW"]').first.click()
        await expect(page.locator("#sheet")).to_contain_text("Workout complete")
        assert not await page.locator('#sheet [data-confirmed="1"]').count()
        print("  ok early finish asks first; Keep going keeps the workout; fully logged finishes in one tap")
        await ctx.close()

        # Offline: Coach says what still works; Settings keeps its section strip in reach while scrolling.
        ctx, page, errors = await boot(browser, 390, 844)
        await ctx.set_offline(True); await page.goto(BASE + "/#coach"); await page.wait_for_timeout(400)
        await expect(page.locator(".coach-offline-note")).to_contain_text("logging, timers and on-device answers keep working")
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await expect(page.locator(".fp-coach-hd .fp-sub")).to_have_text("Offline · logging still works")
        await ctx.set_offline(False)
        await page.goto(BASE + "/#settings"); await page.wait_for_timeout(300)
        await page.evaluate("()=>window.scrollTo(0, document.documentElement.scrollHeight * .6)"); await page.wait_for_timeout(200)
        strip = await page.evaluate("()=>{const n=document.querySelector('.settings-shortcuts').getBoundingClientRect();return {top:n.top,h:n.height}}")
        assert 0 <= strip["top"] < 140 and strip["h"] < 70, f"settings section strip should stay in reach {strip}"
        await page.locator('[data-settings-jump="settingsAI"]').click(); await page.wait_for_timeout(300)
        gap = await page.evaluate("()=>{const h=document.getElementById('settingsAI').getBoundingClientRect(),n=document.querySelector('.settings-shortcuts').getBoundingClientRect();return h.top-n.bottom}")
        assert gap >= -1, f"jumped section heading hidden under the strip ({gap})"
        print("  ok offline Coach messaging; Settings section strip sticky and jumps land below it")
        await ctx.close()

        # iPhone Duo: closed (466 × 678) and upright-open (626 × 890) keep the bottom dock; open (890 × 626) puts the dock
        # in a full-height right column so the exercise keeps the screen height. Every dock control stays reachable.
        for (w, h, column) in ((466, 678, False), (626, 890, False), (890, 626, True)):
            ctx, page, errors = await boot(browser, w, h)
            await start_active(page)
            r = await page.evaluate("""()=>{const d=document.querySelector('.train-dock').getBoundingClientRect(),c=document.querySelector('.exc-current').getBoundingClientRect();
              const blocked=[...document.querySelectorAll('.train-dock button')].filter(x=>x.getBoundingClientRect().height>0).flatMap(x=>{const q=x.getBoundingClientRect();x.scrollIntoView({block:'nearest'});const q2=x.getBoundingClientRect();
                return q2.height<43.5||q2.right>innerWidth+1||!x.contains(document.elementFromPoint(q2.left+q2.width/2,q2.top+q2.height/2))?[x.textContent.trim()]:[]});
              return {dl:d.left,dt:d.top,dh:d.height,cr:c.right,doc:document.documentElement.scrollWidth,vw:innerWidth,vh:innerHeight,blocked}}""")
            assert r["doc"] <= r["vw"] + 1 and not r["blocked"], f"Duo {w}x{h}: {r}"
            if column: assert r["dl"] > w / 2 and r["dh"] >= r["vh"] * .8 and r["cr"] <= r["dl"] + 1, f"Duo open: dock should be a right column {r}"
            else: assert r["dt"] > h / 2, f"Duo {w}x{h}: dock should stay at the bottom {r}"
            print(f"  ok iPhone Duo {w}x{h}: {'right-hand dock column' if column else 'bottom dock'}, all controls reachable")
            await ctx.close()

        # Landscape phones: the workout dock leaves room for the set table and keeps every control reachable.
        for (w, h, share) in ((844, 390, .4), (667, 375, .4), (568, 320, .38)):
            ctx, page, errors = await boot(browser, w, h)
            await start_active(page)
            r = await page.evaluate("""()=>{const d=document.querySelector('.train-dock').getBoundingClientRect();
              const blocked=[...document.querySelectorAll('.train-dock button')].filter(x=>x.getBoundingClientRect().height>0).flatMap(x=>{const q=x.getBoundingClientRect();
                return q.height<43.5||q.right>innerWidth+1||!x.contains(document.elementFromPoint(q.left+q.width/2,q.top+q.height/2))?[x.textContent.trim()]:[]});
              return {top:d.top, h:innerHeight, blocked}}""")
            assert r["top"] >= r["h"] * share and not r["blocked"], f"landscape {w}x{h}: dock covers the workout {r}"
            print(f"  ok landscape {w}x{h}: {round(r['top'])} px of workout above the dock, all dock controls reachable")
            await ctx.close()

        # Every screen opens without a script error in both themes (and passes axe when available).
        axe = open(AXE_PATH).read() if AXE_PATH and os.path.exists(AXE_PATH) else None
        for theme in ("dark", "light"):
            ctx, page, errors = await boot(browser, 390, 844)
            await page.evaluate("async t => { const st = await RWDB.get('kv','state'); st.settings.appearance = t; await RWDB.put('kv','state', st); }", theme)
            await page.reload(); await page.wait_for_function(READY)
            bad = []
            for v in SCREENS:
                await page.goto(BASE + "/#" + v); await page.wait_for_timeout(250)
                if await page.evaluate("()=>document.documentElement.scrollWidth > innerWidth + 1"): bad.append(f"{v}: overflow")
                if axe:
                    await page.evaluate(axe)
                    res = await page.evaluate("async () => (await axe.run(document, {runOnly:{type:'tag', values:['wcag2a','wcag2aa']}})).violations.map(x => x.id)")
                    bad += [f"{v}: axe {r}" for r in res]
            if theme == "light":
                await page.goto(BASE + "/#build"); await page.wait_for_timeout(250)
                bg = await page.evaluate("()=>{const h=document.querySelector('.studio-hero h1');return h?getComputedStyle(h).backgroundImage:'none'}")
                assert bg == "none" or "255, 255, 255" in bg, f"light theme: photo hero title must stay light {bg}"
            await page.goto(BASE + "/#train"); await page.wait_for_timeout(250)
            assert not await page.locator(".train-schedule", has_text="1 exercises").count(), "singular exercise count"
            assert not bad and not errors, (theme, bad, errors)
            print(f"  ok {len(SCREENS)} screens open cleanly in {theme}{' (axe AA)' if axe else ''}")
            await ctx.close()

        ctx, page, errors = await boot(browser, 390, 844, "largest")
        await start_active(page)
        rows = await page.evaluate("""()=>new Set([...document.querySelector('.exc>.row:has(>[data-act="exerciseFeedback"])').children].map(k=>Math.round(k.getBoundingClientRect().top))).size""")
        assert rows > 1, "largest text keeps the wrapped action layout"
        print("  ok largest text wraps the action row", rows, "rows")
        await ctx.close()
        await browser.close()
    print(f"PASS UI polish ({ENGINE}): device widths, Train action row, rest labels, Plan alignment, Progress names, Today shortcuts")

asyncio.run(main())
