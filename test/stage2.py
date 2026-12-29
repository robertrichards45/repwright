import os
import asyncio
from playwright.async_api import async_playwright
URL=os.environ.get("REPWRIGHT_PREMIUM_URL", "http://localhost:3123/").rstrip("/") + "/"; res=[]
def ok(c,m): res.append(("PASS " if c else "FAIL ")+m)
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM")); ctx=await b.new_context(viewport={"width":375,"height":812},is_mobile=True,accept_downloads=True)
        pg=await ctx.new_page(); errs=[]; pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: errs.append(m.text) if m.type=="error" else None)
        await pg.goto(URL); await pg.wait_for_timeout(600); await pg.goto(URL+"#import"); await pg.wait_for_timeout(300); await pg.click("text=Import plan"); await pg.wait_for_timeout(400)
        # notebook: add pinned note to bench, check it shows before first set
        await pg.goto(URL+"#train"); await pg.wait_for_timeout(300); await pg.locator("[data-act=startDay][data-dow='2']").first.click(); await pg.wait_for_timeout(400)
        if await pg.locator("#rcSkip").count(): await pg.click("#rcSkip"); await pg.wait_for_timeout(300)  # optional readiness check-in (RW-P47)
        await pg.locator("[data-act=exMenu]").first.click(); await pg.click("[data-act=notes]"); await pg.fill("#noteIn","Safety arms on hole 7"); await pg.click("[data-act=noteAdd]"); await pg.wait_for_timeout(200)
        await pg.keyboard.press("Escape"); await pg.evaluate("()=>document.getElementById('sheet')?.remove()"); await pg.goto(URL+"#train"); await pg.wait_for_timeout(300)
        ok("Safety arms on hole 7" in await pg.inner_text("main"), "pinned note shows before first set")
        # short on time: 25 min, must keep main lift and respect limit
        mins0=await pg.evaluate("()=>window.__rw.state.ACTIVE.exercises.length")
        await pg.click("[data-act=adjust]"); await pg.select_option("#adjMin","25"); await pg.click("[data-act=adjShort]"); await pg.wait_for_timeout(200)
        sh=await pg.inner_text("#sheet"); ok("Fit today into 25 minutes" in sh, "short-on-time proposal shown")
        await pg.screenshot(path="/tmp/t_short.png")
        await pg.click("[data-act=propAccept]"); await pg.wait_for_timeout(300)
        st=await pg.evaluate("()=>{const A=window.__rw.state.ACTIVE;return {main:A.exercises.find(e=>e.role==='main'), skipped:A.exercises.filter(e=>e.skipped).map(e=>e.name), log:A.adjustLog}}")
        ok(st["main"] and not st["main"].get("skipped"), "main lift kept: "+st["main"]["name"])
        ok(len(st["skipped"])>0, "skipped: "+", ".join(st["skipped"]))
        mins=await pg.evaluate("()=>{const A=window.__rw.state.ACTIVE; return Math.round(A.exercises.filter(e=>!e.skipped).reduce((a,e)=>a+e.sets.filter(z=>!z.done).length*(0.75+((e.target&&e.target.rest)||90)/60),0))}")
        ok(mins<=25, f"session now ~{mins} min (<=25)")
        # equipment missing: cable tower taken
        await pg.click("[data-act=adjust]"); await pg.check("[data-miss=cb]"); await pg.click("[data-act=adjEquip]"); await pg.wait_for_timeout(200)
        sh=await pg.inner_text("#sheet"); print(" equip proposal:", sh.replace("\n"," | ")[:400])
        await pg.click("[data-act=propAccept]"); await pg.wait_for_timeout(200)
        bad=await pg.evaluate("""()=>{const A=window.__rw.state.ACTIVE; return A.exercises.filter(e=>!e.skipped && !e.sets.some(z=>z.done)).map(e=>e.name).filter(n=>/cable|pulldown|pressdown|Pallof/i.test(n))}""")
        ok(not bad, "no cable exercises left when cable tower taken: "+str(bad))
        prog=await pg.evaluate("()=>JSON.stringify(window.__rw.state.PROGS['my-program'].blocks[0].days.find(d=>d.dow===2).items.map(i=>i.ex))")
        ok("Lat pulldown" in prog, "saved routine untouched")
        # travel version
        await pg.click("[data-act=adjust]"); await pg.click("[data-act=adjTravel]"); await pg.wait_for_timeout(200)
        sh=await pg.inner_text("#sheet"); print(" travel:", sh.replace("\n"," | ")[:400]); ok("Hotel" in sh, "travel version proposed")
        await pg.evaluate("()=>document.getElementById('sheet')?.remove()")
        # pause & return
        await pg.click(".train-more>summary"); await pg.click("[data-act=cancelW]"); await pg.click("#sheet [data-act=discardActive]"); await pg.wait_for_timeout(200)
        await pg.goto(URL+"#pause"); await pg.fill("#pauseWhy","Travel"); await pg.click("[data-act=pauseStart]"); await pg.wait_for_timeout(300)
        ok("PROGRAM PAUSED" in await pg.inner_text("main"), "home shows paused state")
        await pg.goto(URL+"#pause"); await pg.wait_for_timeout(200); ok("Return week" in await pg.inner_text("main"), "return screen offers editable week")
        await pg.select_option("#retWk","3"); await pg.click("[data-act=pauseEnd]"); await pg.wait_for_timeout(300)
        ok("Week 3 of 12" in await pg.inner_text("#weekChip"), "resumed at chosen week 3")
        # share
        await pg.goto(URL+"#share"); await pg.wait_for_timeout(200)
        async with pg.expect_download() as d: await pg.click("[data-act=shareMake]")
        html=open(await (await d.value).path()).read()
        ok("Read-only" in html and "Robert" not in html and "Calories" not in html, "share file read-only, no name/meals")
        await pg.screenshot(path="/tmp/t_share.png")
        ok(not errs, "no errors "+" | ".join(errs[:3]))
        await b.close()
asyncio.run(main()); print("\n".join(res))
import sys; sys.exit(1 if any(r.startswith("FAIL") for r in res) else 0)  # fail CI on any failed check
