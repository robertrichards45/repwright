"""Chromium acceptance: a backup made mid-workout brings the workout back on a new device, and never replaces
a workout already open there (RW-03.02, RW-03.04). Synthetic data."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def phone(browser, errors):
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, accept_downloads=True)
    await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
    page = await ctx.new_page(); page.set_default_timeout(8000); page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE + "/#today"); await page.wait_for_timeout(500)
    return page

async def start(page, name, slug):
    await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
    await page.get_by_role("button", name="Start blank workout", exact=True).click()
    await page.get_by_role("button", name="Add exercise", exact=True).click()
    await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill(name)
    await page.locator(f'#pickList [data-pick="{slug}"]').first.click(); await page.wait_for_timeout(200)

async def restore(page, path):
    await page.goto(BASE + "/#settings"); await page.wait_for_timeout(300)
    await page.locator("#restore").set_input_files(path)
    await expect(page.locator("#restoreConfirm")).to_be_visible()
    preview = await page.locator("[aria-label='Backup restore counts']").inner_text()
    await page.locator("#restoreConfirm").click(); await page.wait_for_timeout(700)
    return preview

async def main():
    errors = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        a = await phone(browser, errors)
        await start(a, "Barbell bench press", "barbell-bench-press")
        await a.locator('input[data-ei="0"][data-si="0"][data-in="w"]').fill("135")
        await a.locator('input[data-ei="0"][data-si="0"][data-in="r"]').fill("8")
        await a.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click(); await a.wait_for_timeout(300)
        await a.locator('#timer button[data-d="pause"]').click()
        await expect(a.locator("#timer")).to_contain_text("Rest paused")
        frozen_ms=await a.evaluate("async()=> (await RWDB.get('kv','active')).restPausedMs")
        assert isinstance(frozen_ms,int) and frozen_ms>0
        await a.goto(BASE + "/#settings"); await a.wait_for_timeout(300)
        # Storage may have a more recent set correction or food entry than the open tab.
        await a.evaluate("""async () => {
          const active=await RWDB.get('kv','active');
          active.exercises[0].sets[0].feedback={effort:'hard',note:'Last rep slowed'};
          await RWDB.put('kv','active',active);
          await RWDB.put('meals','2026-12-07',[{id:'saved-snapshot-meal',name:'Saved meal',kcal:220}]);
          const state=(await RWDB.get('kv','state'))||window.__rw.state.S;
          await RWDB.put('kv','state',{...state,body:[{date:'2026-12-06',weight:208,waist:36}],profile:{...state.profile,firstName:'Latest profile'}});
        }""")
        async with a.expect_download() as dl:
            await a.locator("[data-act=backup]").first.click()
        path = await (await dl.value).path()
        await a.wait_for_function("async()=>!!(await RWDB.get('kv','state')).lastBackup?.at")
        assert await a.evaluate("async()=> (await RWDB.get('kv','state')).profile.firstName") == "Latest profile"

        # New phone: the in-progress workout comes back with its logged set, and the checksum still verifies.
        b = await phone(browser, errors)
        preview = await restore(b, path)
        assert "Workout in progress: 1 to add" in preview, preview
        assert "Body measurements: 2 fields to add" in preview, preview
        active = await b.evaluate("async () => await RWDB.get('kv','active')")
        assert active and active["exercises"][0]["name"] == "Barbell bench press", active
        assert active["restEnd"]==0 and active["restPausedMs"]==frozen_ms
        assert [s["w"], s["r"], s["done"]] == ["135", "8", True] if (s := active["exercises"][0]["sets"][0]) else False
        assert s["feedback"] == {"effort":"hard","note":"Last rep slowed"}
        assert (await b.evaluate("async () => (await RWDB.get('meals','2026-12-07'))[0].id")) == "saved-snapshot-meal"
        await b.goto(BASE + "/#train"); await b.wait_for_timeout(300)
        assert await b.locator("[data-act=finishW]").count() >= 1
        await expect(b.locator("[data-set-feedback]").first).to_contain_text("Last rep slowed")
        await expect(b.locator("#timer")).to_contain_text("Rest paused")
        await expect(b.locator('#timer button[data-d="resume"]')).to_be_visible()

        # A phone with its own open workout keeps it.
        c = await phone(browser, errors)
        await start(c, "Barbell curl", "barbell-curl")
        await c.evaluate("""async()=>{
          const state=(await RWDB.get('kv','state'))||window.__rw.state.S;
          await RWDB.put('kv','state',{...state,body:[{date:'2026-12-06',weight:206}]});
        }""")
        preview = await restore(c, path)
        assert "Workout in progress: This device’s open workout stays in place." in preview, preview
        assert "Body measurements: 1 field to add · 1 conflicting field kept from this device" in preview, preview
        assert await c.evaluate("async()=> (await RWDB.get('kv','state')).body") == [{"date":"2026-12-06","weight":206,"waist":36}]
        assert (await c.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].name")) == "Barbell curl"
        # A version-one file can contain an older open copy and its completed
        # record. The preview must not promise a second copy as an open workout.
        with open(path) as exported:
            duplicate=json.load(exported)
        duplicate.pop("integrity",None)
        duplicate["sessions"].append({**duplicate["active"],"end":duplicate["active"]["start"]+120000,"source":"repwright"})
        d=await phone(browser,errors)
        preview=await restore(d,{"name":"already-completed.json","mimeType":"application/json","buffer":json.dumps(duplicate).encode()})
        assert "Workout in progress: Already completed; won’t reopen as an active workout." in preview,preview
        assert await d.evaluate("async()=> !(await RWDB.get('kv','active')) && (await RWDB.keys('sessions')).length===1")
        # A separate write arriving immediately before the restore transaction may
        # leave a newer workout open OR already finish the workout kept in the backup.
        for variant in ("opened", "finished"):
            nearly = await phone(browser, errors)
            await nearly.goto(BASE + "/#settings")
            await nearly.locator("#restore").set_input_files(path)
            await expect(nearly.locator("#restoreConfirm")).to_be_visible()
            assert "Workout in progress: 1 to add" in await nearly.locator("[aria-label='Backup restore counts']").inner_text()
            await nearly.evaluate("""variant => {
              const putBackup=RWDB.putBackup;
              RWDB.putBackup=async (changes,...args)=>{
                const pending=changes.kv.find(([key])=>key==='active')[1];
                if(variant==='opened') await RWDB.put('kv','active',{...pending,id:'local-new',name:'New local workout'});
                else await RWDB.put('sessions',pending.id,{...pending,end:Date.now(),name:'Already finished locally'});
                return putBackup(changes,...args);
              };
            }""", variant)
            await nearly.locator("#restoreConfirm").click()
            await expect(nearly.get_by_text("Local records changed. Nothing from the backup was saved.",exact=False)).to_be_visible()
            state=await nearly.evaluate("async()=>({active:await RWDB.get('kv','active')||null,sessions:(await RWDB.all('sessions')).map(x=>x[1]),meals:await RWDB.all('meals')})")
            assert not state["meals"], "the conflict should prevent all backup writes"
            if variant=="opened":
                assert state["active"]["id"]=="local-new" and not state["sessions"]
            else:
                assert not state["active"] and [s["name"] for s in state["sessions"]]==["Already finished locally"]
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: mid-workout backup restores the open workout (with logged set) on a new phone, verified by checksum; existing or just-saved local workouts are kept, and conflicts leave no partial restore")

asyncio.run(main())
