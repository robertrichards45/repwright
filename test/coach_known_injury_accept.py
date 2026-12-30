"""Coach knows about an injury the athlete already told it about (automatic report #1347, 2026-12-30: "Assistant asks user
to repeat injury details every session"). Captures what the app really sends: a saved injury reaches Coach whatever the
question is, in typed chat and in the facts for a voice call, and an injury mentioned in one chat reaches the next. The
AI is a fake; synthetic data only."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
READY = "()=>window.__brLaunch?.isReady?.()!==false && !!window.__rw?.state.S"
SEED = """async()=>{const s=(await RWDB.get('kv','state'))||JSON.parse(JSON.stringify(window.__rw.state.S));
  Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai'});
  s.coachMemory=[{id:'k',text:'Right knee aches on downhill runs',kind:'note',source:'coach',created:1e12,updated:1e12},
    ...['Works nights at the hospital','Parks near the north entrance','Drinks coffee before noon','Reads in the sauna','Brings a towel and a lock','Trains with a friend named Sam'].map((text,i)=>({id:'f'+i,text,kind:'note',source:'you',created:1.1e12+i,updated:1.1e12+i}))];
  await RWDB.put('kv','state',s);
  await RWMemoryClient.addMemory({text:'Shin splints since spring',kind:'note',category:'restriction',source:'coach',channel:'text'});}"""
QUESTIONS = ("build me a 12 week half marathon plan", "I already told you about my injury", "what should I do today")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        sent = []
        async def handle(route):
            url = route.request.url
            if not url.startswith(BASE + "/"): return await route.abort()
            if url.endswith("/api/health"): return await route.fulfill(json={"ok": True, "ai": True, "provider": "openai"})
            if url.endswith("/api/ai"):
                sent.append(json.loads(route.request.post_data or "{}")); return await route.fulfill(json={"text": "Noted."})
            return await route.continue_()
        await ctx.route("**/*", handle)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        async def open_coach():
            await page.goto("about:blank"); await page.goto(BASE + "/#coach"); await page.wait_for_function(READY); await page.locator("#coachIn").wait_for()
        async def ask(q):
            sent.clear(); n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(q); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=20000)
            systems = [b["system"] for b in sent if b.get("task") == "coach"]; assert systems, sent
            return systems[0]

        await page.goto(BASE + "/#today"); await page.wait_for_function(READY); await page.evaluate(SEED); await open_coach()
        for q in QUESTIONS:
            typed = await ask(q)
            voice = await page.evaluate("q=>coachSystem(q,{voice:true})", q)
            for injury in ("Right knee aches on downhill runs", "Shin splints since spring"):
                assert injury in typed, (q, injury)
                assert injury in voice, ("voice", q, injury)
            assert "never ask the athlete to repeat them" in typed
            # Notes that aren't about the question stay on the phone, unless they say they already told Coach.
            # (A question with no topic of its own, like the last one, has always brought the recent notes.)
            assert ("Parks near the north entrance" in typed) == (q != QUESTIONS[0]), q
        print("  ok a saved injury reaches Coach whatever is asked, typed and by voice")

        await ask("my left hip hurts when I squat deep")
        await page.locator('[data-act="clearChat"]').first.evaluate("b=>b.click()")
        await expect(page.locator("#chat .msg.u")).to_have_count(0)
        assert "left hip hurts" in await ask("how should I warm up for legs?")
        await open_coach()
        assert "left hip hurts" in await ask("what should I focus on this month?")
        print("  ok an injury mentioned in one chat reaches the next, also after the app closes")
        assert not errors, errors
        await browser.close()
    print("PASS Coach knows the injuries it was told about")


if __name__ == "__main__":
    asyncio.run(main())
