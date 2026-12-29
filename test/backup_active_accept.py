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
    await page.goto(BASE + "/#settings/all"); await page.wait_for_timeout(300)
    await page.locator("#restore").set_input_files(path)
    await expect(page.locator("#restoreConfirm")).to_be_visible()
    preview = await page.locator("[aria-label='Backup restore counts']").inner_text()
    await page.locator("#restoreConfirm").click(); await page.wait_for_timeout(700)
    return preview

async def custom_exercise_backup_validation(browser, errors):
    page=await phone(browser,errors)
    try:
        await page.goto(BASE+"/#settings/all")
        await page.wait_for_function("()=>!!document.querySelector('#restore')?.onchange")
        before=await page.evaluate("async()=>({state:await RWDB.get('kv','state'),sessions:await RWDB.all('sessions')})")
        exercise={"id":"custom-safe-exercise","n":"Fixture step-up","m":"custom","s":"","e":"","p":"","r":None,"f":"","custom":True}
        session={"id":"backup-saved-session","name":"Backup test workout","start":1766000000000,"exercises":[]}
        backup={"app":"Repwright","version":1,"programs":[],"sessions":[session]}
        for invalid in [{"x":exercise}, [None], [{"id":"custom-crash"}], [exercise,{**exercise,"n":"Conflicting name"}]]:
            await page.locator("#restore").set_input_files({
                "name":"custom-exercises.json","mimeType":"application/json",
                "buffer":json.dumps({**backup,"state":{"customEx":invalid}}).encode(),
            })
            await expect(page.get_by_text("Backup contains invalid custom exercises. No records changed.",exact=True)).to_be_visible()
            await expect(page.locator("#restoreConfirm")).to_have_count(0)
            assert await page.evaluate("async()=>({state:await RWDB.get('kv','state'),sessions:await RWDB.all('sessions')})") == before
        await restore(page,{"name":"valid-custom-exercise.json","mimeType":"application/json",
            "buffer":json.dumps({**backup,"state":{"customEx":[exercise]}}).encode()})
        await page.reload()
        await page.wait_for_function("async()=> (await RWDB.get('kv','state'))?.customEx?.some(x=>x.id==='custom-safe-exercise')")
        assert await page.evaluate("async id=> (await RWDB.get('kv','state')).customEx.find(x=>x.id===id)",exercise["id"]) == exercise
        verified=await page.evaluate("async id=>RWDB.get('sessions',id)",session["id"])
        assert verified["name"] == session["name"]
        print("PASS invalid custom exercise rejects entire backup; valid workout and exercise survive reload")
    finally:
        await page.context.close()

async def water_backup_validation(browser, errors):
    page=await phone(browser,errors)
    try:
        await page.goto(BASE+"/#settings/all")
        await page.wait_for_function("()=>!!document.querySelector('#restore')?.onchange")
        data={"app":"Repwright","version":1,"programs":[],"sessions":[],
              "hydration":{"v":1,"days":{"2026-13-01":[{"id":"drink","ml":250,"at":1765195200000}]}}}
        async def select(name):
            await page.locator("#restore").set_input_files({"name":name,"mimeType":"application/json",
                                                            "buffer":json.dumps(data).encode()})
        await select("damaged-water.json")
        await expect(page.locator(".toast")).to_contain_text("invalid water log date")
        assert await page.locator("#restoreConfirm").count()==0
        assert not await page.evaluate("async()=>await RWDB.get('kv','hydration')")
        data["hydration"]["days"]["2028-02-29"]=data["hydration"]["days"].pop("2026-13-01")
        await select("valid-water.json")
        await page.locator("#restoreConfirm").click()
        await expect(page.locator(".toast")).to_contain_text("Backup restored")
        assert await page.evaluate("async()=>RWHydration.total(await RWDB.get('kv','hydration'),'2028-02-29')")==250
    finally:
        await page.context.close()
    print("PASS invalid water log date refuses before preview; valid 250 mL leap-day entry restores exactly")


