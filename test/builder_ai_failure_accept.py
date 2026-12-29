"""Builder with a slow failing AI service (issue #834): a stubbed provider answers HTTP 502 after a delay. The build
says it is working while it waits, ends loading, keeps every choice and the saved plan, saves nothing partial, offers
a retry and an on-device build, and records only a redacted diagnostic. No real AI requests."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
        calls = []
        async def route(h):
            url = h.request.url
            if not url.startswith(BASE+"/"): return await h.abort()
            if url == BASE+"/api/health": return await h.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if url == BASE+"/api/ai":
                calls.append(h.request.post_data_json); await asyncio.sleep(2.5)
                return await h.fulfill(status=502, json={"error":"bad gateway"})
            if "/api/" in url: return await h.abort()
            await h.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#build"); await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate("""async()=>{const s=window.__rw.state.S;
          await RWDB.put('programs','keep',{id:'keep',name:'Saved plan',weeksTotal:4,blocks:[{name:'Base',weeks:[1,2,3,4],days:[{dow:1,name:'Day A',items:[{exId:'back-squat',ex:'Back squat',kind:'main',sets:3,reps:'5',load:'',rest:150}]}]}]});
          await RWDB.put('kv','state',{...s,activeProgramId:'keep',startDate:'2026-12-14',settings:{...s.settings,aiConsent:true,aiConsentProvider:'openai'},
            profile:{...s.profile,age:35,goals:['strength'],experience:'intermediate',equipment:['bb','bn','rk','db'],limits:[],avoid:'',daysPerWeek:2,sessionMin:45}});}""")
        await page.reload(); await page.wait_for_selector("#rwBuildCustomize")
        await page.evaluate("()=>{const d=document.querySelector('#rwBuildCustomize');if(!d.open)d.querySelector('summary').click()}")
        await page.locator("#rwBuildHistory").fill("Squatting twice a week for a year.")
        before_plans = await page.evaluate("async()=>JSON.stringify(await RWDB.all('programs'))")
        await page.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await page.locator(".builder-build [data-premium=buildAI]").first.click()
        await expect(page.locator("[data-build-status]")).to_contain_text("can take up to a minute")
        assert await page.locator("[data-premium=buildRules]").first.is_disabled(), "other build buttons wait"
        await page.locator("[data-premium=buildAI]").first.dispatch_event("click")  # a second press during the wait is ignored
        failure = page.locator("[data-build-failure]")
        await expect(failure).to_contain_text("Coach couldn’t design this plan", timeout=15000)
        await expect(failure).to_contain_text("current plan is unchanged")
        await expect(page.locator("[data-build-status]")).to_have_count(0)
        assert len(calls) == 1, f"one request only, got {len(calls)}"
        assert await page.locator("#rwBuildHistory").input_value() == "Squatting twice a week for a year.", "choices kept"
        assert await page.evaluate("async()=>JSON.stringify(await RWDB.all('programs'))") == before_plans, "nothing saved"
        await expect(page.get_by_role("heading", name="Review your plan", exact=True)).to_have_count(0)
        await expect(failure.get_by_role("button", name="Try again with Coach")).to_be_visible()
        diag = await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','diagnostics')||null)")
        assert "Squatting" not in diag, "diagnostic carries no entered text"
        await failure.get_by_role("button", name="Build on this device instead").click()
        await expect(page.locator(".builder-preview")).to_be_visible(timeout=15000)
        await expect(page.locator("[data-build-failure]")).to_have_count(0)
        assert len(calls) == 1 and not errors, errors
        await browser.close()
    print("PASS Builder AI failure: loading ends, choices and saved plan kept, retry and on-device build offered")

asyncio.run(main())
