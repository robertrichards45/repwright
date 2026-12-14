"""BR3-20: the app notices and documents its own failures: errors, failed saves, data mismatches and Coach voice cut-offs,
with likely causes, grouping, repair status and a redacted export. Synthetic data, paid network blocked."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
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
        first_severity = cards.first.locator(".row .tag").first
        check(await first_severity.is_visible() and (await first_severity.text_content()).strip() == "critical", "most severe first")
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