async def most_recent_backup_selection(browser, errors):
    page = await phone(browser, errors)
    try:
        await page.goto(BASE + "/#settings/all")
        await page.wait_for_function("() => !!document.querySelector('#restore')?.onchange")
        await page.evaluate("""() => {
          const read = File.prototype.text;
          const verify = RWBackupIntegrity.verify;
          window.__checkedBackupIds = [];
          RWBackupIntegrity.verify = (backup, ...args) => {
            window.__checkedBackupIds.push(backup.sessions[0].id);
            return verify(backup, ...args);
          };
          File.prototype.text = async function() {
            const data = await read.call(this);
            const key = this.name.split('-')[0];
            if (!['older','newer'].includes(key)) return data;
            window.__heldBackups ??= {};
            return new Promise(resolve => {
              window.__heldBackups[key] = () => resolve(data);
            });
          };
        }""")
        def fixture(name, ids):
            return {"name":name, "mimeType":"application/json", "buffer":json.dumps({
                "app":"Repwright", "version":1, "programs":[],
                "sessions":[{"id":id, "name":id, "start":1765195200000, "exercises":[]} for id in ids],
            }).encode()}

        restore_input = page.locator("#restore")
        await restore_input.set_input_files(fixture("older-selection.json", ["older-first", "older-second"]))
        await page.wait_for_function("() => !!window.__heldBackups?.older")
        await restore_input.set_input_files(fixture("newer-selection.json", ["newer-workout"]))
        await page.wait_for_function("() => !!window.__heldBackups?.newer")
        # A routine Settings redraw can replace the input while the file is still being read.
        await page.evaluate("() => { render(); window.__heldBackups.newer(); }")
        await expect(page.locator("[aria-label='Backup restore counts']")).to_contain_text("Workouts: 1 to add")
        await expect(page.get_by_role("dialog").get_by_text("newer-selection.json",exact=True)).to_be_visible()
        await page.evaluate("""async () => {
          window.__heldBackups.older();
          await new Promise(resolve => setTimeout(resolve, 0));
        }""")
        assert await page.evaluate("() => window.__checkedBackupIds") == ["newer-workout"], "An older file was processed after a newer selection."
        await page.locator("#restoreConfirm").click()
        await expect(page.get_by_text("Backup restored.",exact=True)).to_be_visible()
        assert await page.evaluate("() => RWDB.keys('sessions')") == ["newer-workout"]
    finally:
        await page.context.close()


