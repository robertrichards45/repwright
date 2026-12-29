"""Chromium acceptance for set types (RW-P54.01): per-side L/R, AMRAP, timed, assisted. Synthetic data, external hosts blocked."""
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
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await context.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        names = ["Single-arm cable row", "Assisted pull-up (machine)", "Wall sit", "Barbell bench press"]
        ids = dict(await page.evaluate("(names) => RW.EX_RAW.map(r => r[0]).filter(n => names.includes(n)).map(n => [n, n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')])", names))
        assert len(ids) == 4, ids
        for n in names:
            await page.get_by_role("button", name="Add exercise", exact=True).click()
            await page.locator("#pickSafe").uncheck()
            await page.locator("#pickQ").fill(n)
            await page.locator(f'#pickList [data-pick="{ids[n]}"]').first.click()
            await page.wait_for_timeout(150)

        # Defaults from the exercise: single-arm logs L/R pairs, assisted labels the weight as assistance.
        row = await page.evaluate("() => ({labels:setLabelSeq(window.__rw.state.ACTIVE.exercises[0]), sides:window.__rw.state.ACTIVE.exercises[0].sides, assisted:window.__rw.state.ACTIVE.exercises[1].assisted})")
        assert row["sides"] is True and row["labels"][:2] == ["1L", "1R"] and row["labels"][-1].endswith("R"), row
        assert row["assisted"] is True, row
        await expect(page.locator(f"#ex-{await page.evaluate('() => window.__rw.state.ACTIVE.exercises[1].uid')} thead")).to_contain_text("ASSIST")
        await page.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}"); await expect(page.get_by_text("Assisted · not in volume")).to_be_visible()

        # "+ Pair" adds a left and a right row.
        before = await page.evaluate("() => window.__rw.state.ACTIVE.exercises[0].sets.length")
        await page.locator('[data-act=addSet][data-ei="0"]').click()
        assert await page.evaluate("() => window.__rw.state.ACTIVE.exercises[0].sets.length") == before + 2

        # Set options: turn the plank into timed sets -> the column becomes SEC and input stores seconds.
        await page.locator('[data-act=exMenu][data-ei="2"]').click(); await page.locator("#sheet [data-act=setOptions]").click()
        await page.locator("#soTimed").check()
        await page.locator("#soSave").click()
        await expect(page.locator('input[data-ei="2"][data-si="0"][data-in="sec"]')).to_have_count(1)
        saved = await page.evaluate("async () => (await RWDB.get('kv','state')).setModes")
        assert saved[ids["Wall sit"]]["timed"] is True, saved

        # AMRAP: tap the set number through Working -> W -> D -> A.
        for _ in range(3):
            await page.locator('[data-act=setType][data-ei="3"][data-si="0"]').click()
        await expect(page.locator('[data-act=setType][data-ei="3"][data-si="0"]')).to_have_text("A")

        # Log values through the real inputs, complete sets, finish.
        async def log(ei, si, w, second, key="r"):
            await page.locator(f'input[data-ei="{ei}"][data-si="{si}"][data-in="w"]').fill(w)
            await page.locator(f'input[data-ei="{ei}"][data-si="{si}"][data-in="{key}"]').fill(second)
            await page.locator(f'[data-act=doneSet][data-ei="{ei}"][data-si="{si}"]').click()
            await expect(page.locator(f'[data-act=doneSet][data-ei="{ei}"][data-si="{si}"]')).to_have_attribute("aria-pressed","true")
            await page.wait_for_function("""([ei,si,w,key,second]) => {
                const row=window.__rw.state.ACTIVE?.exercises[ei]?.sets[si];
                return row?.done && Number(row.w)===Number(w) && Number(row[key])===Number(second);
            }""",arg=[ei,si,w,key,second])
            skip = page.locator('#timer').get_by_role("button", name="Skip", exact=True)
            if await skip.count():
                await skip.click()
                await expect(page.locator('#timer')).to_have_count(0)
        await log(0, 0, "50", "10"); await log(0, 1, "50", "10")      # one L/R pair
        await log(1, 0, "40", "8")                                     # assisted
        await log(2, 0, "25", "45", key="sec")                         # timed
        await log(3, 0, "135", "12")                                   # AMRAP bench
        await _finish_tap(page, page.locator("[data-act=finishW]").first)
        await page.wait_for_timeout(900)
        if await page.locator("#sheet").count():
            review = await page.inner_text("#sheet")
            assert "Barbell bench press: 0 of" not in review, review   # AMRAP counts as a logged set
            await page.evaluate("() => document.getElementById('sheet')?.remove()")
        sess = await page.evaluate("async () => { const all = (await RWDB.all('sessions')).map(x => x[1]); return all.sort((a,b) => b.start - a.start)[0]; }")
        # Volume: row 50x10 x2 sides = 1000; bench 135x12 = 1620; assisted and timed excluded.
        assert sess["volumeLb"] == 2620, sess["volumeLb"]
        # Sets: one L/R pair = 1, pull-up 1, plank 1, bench 1.
        assert sess["setCount"] == 4, sess["setCount"]
        # Records ignore assisted and timed sets.
        best = await page.evaluate("(ids) => [bestOf(ids[0]).e1 || 0, bestOf(ids[1]).e1 || 0, bestOf(ids[2]).e1 || 0]", [ids["Assisted pull-up (machine)"], ids["Wall sit"], ids["Barbell bench press"]])
        assert best[0] == 0 and best[1] == 0 and best[2] > 0, best

        # Session detail and CSV export carry the new types.
        await page.goto(BASE + "/#session/" + sess["id"]); await page.wait_for_timeout(400)
        text = await page.inner_text("main")
        assert "AMRAP" in text and "45s" in text and "assist" in text and "L " in text, text
        csv = await page.evaluate("() => exportCsvText ? exportCsvText() : null") if await page.evaluate("() => typeof exportCsvText === 'function'") else None
        if csv is None:
            async with page.expect_download() as dl:
                await page.goto(BASE + "/#settings/data"); await page.wait_for_timeout(300)
                await page.locator("[data-act=exportCsv]").click()
            path = await (await dl.value).path(); csv = open(path).read()
        head = csv.splitlines()[0]
        assert ",side,seconds,assisted" in head, head
        assert ",amrap," in csv and ",L," in csv and ",R," in csv and ",45," in csv, csv[:600]
        # RW-P54.06: the new types round-trip through sharing, reload and backup/restore.
        share = await page.evaluate("(id) => sessionText(window.__rw.state.SESS.find(s => s.id === id))", sess["id"])
        assert "Set 1 left" in share and "Set 1 right" in share and "AMRAP" in share and "45 s" in share and "assisted by 40 lb" in share, share
        # Incomplete/imported rows must not be renumbered or acquire made-up intensity.
        incomplete=await page.evaluate("""()=>sessionText({
          name:'Incomplete synthetic log',start:Date.now()-100000,end:Date.now(),exercises:[
            {name:'One-arm rows',kind:'strength',sets:[
              {id:'l1',t:'n',side:'L'}, {id:'r1',t:'n',side:'R',done:true,w:'25',r:'10',u:'lb'},
              {id:'l2',t:'n',side:'L'}, {id:'r2',t:'n',side:'R',done:true,w:'30',r:'9',u:'lb'}]},
            {name:'Bike',kind:'cardio',sets:[
              {id:'i1',t:'n'}, {id:'i2',t:'n',done:true,hr:'147',interval:{work:30,recovery:60}},
              {id:'i3',t:'n',done:true,interval:{work:30,recovery:60,effort:'brisk'}}]}]})""")
        assert "Set 1 right: 25 lb × 10 reps" in incomplete and "Set 2 right: 30 lb × 9 reps" in incomplete,incomplete
        assert "Set 0" not in incomplete and " left:" not in incomplete,incomplete
        assert "Round 1:" not in incomplete and "Round 2: Work 0:30 · Recovery 1:00" in incomplete,incomplete
        assert "Round 3: Work 0:30 (brisk)" in incomplete and "(hard)" not in incomplete and "147 bpm" in incomplete,incomplete
        await page.reload(); await page.wait_for_timeout(600)
        again = await page.evaluate("async (id) => await RWDB.get('sessions', id)", sess["id"])
        assert again == sess, "session changed after reload"
        await page.goto(BASE + "/#settings/all"); await page.wait_for_timeout(300)
        async with page.expect_download() as dl2:
            await page.locator("[data-act=backup]").first.click()
        bpath = await (await dl2.value).path()
        fresh = await browser.new_context(viewport={"width": 390, "height": 844})
        await fresh.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        p2 = await fresh.new_page(); p2.set_default_timeout(8000)
        p2.on("pageerror", lambda e: errors.append(str(e)))
        await p2.goto(BASE + "/#settings/all"); await p2.wait_for_timeout(500)
        await p2.locator("#restore").set_input_files(bpath)
        await p2.locator("#restorePreferences").check()
        await p2.locator("#restoreConfirm").click(); await p2.wait_for_timeout(700)
        restored = await p2.evaluate("async (id) => await RWDB.get('sessions', id)", sess["id"])
        def _nn(v):
            if isinstance(v, dict): return {k:_nn(x) for k,x in v.items() if x is not None}
            if isinstance(v, list): return [_nn(x) for x in v]
            return v
        if _nn(restored) != _nn(sess):
            import json as _j
            a=_j.dumps(_nn(sess),sort_keys=True); b=_j.dumps(_nn(restored),sort_keys=True)
            i=next((k for k in range(min(len(a),len(b))) if a[k]!=b[k]),0)
            raise AssertionError(f"backup/restore changed at: ORIG {a[max(0,i-150):i+150]} || RESTORED {b[max(0,i-150):i+150]}")
        modes = (await p2.evaluate("async () => (await RWDB.get('kv','state')).setModes")) or {}
        assert modes.get(ids["Wall sit"], {}).get("timed") is True, modes
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: set types — per-side L/R pairs (volume both sides, pair = 1 set), AMRAP label/export, timed seconds, assisted excluded from volume and records; choice remembered; share text, reload and backup/restore round-trip")

asyncio.run(main())
