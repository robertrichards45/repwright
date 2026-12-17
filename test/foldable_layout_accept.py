"""iPhone Duo and other foldables (owner request 2026-12-16): opened (about 890 x 626 points, wider than tall) the
main navigation becomes a side rail so it doesn't take height; closed (about 474 x 696) and on ordinary iPhones it
stays a bottom bar. The active workout's dock and the page never run under the navigation or off screen."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ACTIVE = """async()=>{const now=Date.now();await RWDB.put('kv','active',{id:'wa',name:'Lower A',start:now-120e3,swaps:[],
 exercises:[{uid:'a1',exId:'back-squat',name:'Back squat',kind:'strength',target:{sets:3,reps:'5',rest:150},sets:[1,2,3].map(n=>({id:'as'+n,t:'n',w:'',u:'lb',r:'',done:false}))}]});}"""
LAYOUT = """()=>{const n=document.querySelector('nav.tabs').getBoundingClientRect(),m=document.querySelector('main').getBoundingClientRect(),
 d=document.querySelector('.train-dock,.thumbbar')?.getBoundingClientRect();
 return {navW:n.width,navH:n.height,navLeft:n.left,navTop:n.top,mainLeft:m.left,docW:document.documentElement.scrollWidth,vw:innerWidth,
  dock:d?{left:d.left,right:d.right,bottom:d.bottom}:null};}"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for (w, h, rail) in ((890, 626, True), (840, 626, True), (626, 890, False), (474, 696, False), (390, 844, False)):
            ctx = await browser.new_context(viewport={"width":w,"height":h}, service_workers="block")
            async def lb(r):
                if not r.request.url.startswith(BASE+"/"): return await r.abort()
                if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
                return await r.continue_()
            await ctx.route("**/*", lb); page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
            await page.goto(BASE+"/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
            await page.evaluate(ACTIVE); await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
            for route in ("today", "train", "plan", "library"):
                await page.goto(BASE+"/#"+route); await page.wait_for_timeout(500)
                L = await page.evaluate(LAYOUT)
                assert L["docW"] <= L["vw"] + 1, f"{w}x{h} {route}: page wider than the screen {L}"
                if rail:
                    assert L["navW"] < 140 and L["navH"] > h * 0.6 and L["navLeft"] <= 1, f"{w}x{h} {route}: expected a side rail {L}"
                    assert L["mainLeft"] >= L["navW"] - 1, f"{w}x{h} {route}: content under the rail {L}"
                    if L["dock"]: assert L["dock"]["left"] >= L["navW"] - 1 and L["dock"]["bottom"] <= h + 1, f"{w}x{h}: dock under the rail {L}"
                else:
                    assert L["navW"] >= w - 2 and L["navTop"] > h * 0.8, f"{w}x{h} {route}: expected a bottom bar {L}"
                    if L["dock"]: assert L["dock"]["bottom"] <= L["navTop"] + 1, f"{w}x{h}: dock under the bottom bar {L}"
            assert not errors, errors
            print(f"  ok {w}x{h} {'side rail' if rail else 'bottom bar'}")
            await ctx.close()
        # Closed iPhone Duo (about 466 x 678) mid-rest: the dock keeps every control in fewer rows.
        ctx = await browser.new_context(viewport={"width":466,"height":678}, service_workers="block")
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE+"/") and "/api/" not in r.request.url else (r.fulfill(json={"ok":True,"ai":False,"passcode":False}) if r.request.url.endswith("/api/health") else r.abort()))
        page = await ctx.new_page()
        await page.goto(BASE+"/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate("""async()=>{const now=Date.now();await RWDB.put('kv','active',{id:'wr',name:'Upper A',start:now-600000,swaps:[],restEnd:now+90000,restFor:'Barbell bench press',
          exercises:[{uid:'a1',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:3,reps:'8',rest:120},sets:[{id:'s1',t:'n',done:true,w:'185',u:'lb',r:'8',at:now-30000},{id:'s2',t:'n',done:false,w:'185',u:'lb',r:''}]}]});}""")
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE+"/#train"); await page.wait_for_selector("#timer")
        dock = await page.evaluate("()=>{const d=document.querySelector('.train-dock').getBoundingClientRect();return {h:d.height,bottom:d.bottom,tabs:document.querySelector('nav.tabs').getBoundingClientRect().top}}")
        assert dock["h"] <= 678 * 0.32 and dock["bottom"] <= dock["tabs"] + 1, f"closed Duo dock too tall or under the tabs {dock}"
        for name in ("Coach", "Workout music", "Skip", "Pause rest timer", "Log set"):
            await expect(page.get_by_role("button", name=name, exact=True).first).to_be_visible()
        await expect(page.locator("#elapsed")).to_be_visible()
        print("  ok 466x678 closed Duo dock", round(dock["h"]))
        await ctx.close()
        await browser.close()
    print("PASS foldable layouts: opened iPhone Duo uses a side rail; closed and ordinary iPhones keep the bottom bar")

asyncio.run(main())
