"""Native-mock Train: scoped removal must show review, then use a real trusted tap.
Run against the local fixture server, without an AI account or external traffic.
"""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(service_workers="block", viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
        unexpected = []
        async def local(route):
            url = route.request.url
            if not url.startswith(BASE+"/") or route.request.method != "GET":
                if any(path in url for path in ("/api/ai", "/api/realtime", "/api/voice", "/api/tts")):
                    unexpected.append(url)
                return await route.abort()
            if url.endswith("/api/health"):
                return await route.fulfill(json={"ok": True, "ai": False, "passcode": False, "diagnostics": False})
            await route.continue_()
        await ctx.route("**/*", local)
        await ctx.add_init_script("""window.removalBridge=[];
        window.RW_NATIVE={guidedCoach:true,platform:'ios'};
        window.ReactNativeWebView={postMessage:raw=>removalBridge.push(JSON.parse(raw))};""")
        page = await ctx.new_page()
        page.set_default_timeout(8000)
        errors=[]
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate("""async ()=>{
          const s=window.__rw.state.S,n=Date.now();
          Object.assign(s.settings,{aiConsent:false,guideSpoken:false,guideAutoStart:false,guideEffort:false,
            guideQuiet:false,coachMicMuted:false,guidedWarmupOffer:false});
          await RWDB.put('kv','state',s);
          const next={id:'curl-next',t:'n',done:false,w:'',r:'',u:'lb'};
          const bench={id:'bench-1',t:'n',done:true,at:n-20000,r:'8',w:'125',u:'lb'};
          const row={id:'row-next',t:'n',done:false,w:'',r:'',u:'lb'};
          await RWDB.put('kv','active',{id:'guided-removal',name:'Removal test',start:n-60000,swaps:[],
            exercises:[
              {uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[bench]},
              {uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',sets:[next]},
              {uid:'row',exId:'dumbbell-row',name:'Dumbbell row',kind:'strength',sets:[row]}
            ]});
        }""")
        await page.reload()
        await page.get_by_role("button",name="Guided Coach",exact=True).click()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        read = lambda: page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
        confirm = page.locator('[data-act="guideConfirm"]')
        status = page.locator("#guidedStatus")
        async def voice(words):
            starts = await page.evaluate("()=>removalBridge.filter(m=>m.type==='guidedListen').length")
            await page.get_by_role("button",name="Voice check-in",exact=True).click()
            await page.wait_for_function("n=>removalBridge.filter(m=>m.type==='guidedListen').length>n", arg=starts)
            await page.evaluate("""words=>{
              const id=removalBridge.filter(m=>m.type==='guidedListen').at(-1).id;
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:words}}));
            }""", words)
        initial = await read()
        phrase = "Remove Dumbbell curl from this workout"
        await voice(phrase)
        await expect(status).to_contain_text("Remove Dumbbell curl from this workout only")
        await expect(confirm).to_be_visible()
        assert await read() == initial
        await confirm.evaluate("button=>button.click()")
        assert await read() == initial
        await voice("confirm")
        await expect(status).to_contain_text("Tap Confirm")
        assert await read() == initial
        await voice("Remove uncertain lift from this workout")
        await expect(status).to_contain_text("Nothing was removed")
        await expect(confirm).to_have_count(0)
        await voice("confirm")
        await expect(status).not_to_contain_text("Tap Confirm on that exact removal review")
        assert await read() == initial
        await voice(phrase)
        await expect(confirm).to_be_visible()
        await page.evaluate("""async()=>{const current=await RWDB.get('kv','active');
          current.workoutNote='A newer write';await RWDB.put('kv','active',current);}""")
        await confirm.click()
        await expect(status).to_contain_text("Nothing was removed")
        edited = await read()
        assert edited[0]["workoutNote"] == "A newer write" and edited[0]["exercises"] == initial[0]["exercises"]
        await page.reload()
        await page.get_by_role("button",name="Guided Coach",exact=True).click()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await voice(phrase)
        await expect(confirm).to_be_visible()
        await confirm.click()
        await expect(status).to_contain_text("Removed Dumbbell curl from this workout only")
        final = await read()
        assert final[0]["exercises"] == [initial[0]["exercises"][0],initial[0]["exercises"][2]]
        await page.reload()
        await page.wait_for_function("()=>window.__rw?.state.ACTIVE?.id==='guided-removal'")
        assert await read() == final
        assert (await page.evaluate("()=>window.__rw.nextOpen()"))["exId"] == "dumbbell-row"
        assert final[0]["workoutNote"] == "A newer write" and final[1:] == initial[1:]
        assert not unexpected and not errors, (unexpected, errors)
        await browser.close()
    print("PASS mock native Guided removal: visible review, stale refusal, durable exact removal, no AI")

if __name__ == "__main__":
    asyncio.run(main())
