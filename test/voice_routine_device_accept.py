"""Opting into the phone voice skips paid synthesis for a local command only."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
NATIVE="""window.RW_NATIVE={guidedCoach:true}; window.fixtureMic=[]; window.fixtureWords=[];
window.ReactNativeWebView={postMessage(msg){const a=JSON.parse(msg);if(a.type==='guidedListen')window.fixtureMic.push(a.id);}};
window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[
  {name:'Installed test phone voice',lang:'en-US',localService:true},
  {name:'Network test browser voice',lang:'en-US',localService:false}
];},cancel(){},speak(u){
  window.fixtureWords.push({text:u.text,voice:u.voice?.name}); setTimeout(()=>u.onend?.(),0);
}}});"""

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        await ctx.add_init_script(NATIVE)
        speech=[]
        text=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if r.request.url.endswith("/api/guided-voice"):
                speech.append(r.request.post_data_json.get("text"))
                return await r.fulfill(status=502,json={"error":"Synthetic playback unavailable"})
            if r.request.url.endswith("/api/ai"):
                text.append(r.request.post_data_json)
                return await r.fulfill(json={"text":"Fixture general advice."})
            if r.request.url.endswith("/api/live-coach"):
                raise AssertionError("A local check-in must not open a live voice call.")
            return await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        page.set_default_timeout(8000)
        errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        await page.goto(BASE+"/#settings/all")
        option=page.get_by_label("Use my phone’s voice for routine commands",exact=True)
        await expect(option).not_to_be_checked()
        await page.get_by_label("Allow AI features to send the needed data to OpenAI").check()
        await page.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings?.aiConsent===true")
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        spoken=page.locator("#guideSpoken")
        if await spoken.is_checked():
            await spoken.uncheck()
        await page.locator("#guideStart").click()
        await expect(page.locator("#guidedStatus")).to_be_visible()
        async def open_panel():
            await page.evaluate("location.hash='coach'")
            await page.locator('[data-act="liveCoach"]').first.click()
            await expect(page.locator("#liveCoachTurn")).to_be_visible()
        async def say(words,want):
            count=await page.evaluate("fixtureMic.length")
            await page.locator("#liveCoachTurn").click()
            await page.wait_for_function("n=>fixtureMic.length>n",arg=count)
            await page.evaluate("""text=>dispatchEvent(new CustomEvent('rw-guided-result',
                {detail:{id:fixtureMic.at(-1),text}}))""",words)
            await expect(page.locator("#liveCoachStatus")).to_contain_text(want)
        await open_panel()
        await say("Where am I in my workout?", "You’re doing")
        # A failed cloud request must stay silent until fallback is explicitly enabled.
        await expect(page.locator("#liveCoachTurn")).to_be_enabled()
        assert len(speech)==1 and not text and not await page.evaluate("fixtureWords")
        await page.locator("#liveCoachClose").click()
        await page.goto(BASE+"/#settings/all")
        fallback=page.locator("#deviceVoiceFallback")
        await expect(fallback).not_to_be_checked()
        await fallback.check()
        await page.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings?.deviceVoiceFallback===true")
        await open_panel()
        await say("Where am I in my workout?", "You’re doing")
        await page.wait_for_function("()=>fixtureWords.length===1")
        assert len(speech)==2 and len(text)==0
        await page.locator("#liveCoachClose").click()
        await page.goto(BASE+"/#settings/all")
        await option.check()
        await page.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings?.deviceRoutineReadback===true")
        await open_panel()
        await say("Where am I in my workout?", "You’re doing")
        await page.wait_for_function("()=>fixtureWords.length===2")
        assert len(speech)==2 and len(text)==0
        await say("Can you explain bench setup?", "Fixture general advice.")
        await page.wait_for_function("()=>fixtureWords.length===3")
        assert len(speech)==3 and speech[-1]=="Fixture general advice."
        rendered=await page.evaluate("()=>fixtureWords")
        assert [entry["voice"] for entry in rendered]==["Installed test phone voice"]*3,rendered
        assert rendered[-1]["text"]=="Fixture general advice."
        assert len(text)==1 and errors==[]
        await browser.close()
    print("PASS Chromium: routine spoken readbacks use cloud by default, phone voice when opted in, and general speech routing is unchanged.")

if __name__=="__main__":
    asyncio.run(main())
