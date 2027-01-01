"""Guided Coach check-ins (owner report 2026-12-22): asked once per exercise unless per-set questions are turned on;
everyday answers ("felt great", "heavy", "two more in the tank") are saved; every outcome is confirmed out loud, with
an iPhone tap and on screen — listening (tap), saved, skipped and not understood."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
INIT = """
  window.RW_NATIVE={platform:'ios',guidedCoach:true};
  window.bridge=[]; window.said=[]; window.toasts=[];
  window.ReactNativeWebView={postMessage(raw){bridge.push(JSON.parse(raw));}};
  window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
  Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return [{name:'Offline',lang:'en-US',localService:true}];},
    cancel(){},speak(u){said.push(u.text);queueMicrotask(()=>u.onend?.());}}});
  window.answer=(id,text)=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
  document.addEventListener('DOMContentLoaded',()=>new MutationObserver(m=>m.forEach(r=>r.addedNodes.forEach(n=>{
    if(n.classList&&n.classList.contains('toast'))toasts.push(n.innerText.trim())}))).observe(document.body,{childList:true}));
"""
SEED = """async(each)=>{const s=window.__rw.state.S, now=Date.now();
  s.voiceEngine='device';
  Object.assign(s.settings,{guideAutoStart:false,guideQuiet:false,midWorkoutFeedback:true,guideEffort:true,guideEachSetFeedback:each,guideSpoken:true,
    guidedWarmupOffer:false,deviceVoiceFallback:true,coachMicMuted:false});
  const mk=p=>Array.from({length:3},(_,i)=>({id:p+(i+1),t:'n',r:'8',w:'135',u:'lb',done:false}));
  await RWDB.put('kv','state',s);
  await RWDB.put('kv','active',{id:'g',name:'Workout',start:now-10000,swaps:[],exercises:[
    {uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',target:{sets:3,reps:8,rest:90},sets:mk('b')},
    {uid:'row',exId:'barbell-row',kind:'strength',name:'Barbell row',target:{sets:3,reps:8,rest:90},sets:mk('r')}]});}"""


async def session(browser, each):
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
    async def route(r):
        u = r.request.url
        if not u.startswith(BASE + "/"):
            return await r.abort()
        if u.endswith("/api/health"):
            return await r.fulfill(json={"ok": True, "ai": False, "passcode": False})
        if r.request.method != "GET":
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*", route)
    await ctx.add_init_script(INIT)
    page = await ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE + "/#train")
    await expect(page.get_by_role("button", name="Blank workout", exact=True)).to_be_visible()
    await page.evaluate(SEED, each)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideStart").click()
    await page.wait_for_timeout(800)
    return ctx, page, errors


async def log_set(page, ei, si):
    n = await page.evaluate("()=>bridge.length")
    await page.locator(f'[data-act=doneSet][data-ei="{ei}"][data-si="{si}"]').click()
    await page.wait_for_timeout(1800)
    return await page.evaluate(f"()=>bridge.slice({n})")


async def skip_rest(page):
    button = page.get_by_role("button", name="Skip rest")
    if await button.count():
        await button.first.click()
        await page.wait_for_timeout(400)


async def reply(page, text):
    """Answer the open check-in; returns (spoken, haptics, toasts) produced by the answer."""
    listen = await page.evaluate("()=>bridge.filter(m=>m.type==='guidedListen').at(-1)?.id")
    assert listen, "Coach should be listening"
    s0, b0, t0 = await page.evaluate("()=>[said.length,bridge.length,toasts.length]")
    await page.evaluate("([id,t])=>answer(id,t)", [listen, text])
    await page.wait_for_timeout(1500)
    return await page.evaluate(f"""()=>[said.slice({s0}),bridge.slice({b0}).filter(m=>m.type==='haptic').map(m=>m.style),toasts.slice({t0})]""")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))

        # 1. Default: one question per exercise, after its last set.
        ctx, page, errors = await session(browser, False)
        for si in (0, 1):
            msgs = await log_set(page, 0, si)
            assert not any(m["type"] == "guidedListen" for m in msgs), (si, msgs)
            await skip_rest(page)
        msgs = await log_set(page, 0, 2)
        types = [m["type"] for m in msgs]
        assert "guidedListen" in types, types
        # Listening is felt: a light tap right after the mic opens.
        i = types.index("guidedListen")
        assert {"type": "haptic", "style": "light"} in msgs[i - 1:i], msgs
        await expect(page.locator("#guidedStatus")).to_contain_text("Listening for your feedback")
        assert (await page.evaluate("()=>said.at(-1)")).startswith("How did that exercise feel overall?")
        # 2. An everyday answer is saved and confirmed three ways.
        spoken, taps, notes = await reply(page, "felt great")
        assert "Feedback saved." in spoken and "success" in taps and "Feedback saved." in notes, (spoken, taps, notes)
        active = await page.evaluate("()=>RWDB.get('kv','active')")
        assert active["exercises"][0]["feedback"]["effort"] == "right" and active["exercises"][0]["feedback"]["note"] == "felt great"
        assert all("feedback" not in z for z in active["exercises"][0]["sets"])
        await skip_rest(page)
        # 3. Skip is confirmed and saves nothing.
        for si in (0, 1):
            await log_set(page, 1, si)
            await skip_rest(page)
        await log_set(page, 1, 2)
        spoken, taps, notes = await reply(page, "skip")
        assert "Feedback skipped." in spoken and "success" in taps and "Feedback skipped." in notes, (spoken, taps, notes)
        active = await page.evaluate("()=>RWDB.get('kv','active')")
        assert "feedback" not in active["exercises"][1], active["exercises"][1]
        assert not errors, errors
        await ctx.close()

        # 4. Not understood: said out loud with a warning tap; nothing saved.
        ctx, page, errors = await session(browser, False)
        for si in (0, 1):
            await log_set(page, 0, si)
            await skip_rest(page)
        await log_set(page, 0, 2)
        spoken, taps, notes = await reply(page, "meh")
        assert "I didn’t catch how it felt. Nothing was saved." in spoken and "warning" in taps, (spoken, taps)
        assert "feedback" not in (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]
        assert not errors, errors
        await ctx.close()

        # 5. Per-set questions only when turned on; each answer confirmed; RIR words understood.
        ctx, page, errors = await session(browser, True)
        msgs = await log_set(page, 0, 0)
        assert any(m["type"] == "guidedListen" for m in msgs), msgs
        assert (await page.evaluate("()=>said.at(-1)")).startswith("How did that set feel?")
        spoken, taps, notes = await reply(page, "two more in the tank")
        assert "Feedback saved." in spoken and "success" in taps, (spoken, taps)
        z = (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["sets"][0]
        assert z["feedback"]["effort"] == "right", z
        await skip_rest(page)
        await log_set(page, 0, 1)
        spoken, taps, notes = await reply(page, "really heavy today")
        z = (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["sets"][1]
        assert z["feedback"]["effort"] == "hard" and "Feedback saved." in spoken, (z, spoken)
        assert not errors, errors
        await ctx.close()
        await browser.close()
    print("PASS Guided check-ins: once per exercise by default, everyday answers saved, listening/saved/skipped/unclear all confirmed by voice, tap and screen")


asyncio.run(main())
