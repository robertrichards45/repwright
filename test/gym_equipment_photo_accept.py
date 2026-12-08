"""Gym photo ideas require explicit send, use a mocked provider, and do not confirm equipment."""
import asyncio
import base64
import json
import os

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
PIXEL = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kA4kAAAAASUVORK5CYII=")
CLIP = base64.b64decode("GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAQpEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggQT7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNEiYhAj0AAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WImKJxj8BrXY+cgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QCYloA4JCwgSC6gSCagQJVsIRVuYEBElTDZ/tzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYxLjcuMTAzc3PWY8CLY8WImKJxj8BrXY9nyKFFo4dFTkNPREVSRIeUTGF2YzYxLjE5LjEwMSBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAxLjAwMDAwMDAwMAAfQ7Z1QmrngQCjvYEAAIDQAgCdASogACAAAEcIhYWIhYSIAgICdaoD+AIIIQg9AP7/TRL//FhX8WFfxYV/8WFf/PzO7cX85gCjlYEAKACxAQAFEKwAGAAYWC/0AAhwAKOVgQBQALEBAAUQrAAYABhYL/QACHAAo5WBAHgAsQEABRCsABgAGFgv9AAIcACjlYEAoACxAQAFEKwAGAAYWC/0AAhwAKOVgQDIALEBAAUQrAAYABhYL/QACHAAo5WBAPAAsQEABRCsABgAGFgv9AAIcACjlYEBGACxAQAFEBAUYABhYL/QACHAAKOVgQFAALEBAAUQrAAYABhYL/QACHAAo5WBAWgAsQEABRCsABgAGFgv9AAIcACjlYEBkACxAQAFEKwAGAAYWC/0AAhwAKOVgQG4ALEBAAUQrAAYABhYL/QACHAAo5WBAeAAsQEABRCsABgAGFgv9AAIcACjlYECCACxAQAFEKwAGAAYWC/0AAhwAKOVgQIwALEBAAUQrAAYABhYL/QACHAAo5WBAlgAsQEABRCsABgAGFgv9AAIcACjlYECgACxAQAFEKwAGAAYWC/0AAhwAKOVgQKoALEBAAUQrAAYABhYL/QACHAAo5WBAtAAsQEABRAQFGAAYWC/0AAhwACjlYEC+ACxAQAFEKwAGAAYWC/0AAhwAKOVgQMgALEBAAUQrAAYABhYL/QACHAAo5WBA0gAsQEABRCsABgAGFgv9AAIcACjlYEDcACxAQAFEKwAGAAYWC/0AAhwAKOVgQOYALEBAAUQrAAYABhYL/QACHAAo5WBA8AAsQEABRCsABgAGFgv9AAIcAAcU7trkbuPs4EAt4r3gQHxggGj8IED")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
        requests = []
        async def handle(route):
            request = route.request
            if request.url == BASE + "/api/health":
                await route.fulfill(json={"ok":True,"ai":True,"provider":"openai"})
            elif request.url == BASE + "/api/ai":
                requests.append(json.loads(request.post_data))
                await route.fulfill(json={"json":{"visible":["db","bn","db","bogus","bw","__proto__"]}})
            elif request.url.startswith(BASE + "/"):
                await route.continue_()
            else:
                await route.abort()
        await ctx.route("**/*", handle)
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        await page.goto(BASE)
        await expect(page.get_by_role("button",name="Start blank workout",exact=True)).to_be_visible()
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state')||{};
            s.settings={...(s.settings||{}),aiConsent:true,aiConsentProvider:'openai'};
            await RWDB.put('kv','state',s);}""")
        await page.reload()
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Adjust today").click()
        dialog = page.locator("#sheet")
        await dialog.get_by_role("button",name="Choose today's equipment").click()
        await dialog.get_by_text("Suggest equipment from a photo",exact=True).click()
        picker=dialog.locator("#gymEquipPhoto")
        send=dialog.get_by_role("button",name="Send photo for suggestions")
        await picker.set_input_files({"name":"gym.png","mimeType":"image/png","buffer":PIXEL})
        await expect(dialog.locator("#gymEquipResult")).to_contain_text("Nothing has been sent.")
        assert not requests
        await send.click()
        await expect(dialog.locator("#gymEquipResult")).to_contain_text("No equipment has been selected for you.")
        exact=dialog.locator("[data-photo-equip]").filter(has_text="Photo suggestion")
        await expect(exact).to_have_count(2)
        await expect(dialog.locator("[data-confirmed-equip]:checked")).to_have_count(0)
        assert len(requests)==1 and len(requests[0]["images"])==1
        assert set(requests[0])=={"task","images","maxTokens","system","prompt"}
        assert "gym.png" not in json.dumps(requests[0])
        assert not (await page.evaluate("()=>RWDB.get('kv','active')")).get("equipmentToday")

        await dialog.locator("#gymEquipClip").set_input_files({"name":"gym.webm","mimeType":"video/webm","buffer":CLIP})
        frame = dialog.get_by_role("button",name="Use this frame")
        await expect(frame).to_be_enabled()
        assert len(requests)==1
        # Delay canvas completion while the user seeks to a different frame.
        # The old still must never become available to send after the seek.
        await page.evaluate("""()=>{
            const original=HTMLCanvasElement.prototype.toBlob;
            HTMLCanvasElement.prototype.toBlob=function(cb,...args){
                HTMLCanvasElement.prototype.toBlob=original;
                return original.call(this,blob=>{window.deliverOldGymFrame=()=>cb(blob);},...args);
            };
        }""")
        await frame.click()
        await page.wait_for_function("() => typeof window.deliverOldGymFrame === 'function'")
        await page.evaluate("""()=>new Promise(resolve=>{
            const video=document.querySelector('#gymClipVideo');
            video.addEventListener('seeked',resolve,{once:true});
            video.currentTime=.25;
        })""")
        await expect(frame).to_be_enabled()
        await page.evaluate("()=>window.deliverOldGymFrame()")
        await expect(dialog.locator("#gymEquipSend")).to_be_disabled()
        assert len(requests)==1

        await frame.click()
        submit_frame = dialog.get_by_role("button",name="Send selected frame for suggestions")
        await expect(submit_frame).to_be_enabled()
        still = dialog.get_by_role("img",name="Selected video frame to review before sending")
        await expect(still).to_be_visible()
        await expect(dialog.locator("#gymEquipResult")).to_contain_text("Nothing has been sent.")
        await page.evaluate("()=>{document.querySelector('#gymClipVideo').currentTime=.5;}")
        await expect(submit_frame).to_be_disabled()
        await expect(still).to_be_hidden()
        await expect(frame).to_be_enabled()
        assert len(requests)==1
        await page.evaluate("""()=>{
            window.gymFrameObjects=new Map();
            const make=URL.createObjectURL;
            URL.createObjectURL=function(blob){
                const url=make.call(this,blob);
                window.gymFrameObjects.set(url,blob);
                return url;
            };
        }""")
        await frame.click()
        await expect(still).to_be_visible()
        still_bytes = await still.evaluate("""img => new Promise(async(resolve,reject)=>{
            try{
                const blob=window.gymFrameObjects.get(img.src);
                const reader=new FileReader();
                reader.onload=()=>resolve(reader.result.split(",")[1]); reader.onerror=reject; reader.readAsDataURL(blob);
            }catch(e){reject(e);}
        })""")
        await submit_frame.click()
        await expect(dialog.locator("#gymEquipResult")).to_contain_text("No equipment has been selected for you.")
        assert len(requests)==2 and len(requests[1]["images"])==1
        assert base64.b64decode(requests[1]["images"][0]).startswith(b"\xff\xd8")
        assert requests[1]["images"][0].split(",")[-1]==still_bytes
        await expect(still).to_be_hidden()
        assert set(requests[1])=={"task","images","maxTokens","system","prompt"}
        assert "gym.webm" not in json.dumps(requests[1])
        await expect(dialog.locator("[data-confirmed-equip]:checked")).to_have_count(0)

        photos=[{"name":f"private-angle-{i}.png","mimeType":"image/png","buffer":PIXEL} for i in range(4)]
        await picker.set_input_files(photos)
        await expect(dialog.locator("#gymEquipResult")).to_contain_text("Choose up to three")
        await expect(dialog.locator("#gymEquipSend")).to_be_disabled()
        assert len(requests)==2
        await picker.set_input_files(photos[:2])
        combined=dialog.get_by_role("img",name="Combined photo preview to review before sending")
        await expect(combined).to_be_visible()
        await expect(dialog.locator("#gymEquipResult")).to_contain_text("2 photos in one preview")
        assert len(requests)==2
        await dialog.get_by_role("button",name="Send combined preview for suggestions").click()
        await expect(dialog.locator("#gymEquipResult")).to_contain_text("No equipment has been selected for you.")
        assert len(requests)==3 and len(requests[2]["images"])==1
        assert base64.b64decode(requests[2]["images"][0]).startswith(b"\xff\xd8")
        assert "private-angle" not in json.dumps(requests[2])
        await expect(combined).to_have_count(0)
        await expect(dialog.locator("[data-confirmed-equip]:checked")).to_have_count(0)
        await dialog.locator('[data-confirmed-equip="db"]').check()
        await dialog.get_by_role("button",name="Preview for this workout").click()
        await dialog.get_by_role("button",name="Accept",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Equipment applied to this workout only")
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["equipmentToday"]["available"]==["db"]
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: explicit photo or video-frame send, bounded multi-photo preview still shares only one JPEG, no automatic selections")


asyncio.run(main())