async def reject_invalid_workout_rows(browser, errors):
    page = await phone(browser, errors)
    try:
        await page.goto(BASE + "/#settings/all")
        await page.wait_for_function("() => !!document.querySelector('#restore')?.onchange")
        read = """async () => ({active:await RWDB.get('kv','active'),
            sessions:await RWDB.all('sessions'), plans:await RWDB.all('programs'),
            meals:await RWDB.all('meals'), state:await RWDB.get('kv','state')})"""
        before = await page.evaluate(read)
        workout = {"id":"synthetic-workout", "start":1765195200000, "exercises":[None]}
        valid_session = {"id":"otherwise-valid-workout", "start":1765195200000, "exercises":[]}
        for kind, override in [
            ("open workout", {"active":workout}),
            ("finished workout", {"sessions":[valid_session,workout]}),
            ("workout set", {"active":{**workout,"exercises":[{"name":"Synthetic bench","sets":[None]}]}}),
        ]:
            data = {"app":"Repwright","version":1,"programs":[],"sessions":[valid_session],
                    "meals":{"2026-12-07":[{"id":"synthetic-meal","name":"Synthetic apple","cal":90}]},
                    **override}
            await page.locator("#restore").set_input_files({"name":"malformed-workout.json",
                "mimeType":"application/json","buffer":json.dumps(data).encode()})
            await expect(page.get_by_text("Backup contains invalid workout entries. No records changed.",exact=True)).to_be_visible(timeout=2000)
            await expect(page.locator("#restoreConfirm")).to_have_count(0)
            assert await page.evaluate(read) == before, kind
        date_only = {**valid_session,"id":"date-only-workout","dateOnly":True,"recordedDate":"2026-02-30"}
        data = {"app":"Repwright","version":1,"programs":[],"sessions":[valid_session,date_only],
                "meals":{"2026-12-07":[{"id":"date-fixture-meal","name":"Fixture oats","cal":90}]}}
        await page.locator("#restore").set_input_files({"name":"damaged-recorded-date.json",
            "mimeType":"application/json","buffer":json.dumps(data).encode()})
        await expect(page.get_by_text("Backup contains an invalid recorded workout date. No records changed.",exact=True)).to_be_visible()
        await expect(page.locator("#restoreConfirm")).to_have_count(0)
        assert await page.evaluate(read) == before
        data["sessions"]=[valid_session,{**valid_session,"id":"broken-workout-time","start":8640000000000001}]
        await page.locator("#restore").set_input_files({"name":"damaged-workout-time.json",
            "mimeType":"application/json","buffer":json.dumps(data).encode()})
        await expect(page.get_by_text("Backup contains an invalid workout timestamp. No records changed.",exact=True)).to_be_visible()
        await expect(page.locator("#restoreConfirm")).to_have_count(0)
        assert await page.evaluate(read) == before
        readable = {"weeks":[1], "days":[{"dow":0, "items":[{"ex":"Legacy bench"}]}]}
        for phase in (None, {"days":[]}, {"weeks":[2],"days":[{"items":[None]}]}):
            data = {"app":"Repwright","version":1,"programs":[
                        {"id":"readable-plan","blocks":[readable]},
                        {"id":"damaged-plan","blocks":[readable,phase]}],
                    "sessions":[valid_session], "meals":{"2026-12-07":[{"id":"meal","cal":90}]}}
            await page.locator("#restore").set_input_files({"name":"damaged-plan.json",
                "mimeType":"application/json","buffer":json.dumps(data).encode()})
            await expect(page.get_by_text("Backup contains invalid plan entries. No records changed.",exact=True)).to_be_visible(timeout=2000)
            await expect(page.locator("#restoreConfirm")).to_have_count(0)
            assert await page.evaluate(read) == before
        for exercises in [
            [{"uid":"repeated","name":"First"},{"uid":"repeated","name":"Second"}],
            [{"uid":"single","sets":[{"id":"repeated","r":"5"},{"id":"repeated","r":"8"}]}],
        ]:
            data = {"app":"Repwright","version":1,"programs":[],"sessions":[valid_session],
                    "active":{**workout,"exercises":exercises}}
            await page.locator("#restore").set_input_files({"name":"ambiguous-active.json",
                "mimeType":"application/json","buffer":json.dumps(data).encode()})
            await expect(page.get_by_text("Backup contains ambiguous active workout entries. No records changed.",exact=True)).to_be_visible()
            await expect(page.locator("#restoreConfirm")).to_have_count(0)
            assert await page.evaluate(read) == before
    finally:
        await page.context.close()


