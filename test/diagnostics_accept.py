"""BR3-20: the app notices and documents its own failures: errors, failed saves, data mismatches and Coach voice cut-offs,
with likely causes, grouping, repair status and a redacted export. Synthetic data, paid network blocked."""
import asyncio, json, os, re, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def private_workout_trace(browser):
    """Exercise the mounted Coach and diagnostics paths, with egress blocked."""
    ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", accept_downloads=True)
    traffic, console = [], []
    await ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE)
    async def route(r):
        if not r.request.url.startswith(BASE + "/") or r.request.method != "GET":
            traffic.append((r.request.method, r.request.url, r.request.post_data))
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await ctx.route("**/*", route)
    page = await ctx.new_page()
    page.on("console", lambda message: console.append(message.text))
    await page.goto(BASE + "/#coach")
    field = page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate("""async()=> {
      const now=Date.now(), s=window.__rw.state.S;
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,guideAutoStart:false,automaticWorkoutReviews:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'trace-bench',name:'Workout',start:now-120000,swaps:[],
        equipmentToday:{version:1,available:['bb','db','bn','cb','mc','rk']},
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:3,reps:'8',rest:120},sets:[{id:'saved',t:'n',done:true,at:now-30000,r:'8',w:'135',u:'lb'},
            {id:'open',t:'n',done:false,r:'',w:'135',u:'lb'},{id:'later',t:'n',done:false,w:'135',u:'lb'}]}]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>window.__rw?.state?.ACTIVE?.id==='trace-bench'")
    await expect(field).to_be_visible()
    trace = lambda: page.evaluate("()=>RWDB.coachTroubleshooting('read')")
    async def open_trace():
        await page.goto(BASE + "/#diagnostics")
        await page.locator("[data-act=coachTroubleshoot]").click()
        await expect(page.get_by_role("heading", name="Private Coach troubleshooting")).to_be_visible()
    async def say(words):
        return await page.evaluate("words=>window.__rw.coachVoiceChange(words)", words)
    async def wait_rows(count):
        # Poll the awaited IndexedDB value, not an async predicate's Promise handle.
        for _ in range(100):
            rows = (await trace())["rows"]
            if len(rows) == count:
                return rows
            await asyncio.sleep(.05)
        raise Fail(f"expected {count} private edit trace entries, got {len(rows)}")

    off = "Change my remaining barbell bench press sets to 115 lb"
    on = "Change my remaining barbell bench press sets to 125 lb"
    await say(off)
    await expect(page.locator("[data-act=coachChangeConfirm]").last).to_be_visible()
    check(not (await trace())["enabled"] and not (await trace())["rows"], "the mounted Coach never traces by default")
    await open_trace()
    await page.get_by_role("button", name="Turn on local trace").click()
    await expect(page.get_by_text("Recording is on.", exact=True)).to_be_visible()
    await page.goto(BASE + "/#coach")
    await expect(page.get_by_role("dialog", name="Private Coach troubleshooting")).to_have_count(0)

    offered = await say(on)
    rows = await wait_rows(1)
    check(rows[0]["heard"] == on and rows[0]["reply"] in offered["text"] and rows[0]["status"] == "review offered",
          "exact recognized local words and surfaced Coach reply are review-only")
    sets = lambda: page.evaluate("async()=> (await RWDB.get('kv','active')).exercises[0].sets.map(row=>row.w)")
    check(await sets() == ["135", "135", "135"], "an offer alone makes no durable update")
    await page.locator("[data-act=coachChangeConfirm]").last.click()
    rows = await wait_rows(2)
    weights = await sets()
    check(sum(r["path"] == "Coach review" and r["status"] == "saved and verified" for r in rows) == 1 and weights == ["135","125","125"],
          "deliberate Coach confirmation agrees with exact durable rows")

    # Exercise the typed route as well and simulate a definite refused write,
    # not a successful write with a lost acknowledgement.
    typed = "Change my remaining barbell bench press sets to 120 lb"
    await field.fill(typed)
    await field.press("Enter")
    rows = await wait_rows(3)
    check(sum(r["heard"] == typed and r["status"] == "review offered" for r in rows) == 1, "typed workout review records the exact request")
    await page.evaluate("""()=>{window.originalActiveCAS=RWDB.compareAndPutActive;
      RWDB.compareAndPutActive=async()=>false;}""")
    await page.locator("[data-act=coachChangeConfirm]").last.click()
    rows = await wait_rows(4)
    await page.evaluate("()=>{RWDB.compareAndPutActive=window.originalActiveCAS;delete window.originalActiveCAS;}")
    check(sum(r["status"] == "saved and verified" for r in rows) == 1 and
          sum(r["path"] == "Coach review" and not r["heard"] and r["status"] == "not saved" for r in rows) == 1 and
          await sets() == ["135","125","125"],
          "a refused write never receives the verified status")

    # A trace-only sentinel distinguishes new diagnostic storage from normal
    # Coach chat history, which the existing full backup intentionally keeps.
    marker = "synthetic trace-only line not in workout or chat"
    epoch = (await trace())["epoch"]
    await page.evaluate("""([epoch,heard])=>RWDB.coachTroubleshooting('append',
      {epoch,heard,reply:'Test reply',path:'Coach review',status:'heard'})""", [epoch,marker])
    await open_trace()
    review = page.get_by_role("textbox",name="Review before copying")
    await expect(review).to_have_value(re.compile(re.escape(marker)))
    await page.get_by_role("button", name="Copy reviewed trace").click()
    await expect(page.get_by_text("Trace copied. Share it only if you choose.",exact=True)).to_be_visible()
    check(marker in await page.evaluate("()=>navigator.clipboard.readText()"), "private review goes only to explicitly requested clipboard")
    await page.evaluate("""()=>Object.defineProperty(navigator,'clipboard',{configurable:true,
      value:{readText:()=>Promise.resolve(window.testCopied||''),writeText:()=>Promise.reject(Error('simulated WKWebView rejection'))}})""")
    await page.get_by_role("button",name="Copy reviewed trace").click()
    await expect(page.get_by_text("Clipboard unavailable.",exact=False)).to_be_visible()
    check(await review.evaluate("e=>e.selectionStart===0&&e.selectionEnd===e.value.length"), "rejected native clipboard leaves selected reviewed text")
    await page.evaluate("()=>delete navigator.clipboard")
    await page.get_by_role("button",name="Done",exact=True).click()
    await page.locator("[data-act=diagCopy]").click()
    # Verify the newly copied report, not the previous private clipboard value.
    for _ in range(100):
        report = await page.evaluate("()=>navigator.clipboard.readText()")
        if report.startswith("# BeyondRep incident report"):
            break
        await asyncio.sleep(.05)
    check(report.startswith("# BeyondRep incident report"), "sanitized diagnostics report reaches the clipboard")
    check(marker not in report, "sanitized diagnostics copy excludes the private trace")
    await page.goto(BASE + "/#settings/all")
    async with page.expect_download() as downloaded:
        await page.locator("[data-act=backup]").click()
    path = await (await downloaded.value).path()
    with open(path, encoding="utf-8") as f: backup = json.load(f)
    check("coachTroubleshooting" not in backup and marker not in json.dumps(backup), "full backup excludes the separate private trace")
    check(not traffic and not any(marker in event or on in event for event in console), "no network body or console transcript")

    await open_trace()
    await page.get_by_role("button",name="Clear trace").click()
    await expect(review).to_have_value("")
    late = """([epoch,heard])=>RWDB.coachTroubleshooting('append',
      {epoch,heard,reply:'Late reply',path:'Coach review',status:'review offered'})"""
    check(await page.evaluate(late,[epoch,marker]) is False, "pre-clear callback cannot append after Clear")
    epoch = (await trace())["epoch"]
    await page.get_by_role("button",name="Turn off and clear").click()
    await expect(page.get_by_text("Recording is off.",exact=True)).to_be_visible()
    check(await page.evaluate(late,[epoch,marker]) is False and not (await trace())["rows"], "turning recording off fences in-flight append")
    await ctx.close()

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        await private_workout_trace(browser)
        ctx = await browser.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True)
        await ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE)
        async def route(r):
            if not r.request.url.startswith(BASE + "/"): return await r.abort()
            await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        await page.goto(BASE); await page.wait_for_timeout(500)
        journal = lambda: page.evaluate("async()=>{await window.__rw.incidentsIdle();return await RWDB.get('kv','incidents')}")
        groups = lambda j: list((j or {}).get("groups", {}).values())
        by = lambda j, code: [g for g in groups(j) if g["code"] == code]

        print("Errors and failed saves")
        await page.evaluate("()=>setTimeout(()=>{throw new TypeError('cannot read \"my bench note\" of undefined: synthetic private cardio detail')},0)")
        await page.wait_for_timeout(300)
        j = await journal()
        err = by(j, "app.error")
        check(err and err[0]["severity"] == "error", "uncaught error recorded")
        check("my bench note" not in json.dumps(j) and "synthetic private cardio detail" not in json.dumps(j), "quoted and unquoted app error messages are never stored")
        check(err[0]["samples"][-1]["detail"] == "TypeError", "known exception class is retained for diagnosis")
        await page.evaluate("()=>window.__rw.noteIncident('save.failed',{detail:'QuotaExceededError: disk full'})")
        j = await journal()
        check(by(j, "save.failed")[0]["severity"] == "critical", "failed save recorded as critical")

        print("Coach voice cut-offs: distinguishable causes; deliberate endings ignored")
        evidence = [
            {"reason":"peer-failed", "online":False, "wentOffline":True, "duration":4100},
            {"reason":"channel-closed", "audioRouteChanged":True, "online":True, "duration":9000},
            {"reason":"background", "hidden":True, "duration":12000},
            {"reason":"provider-error", "providerStatus":429, "duration":1500},
            {"reason":"network", "online":True, "duration":7000},
        ]
        for e in evidence:
            await page.evaluate("e=>window.__rw.noteVoiceEnd(e)", e); await page.wait_for_timeout(2100)
        for reason in ["user-end", "idle", "limit", "sheet-closed", "paused"]:
            await page.evaluate("r=>window.__rw.noteVoiceEnd({reason:r,duration:5000})", reason)
        j = await journal()
        causes = sorted({s["cause"] for g in by(j, "voice.cutoff") for s in g["samples"]})
        check(causes == ["audio-route", "connectivity", "os-interruption", "provider"], f"five cut-offs classified {causes}")
        total = sum(g["count"] for g in by(j, "voice.cutoff"))
        check(total == 5, "deliberate endings (End, idle, limit, closing, pause) are not incidents")
        check(all(s["confidence"] in ("high", "medium", "low") and s["alternatives"] for g in by(j, "voice.cutoff") for s in g["samples"]), "every cause has a confidence and alternatives")
        # An app error right before a cut-off points to code.
        await page.evaluate("()=>setTimeout(()=>{throw new Error('render failed')},0)"); await page.wait_for_timeout(200)
        await page.evaluate("()=>window.__rw.noteVoiceEnd({reason:'channel-closed',online:true,duration:3000})")
        j = await journal()
        check(any(s["cause"] == "code" for g in by(j, "voice.cutoff") for s in g["samples"]), "a cut-off right after an app error is attributed to code")

        print("Storms, corruption, integrity")
        before = sum(g["count"] for g in groups(await journal()))
        for _ in range(5): await page.evaluate("()=>window.__rw.noteIncident('ai.stalled',{op:'coach',detail:'same'})")
        j = await journal()
        check(sum(g["count"] for g in groups(j)) == before + 1, "an identical burst within 2 s is recorded once")
        await page.evaluate("()=>RWDB.put('kv','incidents',{version:1,groups:{x:{code:'garbage'}}})")
        await page.evaluate("()=>window.__rw.noteIncident('save.failed',{detail:'after corruption'})")
        j = await journal()
        check(by(j, "journal.reset") and by(j, "save.failed"), "a corrupted journal is reset, noted, and recording continues")
        await page.evaluate("""async()=>{const s={id:'bad',source:'repwright',name:'X',start:Date.now()-864e5,end:Date.now()-864e5+3600e3,volumeLb:99999,setCount:1,prs:[],
          exercises:[{uid:'u',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[{id:'a',t:'n',w:'100',u:'lb',r:'5',done:true}]}]};
          await RWDB.put('sessions','bad',s);}""")
        await page.reload(); await page.wait_for_timeout(6500)
        j = await journal()
        inv = by(j, "data.invariant")
        check(inv and "1 of" in inv[0]["samples"][-1]["detail"] and "bench" not in json.dumps(inv).lower(), "stored-total mismatch found and reported as a count only")

        print("Owner view, status workflow and export")
        await page.evaluate("()=>window.__rw.noteVoiceEnd({reason:'peer-failed',online:false,wentOffline:true,duration:2500})")
        await journal()
        await page.goto(BASE + "/#help"); await page.wait_for_timeout(400)
        check(await page.locator('a[href="#diagnostics"]').count() == 1, "Help & status links to detected problems")
        await page.goto(BASE + "/#diagnostics"); await page.wait_for_timeout(700)
        cards = page.locator("#diagList [data-fp]")
        check(await cards.count() >= 3, "problems listed (reset, save failure, integrity)")
        first = await cards.first.inner_text()
        check("critical" in first.lower(), "most severe first")
        await page.locator("#diagArea").select_option("voice"); await page.wait_for_timeout(400)
        titles = await page.locator("#diagList [data-fp] > .row b").all_inner_texts()
        check(titles and all("Coach stopped" in t for t in titles), "area filter")
        card = page.locator("#diagList [data-fp]").first
        await card.locator("summary").click()
        await card.locator("[data-diag=status]").select_option("resolved")
        await card.locator("[data-act=diagSave]").click(); await page.wait_for_timeout(300)
        check("regression evidence" in await card.locator('[role=status]').inner_text(), "can't resolve without regression evidence")
        await card.locator("[data-diag=regression]").fill("test/diagnostics_accept.py")
        await card.locator("[data-act=diagSave]").click(); await page.wait_for_timeout(700)
        fp = await card.get_attribute("data-fp")
        j = await journal()
        check(j["groups"][fp]["status"] == "resolved", "resolved with evidence")
        screen = j["groups"][fp]["screen"]
        await page.goto(BASE + "/#" + screen); await page.wait_for_timeout(300)
        await page.evaluate("()=>window.__rw.noteVoiceEnd({reason:'peer-failed',online:false,wentOffline:true,duration:100})")
        j = await journal()
        await page.goto(BASE + "/#diagnostics"); await page.wait_for_timeout(500)
        reopened = [g for g in by(j, "voice.cutoff") if g["status"] == "reopened"]
        check(fp in [g["fp"] for g in reopened], "recurrence reopens the resolved problem")
        await page.locator("#diagArea").select_option("")
        await page.locator("[data-act=diagCopy]").click(); await page.wait_for_timeout(400)
        md = await page.evaluate("()=>navigator.clipboard.readText()")
        check(md.startswith("# BeyondRep incident report") and "Likely cause: connectivity" in md and "Coach stopped mid-conversation" in md, "a single report explains what, when, cause and evidence")
        check("my bench note" not in md and "synthetic private cardio detail" not in md and "99999" not in md, "export is redacted")
        await page.locator("[data-act=diagClear]").click()
        check(len(groups(await journal())) > 0, "delete needs a second tap")
        await page.locator("[data-act=diagClear]").click(); await page.wait_for_timeout(400)
        check(groups(await journal()) == [], "owner can delete everything")
        await browser.close()
    print("diagnostics_accept: PASS")

try: asyncio.run(main())
except Fail as e: print("FAIL", e); sys.exit(1)
