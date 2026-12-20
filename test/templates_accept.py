"""Chromium acceptance for routines and templates (RW-P54.05): editing a plan keeps a revision and never changes
past workouts; repeating a past session starts a fresh copy; reusable blocks (premium.py) and favourites persist."""
import asyncio, os, json
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SEED = """async () => { const dow = new Date().getDay(), t = Date.now() - 2 * 86400000;
  const item = (ex, sets, reps) => ({ex, sets, reps, rest:120});
  await RWDB.put('programs','tpl',{id:'tpl', name:'Template plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[
    {dow, name:'Upper A', items:[item('Barbell bench press',3,'6-8'), item('Barbell curl',3,'10')]}]}]});
  await RWDB.put('sessions','past',{id:'past', name:'Upper A', programId:'tpl', start:t, end:t + 45*60e3, setCount:2, volumeLb:2160, source:'repwright', prs:[],
    exercises:[{uid:'u1', exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', target:{sets:3, reps:'6-8', rest:120},
      sets:[{id:'a', t:'n', w:'135', u:'lb', r:'8', done:true}, {id:'b', t:'n', w:'135', u:'lb', r:'7', done:true}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - (d.getDay() + 6) % 7);
  await RWDB.put('kv','state', {...st, imported:true, activeProgramId:'tpl', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  return dow; }"""
async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(400)
        dow = await page.evaluate(SEED); await page.reload(); await page.wait_for_timeout(600)
        past = await page.evaluate("async () => JSON.stringify(await RWDB.get('sessions','past'))")

        # Edit the plan day: a revision is kept and history is untouched.
        await page.goto(BASE + f"/#edit/1:{dow}"); await page.wait_for_timeout(400)
        sets = page.locator('[data-ed="0"][data-k="sets"]')
        await sets.fill("4"); await sets.blur()
        await page.locator("[data-act=edSave]").first.click(); await page.wait_for_timeout(500)
        if await page.locator("#sheet").count():
            confirm = page.locator("#sheet button.pri").first
            if await confirm.count(): await confirm.click(); await page.wait_for_timeout(400)
        plan = await page.evaluate("async () => await RWDB.get('programs','tpl')")
        assert str(plan["blocks"][0]["days"][0]["items"][0]["sets"]) == "4", plan["blocks"][0]["days"][0]["items"][0]
        assert len(plan.get("revisions") or []) >= 1, "no revision kept"
        assert await page.evaluate("async () => JSON.stringify(await RWDB.get('sessions','past'))") == past, "editing the plan changed history"
        await page.goto(BASE + "/#revisions"); await page.wait_for_timeout(300)
        assert "Before:" in await page.locator("main").inner_text()

        # Repeat a past session: a fresh, unfinished copy; the original stays as it was.
        await page.goto(BASE + "/#session/past"); await page.wait_for_timeout(400)
        await page.locator("[data-act=repeat]").click(); await page.wait_for_timeout(500)
        active = await page.evaluate("() => window.__rw.state.ACTIVE")
        assert active and active["id"] != "past" and [e["name"] for e in active["exercises"]] == ["Barbell bench press"], active
        assert not any(s.get("done") for e in active["exercises"] for s in e["sets"]), "repeat copied completed sets"
        assert await page.evaluate("async () => JSON.stringify(await RWDB.get('sessions','past'))") == past
        await page.evaluate("async () => { await RWDB.del('kv','active'); }")

        # Favourites persist and filter the library.
        await page.reload(); await page.wait_for_timeout(400)
        await page.evaluate("() => exDetail('barbell-curl')")
        await page.locator("#sheet [data-act=fav]").click(); await page.wait_for_timeout(300)
        await page.reload(); await page.wait_for_timeout(400)
        assert "barbell-curl" in await page.evaluate("async () => (await RWDB.get('kv','state')).favorites")
        await page.goto(BASE + "/#library"); await page.wait_for_timeout(300)
        await page.get_by_role("tab", name="Exercises", exact=True).click()
        if await page.locator("#libSafe").is_checked(): await page.locator("#libSafe").uncheck()
        await page.locator("#libFav").check(); await page.wait_for_timeout(200)
        names = await page.locator("#libList [data-act=exDetail] b").all_inner_texts()
        assert names == ["★ Barbell curl"], names
        # RW-P48.05: the recap explains unfinished work and never stacks it onto later sessions.
        recap = await page.evaluate("""() => {
          const ex = (name, sets, planned, extra={}) => ({exId:name, name, kind:'strength', target:{sets:planned, reps:'8'}, sets, ...extra});
          const done = n => Array.from({length:n}, (_, i) => ({id:'s'+i, t:'n', w:'100', u:'lb', r:'8', done:true}));
          const base = {start:Date.now()-3600e3, end:Date.now()};
          return [workoutLogRecap({...base, id:'p1', exercises:[ex('Bench', done(2), 3), ex('Curl', [], 3, {skipped:'skip'})], unloggedExercises:['Row']}),
                  workoutLogRecap({...base, id:'p2', exercises:[ex('Bench', done(3), 3)]})]; }""")
        for phrase in ["Curl: marked skipped", "Bench: 2 of 3 planned sets logged", "No work logged for Row", "missed work isn’t added on top"]:
            assert phrase in recap[0], (phrase, recap[0])
        assert "missed work" not in recap[1], recap[1]
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: plan edit keeps a revision and leaves history untouched; repeat starts a fresh copy without changing the original; favourites persist and filter the library")
asyncio.run(main())