async def protect_new_device_reminder(browser, errors):
    page = await phone(browser, errors)
    try:
        other = await page.context.new_page()
        await other.goto(BASE + "/#today")
        await other.get_by_role("button",name="Start blank workout",exact=True).wait_for()
        await page.evaluate("()=>RWDB.put('kv','state',{...window.__rw.state.S,activeProgramId:null,startDate:null})")
        await page.goto(BASE + "/#settings/all")
        await page.wait_for_function("() => !!document.querySelector('#restore')?.onchange")
        data={"app":"Repwright","version":1,"programs":[],
              "sessions":[{"id":"incoming-session","start":1765195200000,"exercises":[]}],
              "meals":{"2026-12-07":[{"id":"incoming-meal","name":"Synthetic apple","cal":90}]},
              "workoutReminders":{"settings":{"enabled":True,"start":"17:00"}}}
        fixture={"name":"device-settings.json","mimeType":"application/json","buffer":json.dumps(data).encode()}
        await page.locator("#restore").set_input_files(fixture)
        await expect(page.get_by_role("dialog").get_by_text("Workout reminders: Will be restored",exact=False)).to_be_visible()
        await page.evaluate("""() => {
          const restore=RWDB.putBackup;
          RWDB.putBackup=async (...args)=>{
            RWDB.putBackup=restore;
            window.expectedRestoreState=args[3].expected;
            document.body.dataset.restoreTransaction='waiting';
            await new Promise(resolve=>{window.resumeRestore=resolve;});
            return restore(...args);
          };
        }""")
        await page.locator("#restoreConfirm").click()
        await expect(page.locator("body")).to_have_attribute("data-restore-transaction","waiting")
        fresh={"settings":{"enabled":True,"start":"21:00"}}
        await other.evaluate("value=>RWDB.put('kv','workoutReminders',value)",fresh)
        assert await page.evaluate("async () => JSON.stringify(await RWDB.get('kv','state')) === window.expectedRestoreState")
        await page.evaluate("()=>window.resumeRestore()")
        await expect(page.get_by_text("Local records changed. Nothing from the backup was saved. Refresh and try again.",exact=True)).to_be_visible()
        assert await other.evaluate("()=>RWDB.get('kv','workoutReminders')") == fresh
        assert await other.evaluate("()=>RWDB.keys('sessions')") == []
        assert await other.evaluate("()=>RWDB.keys('meals')") == []
        await page.get_by_role("dialog").get_by_role("button",name="Cancel",exact=True).click()
        await page.locator("#restore").set_input_files(fixture)
        await page.locator("#restoreConfirm").click()
        await expect(page.get_by_text("Backup restored.",exact=True)).to_be_visible()
        assert await other.evaluate("()=>RWDB.get('kv','workoutReminders')") == fresh
        assert await other.evaluate("()=>RWDB.keys('sessions')") == ["incoming-session"]
        assert await other.evaluate("()=>RWDB.keys('meals')") == ["2026-12-07"]
    finally:
        await page.context.close()


