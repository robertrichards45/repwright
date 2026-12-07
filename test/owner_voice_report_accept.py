"""Private staged voice report exercised against the actual server, provider disabled."""
import asyncio
from datetime import datetime, timezone
import os
import socket
import subprocess
import tempfile
from urllib.request import urlopen
from playwright.async_api import async_playwright, expect

TOKEN="staged_"+"a"*40

async def main():
    with tempfile.TemporaryDirectory(prefix="br-voice-dashboard-") as private:
        with socket.socket() as bound:
            bound.bind(("127.0.0.1",0))
            port=bound.getsockname()[1]
        base=f"http://127.0.0.1:{port}"
        env={"PATH":os.environ["PATH"],"PORT":str(port),"RW_REALTIME_OBSERVATION":"staging",
            "RW_REALTIME_METER_DIRECTORY":private,"OPENAI_API_KEY":"test-not-a-real-key",
            "APP_PASSCODE":"test-app","RW_REALTIME_OWNER_REPORT_TOKEN":TOKEN,
            "RW_GOVERNED_VOICE_STAGING":"on","RW_GOVERNED_VOICE_TEST_TOKEN":"b"*40,
            "RW_GOVERNED_VOICE_TEST_CAP_MICROS":"1150000","RW_GOVERNED_VOICE_TEST_RATE_DATE":"2026-12-07"}
        # Same production server code, no external fetch can succeed.
        server=subprocess.Popen(["node","-e","Date.now=()=>Date.parse('2026-12-07T12:00:00Z');global.fetch=async()=>{throw Error('fixture blocks outbound requests')};require('./server')"],
                                env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            for _ in range(60):
                try:
                    with urlopen(base+"/api/health",timeout=.25) as health:
                        if health.status==200:
                            break
                except OSError:
                    await asyncio.sleep(.1)
            else:
                raise RuntimeError("Voice report fixture server did not start")
            async with async_playwright() as playwright:
                browser=await playwright.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
                context=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
                async def route(request):
                    if request.request.url.startswith(base+"/"):
                        await request.continue_()
                    else:
                        await request.abort()
                await context.route("**/*",route)
                page=await context.new_page()
                errors=[]
                page.on("pageerror",lambda error: errors.append(str(error)))
                response=await page.goto(base+"/api/owner/voice-cost/dashboard")
                assert response.status==200 and response.headers["cache-control"]=="no-store"
                await expect(page.get_by_role("heading",name="BeyondRep private voice cost")).to_be_visible()
                assert TOKEN not in await page.content()
                await page.get_by_label("From UTC").fill("2026-12-07")
                await page.get_by_label("Through UTC").fill("2026-12-07")
                await page.get_by_label("Owner report credential").fill("test-app")
                await page.get_by_role("button",name="Load report").click()
                await expect(page.get_by_role("status")).to_have_text("Owner credential rejected.")
                await expect(page.get_by_label("Owner report credential")).to_have_value("")
                await page.get_by_label("Owner report credential").fill(TOKEN)
                await page.get_by_role("button",name="Load report").click()
                await expect(page.get_by_role("heading",name="Observed voice usage")).to_be_visible()
                await expect(page.get_by_text("Not invoice-verified.",exact=False)).to_be_visible()
                await expect(page.get_by_role("heading",name="By customer")).to_be_visible()
                await expect(page.get_by_text("$1.15 remains for a new test",exact=False)).to_be_visible()
                await expect(page.get_by_text("reference (gpt-realtime-1.5): room at last check",exact=False)).to_be_visible()
                await expect(page.get_by_text("candidate (gpt-realtime-2.1-mini): not enough room for a new hold",exact=False)).to_be_visible()
                await expect(page.get_by_label("Owner report credential")).to_have_value("")
                assert TOKEN not in page.url
                assert await page.evaluate("() => localStorage.length === 0 && sessionStorage.length === 0")
                assert errors==[],errors
                await browser.close()
        finally:
            server.terminate()
            server.wait(timeout=6)
    print("PASS Chromium: owner report isolates shared passcode, keeps bearer out of browser storage, renders missing-cost caveats.")

asyncio.run(main())
