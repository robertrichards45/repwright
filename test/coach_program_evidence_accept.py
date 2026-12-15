"""Ask Coach about saved prescriptions and get reviewed context without a provider."""

import asyncio
import os

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        context = await browser.new_context(service_workers="block", viewport={"width": 390, "height": 844})
        requests = []

        async def route(handler):
            url = handler.request.url
            if url == BASE + "/api/health":
                return await handler.fulfill(json={"ok": True, "ai": True, "provider": "openai", "passcode": False})
            if not url.startswith(BASE + "/") or handler.request.method != "GET" or "/api/" in url:
                requests.append(url)
                return await handler.abort()
            await handler.continue_()

        await context.route("**/*", route)
        page = await context.new_page()
        await page.goto(BASE + "/#coach")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate("""async()=>{
          const state=window.__rw.state.S;
          const bench={exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:3,reps:'6-8',rest:120};
          const days=[
            {name:'Main bench',dow:1,items:[bench]},
            {name:'Bench practice',dow:3,items:[{...bench,reps:'8-10',rest:90}]}
          ];
          const blocks=[{name:'Training',weeks:[1,2,3,4],days}];
          await RWDB.put('programs','reviewed',{id:'reviewed',name:'Saved bench plan',weeksTotal:4,blocks,
            preferences:{goal:'strength',gear:['bb','bn','rk']},research:{sources:[{title:'Unapproved citation',id:'999999999'}]}});
          await RWDB.put('kv','state',{...state,activeProgramId:'reviewed',startDate:'2026-12-07',
            settings:{...state.settings,aiConsent:true,aiConsentProvider:'openai'},profile:{...state.profile,age:35}});
        }""")
        await page.reload()
        async def ask(question, wanted):
            field = page.locator("#coachIn")
            await expect(page.get_by_role("button", name="Send", exact=True)).to_be_enabled()
            await field.fill(question)
            await field.press("Enter")
            reply = page.locator("#chat .msg.a").last
            await expect(reply).to_contain_text(wanted, timeout=5000)
            await expect(reply).to_contain_text("On-device answer")
            return reply

        before = await page.evaluate("()=>Promise.all([RWDB.all('programs'),RWDB.all('sessions')])")
        frequency = await ask("Why does my plan schedule two workouts a week?", "2 workouts, with 2 resistance-training days")
        await expect(frequency.get_by_role("link", name="Scientific program review")).to_be_visible()
        await ask("Why do I rest this long for bench press?", "Which workout do you mean?")
        rest = await ask("Why do I rest 120 seconds for bench press on Monday?", "120 seconds of rest")
        await expect(rest).to_contain_text("ACSM resistance training position stand")
        await expect(rest).to_contain_text("exact rest interval")
        await ask("Explain the reps for bench press on Wednesday", "8–10 repetitions")
        await ask("Why is bench press in my plan on Monday?", "Barbell bench press")
        await page.goto(BASE + "/#today")
        await page.get_by_role("button", name="Talk to Coach", exact=True).first.click()
        panel = page.get_by_role("dialog")
        await panel.get_by_role("textbox", name="Command or question").fill("Explain the sets for bench press on Monday")
        await panel.locator("#liveCoachSend").click()
        await expect(panel.locator("#liveCoachStatus")).to_contain_text("3 planned sets")
        await panel.get_by_role("button", name="Close", exact=True).click()
        await page.goto(BASE + "/#coach")

        await page.evaluate("""async()=>{
          const state=await RWDB.get('kv','state');
          await RWDB.put('kv','state',{...state,profile:{...state.profile,age:16}});
        }""")
        underage = await ask("Why does my program use this training frequency?", "No approved explanation for your profile")
        assert "ACSM resistance training" not in await underage.inner_text()
        assert "Unapproved citation" not in await page.locator("#chat").inner_text()
        assert requests == [], requests
        assert await page.evaluate("()=>Promise.all([RWDB.all('programs'),RWDB.all('sessions')])") == before
        await page.evaluate("""async()=>{
          const state=await RWDB.get('kv','state');
          const program=await RWDB.get('programs','reviewed');
          await RWDB.put('kv','state',{...state,profile:{...state.profile,age:35}});
          await RWDB.put('programs','reviewed',{...program,preferences:{...program.preferences,
            history:'I recently had surgery and want to get back into training.'}});
        }""")
        specialized = await ask("Explain my training frequency", "No approved explanation for your profile")
        assert "ACSM resistance training" not in await specialized.inner_text()
        assert requests == [], requests
        await browser.close()
    print("PASS scientific Coach answers use saved prescriptions and reviewed sources")


asyncio.run(main())
