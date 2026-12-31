"""Cancel old Guided answers when the user leaves a workout view."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def scenario(browser, departure):
    ctx = await browser.new_context(service_workers="block", viewport={"width": 390, "height": 844})
    started, release, completed = asyncio.Event(), asyncio.Event(), asyncio.Event()
    calls = []

    async def local(route):
        url = route.request.url
        if url == BASE + "/api/health":
            return await route.fulfill(json={"ok": True, "ai": True, "provider": "openai", "passcode": False})
        if url == BASE + "/api/ai" and route.request.method == "POST":
            calls.append(route.request.post_data_json)
            if len(calls) == 1:
                started.set()
                await release.wait()
                try:
                    return await route.fulfill(json={"text": "Stale answer marker."})
                except Exception:
                    return
                finally:
                    completed.set()
            return await route.fulfill(json={"text": "Fresh answer marker."})
        if not url.startswith(BASE + "/") or route.request.method != "GET":
            return await route.abort()
        return await route.continue_()

    await ctx.route("**/*", local)
    page = await ctx.new_page()
    page.set_default_timeout(8000)
    await page.goto(BASE + "/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S;
      Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:false,
        guideAutoStart:false,guideSpoken:false,guideEffort:false,guidedWarmupOffer:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'guided-question',name:'Training check',start:Date.now()-60000,swaps:[],
        exercises:[{uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',
          target:{sets:1,reps:'8',rest:90},sets:[{id:'set',t:'n',done:false,r:'',w:'',u:'lb'}]}]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues", exact=True).uncheck()
    await page.get_by_role("button", name="Start guided workout", exact=True).click()
    status = page.locator("#guidedStatus")
    await expect(status).to_be_visible()
    await page.evaluate("""()=>{
      window.guideStatusUpdates=[];
      new MutationObserver(()=>{const n=document.querySelector('#guidedStatus');if(n)guideStatusUpdates.push(n.textContent);})
        .observe(document.body,{childList:true,subtree:true,characterData:true});
    }""")
    async def ask(words):
        await page.get_by_role("button", name="Type check-in", exact=True).click()
        await page.locator("#guideInput").fill(words)
        await page.locator("#guideForm button").click()

    before = await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    await ask("What is the difference between aerobic and anaerobic metabolism?")
    await asyncio.wait_for(started.wait(), 5)
    await expect(status).to_contain_text("Thinking")
    if departure == "hidden":
        await page.evaluate("""()=>{let hidden=true;Object.defineProperty(document,'hidden',{get:()=>hidden,configurable:true});
          document.dispatchEvent(new Event('visibilitychange'));hidden=false;document.dispatchEvent(new Event('visibilitychange'));}""")
    elif departure == "pagehide":
        await page.evaluate("()=>window.dispatchEvent(new Event('pagehide'))")
    else:
        await page.evaluate("()=>{location.hash='today'}")
        await expect(status).to_have_count(0)
        await page.evaluate("()=>{location.hash='train'}")
    await expect(status).to_be_visible()
    release.set()
    await asyncio.wait_for(completed.wait(), 5)
    await page.wait_for_timeout(250)
    assert not await page.evaluate("()=>guideStatusUpdates.some(line=>line.includes('Stale answer marker'))")
    await expect(status).not_to_contain_text("Thinking")
    await ask("Why does a longer warmup affect oxygen uptake?")
    await expect(status).to_contain_text("Fresh answer marker")
    assert len(calls) == 2 and all("Stale answer marker" not in str(call) for call in calls)
    assert await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])") == before
    await ctx.close()
    print("PASS Guided question recovery:", departure)


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM") or None, args=["--no-sandbox"])
        for departure in ("hidden", "route", "pagehide"):
            await scenario(browser, departure)
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
