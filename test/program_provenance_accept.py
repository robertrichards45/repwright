"""A model supplies the prescription. The actual builder supplies sources and saves only verified fields."""
import asyncio
import json
import os
import re

from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
UNAPPROVED="Synthetic fake institute PMID 999999999"

async def main():
    async with async_playwright() as playwright:
        browser=await playwright.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        context=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
        calls=[]
        async def route(handler):
            url=handler.request.url
            if not url.startswith(BASE+"/"):
                return await handler.abort()
            if url==BASE+"/api/health":
                return await handler.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if url==BASE+"/api/ai":
                calls.append(handler.request.post_data_json)
                day={"name":UNAPPROVED,"items":[{"id":"barbell-bench-press","sets":2,"repsMin":6,"repsMax":8,"restSeconds":120,"rir":3}]}
                return await handler.fulfill(json={"json":{
                    "blocks":[{"name":UNAPPROVED,"note":UNAPPROVED,"days":[day]}],
                    "rationale":UNAPPROVED,"benchmark":UNAPPROVED,"research":{"sources":[{"id":"999999999","title":UNAPPROVED}]},
                },"research":{"status":"baseline","sources":[{"id":"41843416","title":"ACSM position stand"}]}})
            if "/api/" in url:
                return await handler.abort()
            await handler.continue_()
        await context.route("**/*",route)
        page=await context.new_page()
        await page.goto(BASE+"/#build")
        await page.wait_for_selector("#rwBuildCustomize"); await page.evaluate("()=>{const d=document.querySelector(\'#rwBuildCustomize\');if(!d.open)d.querySelector(\'summary\').click()}")  # Quick Build folds the full form
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate("""async()=>{
          const state=window.__rw.state.S;
          await RWDB.put('kv','state',{...state,
            settings:{...state.settings,aiConsent:true,aiConsentProvider:'openai'},
            profile:{...state.profile,age:35,goals:['strength'],experience:'intermediate',
              equipment:['bb','bn','rk','db'],limits:[],avoid:'',daysPerWeek:1,sessionMin:45}});
        }""")
        await page.reload()
        await page.wait_for_selector("#rwBuildCustomize"); await page.evaluate("()=>{const d=document.querySelector(\'#rwBuildCustomize\');if(!d.open)d.querySelector(\'summary\').click()}")
        await page.locator("#rwBuildWeeks").select_option("4")
        await page.locator("#rwBuildSexNotes").fill("I’m currently pregnant and want help working out.")
        await page.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await page.locator(".builder-build [data-premium=buildAI]").first.click()
        await expect(page.locator(".toast")).to_contain_text("pregnancy or postpartum training")
        assert calls==[]
        await page.locator("#rwBuildSexNotes").fill("")
        await page.locator("#rwBuildHistory").fill("I recently had surgery and want to start training again.")
        await page.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await page.locator(".builder-build [data-premium=buildRules]").first.click()
        await expect(page.locator(".toast")).to_contain_text("injury rehabilitation")
        await expect(page.get_by_role("heading",name="Review your plan",exact=True)).to_have_count(0)
        await page.locator("#rwBuildHistory").fill("")
        await page.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await page.locator(".builder-build [data-premium=buildAI]").first.click()
        preview=page.locator(".builder-preview")
        await expect(preview).to_contain_text("2 × 6–8")
        assert UNAPPROVED not in await preview.inner_text()
        await preview.get_by_text("Scientific foundation",exact=True).click()
        source=preview.get_by_role("link",name="ACSM resistance training position stand").first
        await expect(source).to_have_attribute("href","https://pmc.ncbi.nlm.nih.gov/articles/PMC12965823/")
        await expect(preview.get_by_text(re.compile(r"999999999"))).to_have_count(0)
        await preview.get_by_role("button",name="Save for later",exact=True).click()
        await expect(page.get_by_text("Plan saved for later.",exact=True)).to_be_visible()
        [[_,plan]]=await page.evaluate("()=>RWDB.all('programs')")
        assert UNAPPROVED not in json.dumps(plan) and "999999999" not in json.dumps(plan)
        item=plan["blocks"][0]["days"][0]["items"][0]
        assert (item["exId"],item["sets"],item["reps"],item["rest"])==("barbell-bench-press",2,"6–8",120)
        assert plan["referenceVersion"]=="2026-12-13.1"
        assert len(calls)==1 and calls[0]["task"]=="trainingPlan"
        await browser.close()
    print("PASS AI builder provenance: verified prescription and references, persisted without unapproved model claims")

asyncio.run(main())