async def main():
    errors = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        await reject_invalid_workout_rows(browser, errors)
        await protect_new_device_reminder(browser, errors)
        await most_recent_backup_selection(browser, errors)
        await custom_exercise_backup_validation(browser, errors)
        await water_backup_validation(browser, errors)
        a = await phone(browser, errors)
        await start(a, "Barbell bench press", "barbell-bench-press")
        await a.locator('input[data-ei="0"][data-si="0"][data-in="w"]').fill("135")
        await a.locator('input[data-ei="0"][data-si="0"][data-in="r"]').fill("8")
        await a.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click(); await a.wait_for_timeout(300)
        await a.locator('#timer button[data-d="pause"]').click()
        await expect(a.locator("#timer")).to_contain_text("Rest paused")
        frozen_ms=await a.evaluate("async()=> (await RWDB.get('kv','active')).restPausedMs")
        assert isinstance(frozen_ms,int) and frozen_ms>0
        await a.goto(BASE + "/#settings/all"); await a.wait_for_timeout(300)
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

        # Interrupt the restored workout by closing its tab while offline.
        # A draft and the paused timer must survive independently of the backup file.
        await b.wait_for_function("() => !!navigator.serviceWorker.controller")
        await b.context.set_offline(True)
        await b.get_by_role("button", name="Add set", exact=True).click()
        draft = b.locator('input[data-ei="0"][data-si="1"][data-in="r"]')
        await draft.fill("7")
        await b.wait_for_function("""async () =>
          (await RWDB.get('kv','active')).exercises[0].sets[1].r === '7'
        """)
        context = b.context
        await b.close()
        reopened = await context.new_page()
        reopened.set_default_timeout(8000)
        reopened.on("pageerror", lambda e: errors.append(str(e)))
        await reopened.goto(BASE + "/#train")
        await expect(reopened.locator('input[data-ei="0"][data-si="1"][data-in="r"]')).to_have_value("7")
        await expect(reopened.locator("#timer")).to_contain_text("Rest paused")
        resumed = await reopened.evaluate("() => RWDB.get('kv','active')")
        assert resumed["restPausedMs"] == frozen_ms
        assert resumed["exercises"][0]["sets"][0]["done"] is True
        assert not resumed["exercises"][0]["sets"][1]["done"]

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
        # Reject a damaged checksummed backup before preview and confirm that
        # both the existing workout and meals remain intact. Then retry the good copy.
        with open(path, encoding="utf-8") as exported:
            damaged = json.load(exported)
        damaged["active"]["exercises"][0]["sets"][0]["r"] = "99"
        await c.evaluate("""() => RWDB.put('meals','2026-12-09',
            [{id:'local-meal',name:'Local meal',kcal:120}])""")
        state_snapshot = """async () => ({
            active:await RWDB.get('kv','active'),
            sessions:await RWDB.all('sessions'),
            programs:await RWDB.all('programs'),
            meals:await RWDB.all('meals')
        })"""
        before = await c.evaluate(state_snapshot)
        await c.goto(BASE + "/#settings/all")
        await c.locator("#restore").set_input_files({
            "name":"damaged-backup.json",
            "mimeType":"application/json",
            "buffer":json.dumps(damaged).encode(),
        })
        await expect(c.get_by_text("Backup checksum did not match. No records changed.", exact=False)).to_be_visible()
        await expect(c.locator("#restoreConfirm")).to_have_count(0)
        assert await c.evaluate(state_snapshot) == before
        # Legacy files also need unambiguous identifiers before any merge.
        ambiguous = {**damaged, "sessions": [
            {"id":"duplicate-backup-session", "start":1, "exercises":[]},
            {"id":"duplicate-backup-session", "start":2, "exercises":[]}
        ]}
        ambiguous.pop("integrity",None)
        await c.locator("#restore").set_input_files({
            "name":"duplicate-backup.json","mimeType":"application/json",
            "buffer":json.dumps(ambiguous).encode()
        })
        await expect(c.get_by_text("Backup contains duplicate workout records. No records changed.", exact=True)).to_be_visible()
        await expect(c.locator("#restoreConfirm")).to_have_count(0)
        assert await c.evaluate(state_snapshot) == before
        # A legacy file with damaged Nutrition rows must not stage a restore.
        for case, meals in [
            ("invalid-entry", {"2026-12-23":[None]}),
            ("non-calendar-day", {"2026-02-29":[{"id":"orphaned","cal":40}]}),
            ("wrong-bucket-type", {"2026-12-23":{"id":"not-a-list","cal":40}}),
            ("ambiguous-entry-ids", {"2026-12-23":[{"id":"same","cal":50},{"id":"same","cal":60}]}),
        ]:
            malformed_diary = {**ambiguous, "sessions": [], "meals": meals}
            await c.locator("#restore").set_input_files({
                "name":case+".json","mimeType":"application/json",
                "buffer":json.dumps(malformed_diary).encode()
            })
            await expect(c.get_by_text("Backup contains invalid meal log entries. No records changed.", exact=True)).to_be_visible(timeout=2000)
            await expect(c.locator("#restoreConfirm")).to_have_count(0)
            assert await c.evaluate(state_snapshot) == before
        preview = await restore(c, path)
        assert "This device’s open workout stays in place." in preview
        assert await c.evaluate(state_snapshot) == before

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
            await nearly.goto(BASE + "/#settings/all")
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
    print("PASS Chromium: backup restores logged sets and paused rest, offline reopening preserves new drafts, and damaged or conflicting restores preserve local data")

asyncio.run(main())
