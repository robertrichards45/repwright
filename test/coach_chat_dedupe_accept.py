"""Two open Coach tabs cannot send the same stale request or discard newer chat."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
QUESTION="Can you explain how to improve my form?"

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844})
        sent=[]
        first_release=asyncio.Event()
        third_release=asyncio.Event()
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ai":True,"provider":"openai","passcode":False})
            if r.request.url.endswith("/api/ai"):
                sent.append(r.request.post_data_json)
                i=len(sent)
                if i==1:
                    await first_release.wait()
                elif i==3:
                    await third_release.wait()
                return await r.fulfill(json={"text":f"Fixture answer {i}."})
            await r.continue_()
        await ctx.route("**/*",route)
        first=await ctx.new_page()
        await first.goto(BASE+"/#settings/all")
        await first.get_by_label("Allow AI features to send the needed data to OpenAI").check()
        await first.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings?.aiConsent===true")
        await first.goto(BASE+"/#coach")
        second=await ctx.new_page()
        await second.goto(BASE+"/#coach")
        third=await ctx.new_page()
        await third.goto(BASE+"/#coach")
        assert await first.evaluate("typeof navigator.locks?.request==='function'")
        async def ask(page,q=QUESTION):
            await page.locator("#coachIn").fill(q)
            await page.get_by_role("button",name="Send",exact=True).click()
        async def wait_requests(n):
            for _ in range(100):
                if len(sent)==n:
                    return
                await asyncio.sleep(.05)
            raise AssertionError(f"Expected {n} requests, got {len(sent)}")
        await ask(first)
        await wait_requests(1)
        await ask(second)
        await expect(second.get_by_text("Coach is answering in another tab.",exact=False)).to_be_visible()
        await expect(second.locator("#coachIn")).to_have_value(QUESTION)
        assert len(sent)==1
        first_release.set()
        await expect(first.get_by_text("Fixture answer 1.",exact=True)).to_be_visible()
        await ask(second)
        await expect(second.get_by_text("already answered in another tab.",exact=False)).to_be_visible()
        await expect(second.get_by_text("Fixture answer 1.",exact=True)).to_be_visible()
        assert len(sent)==1
        # A deliberate repeat after synchronizing the transcript is allowed.
        await ask(second)
        await expect(second.get_by_text("Fixture answer 2.",exact=True)).to_be_visible()
        assert len(sent)==2
        newer_q="How should I warm up for bench?"
        await ask(third,newer_q)
        await expect(third.get_by_text("chat changed in another tab.",exact=False)).to_be_visible()
        await expect(third.locator("#coachIn")).to_have_value(newer_q)
        assert len(sent)==2
        await ask(third,newer_q)
        await wait_requests(3)
        safer=[{"role":"user","content":"Newer local question"},{"role":"assistant","content":"Newer local answer","local":True}]
        await first.evaluate("async newer => RWDB.put('kv','chat',newer)",safer)
        third_release.set()
        await expect(third.get_by_text("earlier reply wasn’t saved.",exact=False)).to_be_visible()
        await expect(third.get_by_text("Newer local answer",exact=False)).to_be_visible()
        assert await third.evaluate("async()=> RWDB.get('kv','chat')")==safer
        assert len(sent)==3
        await browser.close()
    print("PASS Chromium: duplicate cross-tab requests are stopped before the provider, intentional repeats work, and newer chat wins.")

if __name__=="__main__":
    asyncio.run(main())
