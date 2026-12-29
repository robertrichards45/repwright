import os
import asyncio, json, sys
from playwright.async_api import async_playwright, expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()

URL=os.environ.get("REPWRIGHT_PREMIUM_URL", "http://localhost:3123/").rstrip("/") + "/"
res=[]
def ok(c,m): res.append(("PASS" if c else "FAIL")+" "+m); print(res[-1])
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":375,"height":812},device_scale_factor=2,is_mobile=True,has_touch=True,accept_downloads=True)
        page=await ctx.new_page(); errs=[]
        page.on("console", lambda m: errs.append(m.text) if m.type=="error" else None)
        page.on("pageerror", lambda e: errs.append(str(e)))
        await page.goto(URL); await page.wait_for_timeout(800)
        await page.screenshot(path="/tmp/s1_today.png")
        # 1 import
        await page.goto(URL+"#import"); await page.wait_for_timeout(300)
        await page.screenshot(path="/tmp/s2_import.png", full_page=False)
        await page.check("input[name=amb_legcurl][value='Standing cable leg curl (ankle strap)']")
        await page.click("text=Import plan"); await page.wait_for_timeout(500)
        st=await page.evaluate("() => { const s = window.__rw.state; const p = s.PROGS['my-program']; return {blocks:p.blocks.length, days:p.blocks.map(b=>b.days.length), items:p.blocks[0].days.map(d=>d.items.length), first:p.blocks[0].days[0].items.map(i=>i.ex+'|'+i.sets+'|'+i.reps+'|'+i.rest)}; }")
        ok(st["blocks"]==6 and st["days"][:5]==[6,6,6,6,6] and st["days"][5]==4, f"program imported: {st['blocks']} phases, days {st['days']}, items/day {st['items']}")
        ok(any("Standing cable leg curl" in x for x in st["first"]), "ambiguity choice applied (ankle-strap leg curl)")
        print(" first day:", st["first"])
        # 2 start next session and log a set
        await page.goto(URL+"#today"); await page.wait_for_timeout(400)
        await page.screenshot(path="/tmp/s3_home.png")
        btn=page.locator("[data-act=startDay]").first
        ok(await btn.count()>0, "home shows Start workout")
        hero=await page.inner_text(".hero"); print(" home hero:", hero.replace("\n"," | ")[:120])
        await page.goto(URL+"#train"); await page.wait_for_timeout(300)
        await page.locator("[data-act=startDay][data-dow='1']").first.click(); await page.wait_for_timeout(500)
        if await page.locator("#rcSkip").count(): await page.click("#rcSkip"); await page.wait_for_timeout(300)  # optional readiness check-in (RW-P47)
        # Phase cards also have check buttons. Log the first actual exercise,
        # not the first check shown anywhere in Train.
        first_ex = page.locator('.exc[id^="ex-"]').first
        inp=first_ex.locator("input[data-in=w]").first; await inp.fill("450")
        r=first_ex.locator("input[data-in=r]").first; await r.fill("8")
        await first_ex.locator("button.ck").first.click(); await page.wait_for_timeout(400)
        await page.screenshot(path="/tmp/s4_logger.png")
        a=await page.evaluate("() => window.__rw.state.ACTIVE.exercises[0].sets[0]")
        ok(a["done"] and str(a["w"])=="450" and str(a["r"])=="8", f"set logged {a['w']}x{a['r']} done={a['done']}")
        # 3 offline + reopen
        await ctx.set_offline(True)
        await page.reload(); await page.wait_for_timeout(1200)
        a2=await page.evaluate("() => window.__rw.state.ACTIVE && window.__rw.state.ACTIVE.exercises[0].sets[0]")
        ok(a2 and a2["done"] and str(a2["w"])=="450", "offline reload restored the set and session")
        page2=await ctx.new_page(); await page2.goto(URL); await page2.wait_for_timeout(1200)
        txt=await page2.inner_text("main")
        ok("Resume workout" in txt, "closed & reopened offline: home shows Resume workout")
        await page2.close()
        # 4 swap exercise (equipment busy) then finish
        await page.goto(URL+"#train"); await page.wait_for_timeout(500)
        # Use the first exercise that has an equipment-compatible equivalent; the app correctly offers none for some.
        idx=None
        for i in range(1, await page.evaluate("() => window.__rw.state.ACTIVE.exercises.length")):
            await page.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}"); await page.locator("[data-act=exMenu]").nth(i).click(); await page.locator("#sheet [data-act=busy]").click(); await page.wait_for_timeout(200)
            await page.click("[data-act=busySwap]"); await page.wait_for_timeout(300)
            if await page.locator("#pickList [data-pick]").count(): idx=i; break
            await page.evaluate("()=>document.getElementById('sheet')?.remove()")
        ok(idx is not None, f"an equivalent swap is offered (exercise #{idx})")
        name0=await page.evaluate(f"() => window.__rw.state.ACTIVE.exercises[{idx}].name")
        await page.locator("#pickList [data-pick]").first.click()
        # This imported workout has later planned uses of the original exercise.
        # Decline the future-only offer before logging a set in today's swap.
        future_offer=page.locator("#sheet .future-swap")
        await expect(future_offer.get_by_role("heading")).to_contain_text("from now on?")
        await future_offer.get_by_role("button", name="Just today", exact=True).click()
        await expect(page.locator("#sheet")).to_have_count(0)
        name1=await page.evaluate(f"() => window.__rw.state.ACTIVE.exercises[{idx}].name")
        w1=await page.evaluate(f"() => window.__rw.state.ACTIVE.exercises[{idx}].sets[0].w")
        ok(name0!=name1 and w1=="", f"swapped '{name0}' -> '{name1}', weight not copied")
        uidx=await page.evaluate(f"() => window.__rw.state.ACTIVE.exercises[{idx}].uid")
        await page.locator(f"#ex-{uidx} input[data-in=w]").first.fill("100")
        await page.locator(f"#ex-{uidx} input[data-in=r]").first.fill("10")
        await page.locator(f"#ex-{uidx} button.ck").first.click(); await page.wait_for_timeout(300)
        await _finish_tap(page, page.locator("[data-act=finishW]").first); await page.wait_for_timeout(500)
        await page.screenshot(path="/tmp/s5_finish.png")
        sheet=await page.inner_text("#sheet")
        ok("unchanged" in sheet, "finish sheet offers (not forces) applying the swap")
        await page.click("#sheet [data-act=close] >> nth=0"); await page.wait_for_timeout(300)
        prog=await page.evaluate("() => window.__rw.state.PROGS['my-program'].blocks[0].days.find(d=>d.dow===1).items.map(i=>i.ex)")
        ok(name0 in prog and name1 not in prog, "routine unchanged after session swap")
        # 5 history / progress / export
        await ctx.set_offline(False)
        await page.goto(URL+"#history"); await page.wait_for_timeout(400); h=await page.inner_text("main")
        ok("Legs A" in h, "session in history")
        await page.goto(URL+"#progress"); await page.wait_for_timeout(500); await page.screenshot(path="/tmp/s6_progress.png", full_page=True)
        pr=await page.inner_text("main"); ok("Leg press" in pr, "session in progress views (records/trend)")
        await page.goto(URL+"#settings/data"); await page.wait_for_timeout(400)
        async with page.expect_download() as dl: await page.click("[data-act=exportCsv]")
        d=await dl.value; path=await d.path(); csv=open(path).read()
        ok("Leg press" in csv and name1 in csv and "450" in csv, "export CSV contains the session")
        # extra screens
        for r in ["checkin","verdict","library","tools","plan","connect","settings","camera","fuel","more","edit/1:1","revisions"]:
            await page.goto(URL+"#"+r); await page.wait_for_timeout(350); await page.screenshot(path=f"/tmp/x_{r.replace('/','_').replace(':','_')}.png", full_page=True)
        await page.goto(URL+"#plan"); await page.wait_for_timeout(300)
        errs=[e for e in errs if "ERR_INTERNET_DISCONNECTED" not in e]
        ok(not errs, "no console errors" + ("" if not errs else ": "+" | ".join(errs[:5])))
        await b.close()
asyncio.run(main())
print("\n".join(r if isinstance(r,str) else " ".join(map(str,r)) for r in res))
# Fail the run (CI) when any check failed, not just print it.
sys.exit(1 if any((r if isinstance(r,str) else str(r[0])).startswith("FAIL") for r in res) else 0)
