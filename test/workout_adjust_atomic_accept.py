"""AI workout proposals never mutate out-of-scope sessions or overwrite a newer workout."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        sent=[]
        async def mock(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if r.request.url.endswith("/api/ai"):
                sent.append(r.request.method)
                return await r.fulfill(json={"json":{"explain":"Fixture only","changes":[
                    {"op":"sets","exercise":"Barbell bench press","sets":1,"why":"Short practice"}]}})
            return await r.continue_()
        await ctx.route("**/*",mock)
        page=await ctx.new_page(); errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#settings/all")
        consent=page.get_by_label("Allow AI features to send the needed data to OpenAI")
        await consent.check()
        await page.wait_for_function("""async()=> (await RWDB.get('kv','state'))?.settings?.aiConsent===true""")
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        d=page.locator("#sheet")
        state=lambda:page.evaluate("()=>RWDB.get('kv','active')")
        async def preview(q):
            if not await d.locator("#adjAsk").is_visible():
                await page.get_by_role("button",name="Adjust today").click()
            await d.locator("#adjAsk").fill(q)
            await d.get_by_role("button",name="Suggest changes",exact=True).click()
        async def newer(value):
            await page.evaluate("""async value=>{const w=await RWDB.get('kv','active');
              w.workoutNote=value; await RWDB.put('kv','active',w);}""",value)
        assert len((await state())["exercises"][0]["sets"])==3
        await preview("Shorten my workout next week")
        await expect(page.locator(".toast")).to_contain_text("later workout")
        assert not sent
        await preview("Shorten today")
        await expect(d).to_contain_text("1 sets")
        await newer("Another tab wrote this workout note")
        await d.get_by_role("button",name="Accept",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("changed in another tab")
        assert len((await state())["exercises"][0]["sets"])==3
        assert (await state())["workoutNote"]=="Another tab wrote this workout note"
        await page.reload()
        await preview("Shorten today")
        await d.get_by_role("button",name="Accept",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Applied to today only")
        assert len((await state())["exercises"][0]["sets"])==1
        await newer("New note after applying")
        await page.locator(".toast").get_by_role("button",name="Undo").click()
        await expect(page.locator(".toast")).to_contain_text("Adjustment was not undone")
        assert len((await state())["exercises"][0]["sets"])==1
        assert (await state())["workoutNote"]=="New note after applying"
        assert sent==["POST","POST"] and not errors,(sent,errors)
        await browser.close()
    print("PASS Chromium: future scope never sends an AI call, and stale proposals/Undo cannot overwrite a workout")

if __name__=="__main__":
    asyncio.run(main())
