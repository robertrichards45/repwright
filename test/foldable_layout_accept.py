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
                    if route == "train": assert L["navH"] == 0 and L["dock"] and L["dock"]["bottom"] <= h + 1, f"{w}x{h}: a workout has the whole screen, with its bar at the bottom {L}"; continue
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
        dock = await page.evaluate("()=>{const d=document.querySelector('.train-dock').getBoundingClientRect();return {h:d.height,bottom:d.bottom,tabs:innerHeight}}")
        assert dock["h"] <= 678 * 0.32 and dock["bottom"] <= dock["tabs"] + 1, f"closed Duo dock too tall or under the tabs {dock}"
        for name in ("Talk to Coach", "Workout music", "Skip", "Pause rest timer", "Log set"):
            await expect(page.get_by_role("button", name=name, exact=True).first).to_be_visible()
        await expect(page.locator("#elapsed")).to_be_visible()
        print("  ok 466x678 closed Duo dock", round(dock["h"]))
        await ctx.close()

        # A short non-Duo screen must retain the wrapping controls. Test with
        # a long exercise name and the saved larger-text preference, not just
        # document overflow: a clipped dock button can still look "visible".
        for width, size, expected in ((360, "standard", 1), (375, "standard", 1), (360, "largest", 1.3)):
            ctx = await browser.new_context(viewport={"width":width,"height":678}, is_mobile=True,
                                            has_touch=True, service_workers="block")
            await ctx.route("**/*", lb)
            page = await ctx.new_page()
            await page.goto(BASE+"/#today")
            await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
            await page.evaluate("""async size=>{
              const now=Date.now(), name='Single-arm chest-supported dumbbell row, neutral grip';
              const settings=__rw.state.S;
              settings.settings.textSize=size; await RWDB.put('kv','state',settings);
              await RWDB.put('kv','active',{id:'short-rest',name:'Upper A',start:now-3600000,swaps:[],
                restEnd:now+90000,restFor:name,restSource:{exercise:'row',set:'first',at:now-1000},
                exercises:[{uid:'row',exId:'dumbbell-row',name,kind:'strength',target:{sets:2,reps:'8',rest:90},
                  sets:[{id:'first',t:'n',done:true,w:'35',u:'lb',r:'8',at:now-1000},
                        {id:'next',t:'n',done:false,w:'35',u:'lb',r:''}]}]});
            }""", size)
            await page.reload()
            await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
            await page.goto(BASE+"/#train")
            await expect(page.locator("#timer")).to_be_visible()
            await expect(page.locator(".train-dock .tb-info")).to_contain_text("Entered load: 35 lb")
            result = await page.evaluate("""()=>{
              const blocked=[...document.querySelectorAll('.train-dock button, nav.tabs a')].flatMap(button=>{
                const r=button.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2;
                return r.width&&(r.left<0||r.right>innerWidth+1||!button.contains(document.elementFromPoint(x,y)))
                  ?[button.getAttribute('aria-label')||button.textContent.trim()]:[];
              });
              return {blocked, scale:Number(getComputedStyle(document.documentElement).getPropertyValue('--ts'))};
            }""")
            assert result["scale"]==expected and not result["blocked"], (width,size,result)
            print(f"  ok {width}x678 {size}: all workout controls reachable")
            await ctx.close()
        await browser.close()
    print("PASS foldable layouts: opened iPhone Duo uses a side rail; closed and ordinary iPhones keep the bottom bar")

asyncio.run(main())
