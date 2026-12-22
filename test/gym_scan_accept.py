"""Scan your gym (#scan): reachable from Today and More, photos (picker and live camera) are sent only on Scan with
consent, the reply is reviewed before anything is saved, saving writes the usual equipment and/or a saved gym with
its heaviest weights (verified in storage), errors keep the photos, and gym maximums cap that gym's workouts."""
import asyncio
import base64
import json
import os

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ENGINE = os.environ.get("REPWRIGHT_BROWSER", "chromium")   # chromium | webkit (iOS engine, run in CI)
PIXEL = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kA4kAAAAASUVORK5CYII=")


def photo(name):
    return {"name": name, "mimeType": "image/png", "buffer": PIXEL}


async def main():
    async with async_playwright() as p:
        if ENGINE == "webkit":
            browser = await p.webkit.launch()
            ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
        else:
            browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"),
                                              args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"])
            ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
                                            service_workers="block", permissions=["camera"])
        health = {"ok": True, "ai": True, "provider": "openai"}
        replies = []
        requests = []

        async def handle(route):
            request = route.request
            if request.url == BASE + "/api/health":
                await route.fulfill(json=health)
            elif request.url == BASE + "/api/ai":
                requests.append(json.loads(request.post_data))
                status, body = replies.pop(0) if replies else (500, {"error": "unexpected"})
                await route.fulfill(status=status, json=body)
            elif request.url.startswith(BASE + "/"):
                await route.continue_()
            else:
                await route.abort()
        await ctx.route("**/*", handle)
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        await page.goto(BASE)
        await expect(page.get_by_role("button", name="Start blank workout", exact=True)).to_be_visible()
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state')||{};
            s.profile={...(s.profile||{}),equipment:['db','bn']};
            s.settings={...(s.settings||{}),units:'lb'};
            await RWDB.put('kv','state',s);}""")
        await page.reload()
        await expect(page.get_by_role("button", name="Start blank workout", exact=True)).to_be_visible()

        # 1. #scan (the Today "Equipment scanner" card's link, checked in journey_accept) is a real screen, not Today.
        await page.goto(BASE + "/#scan")
        await expect(page.get_by_role("heading", name="Scan your gym", exact=True)).to_be_visible()
        assert page.url.endswith("#scan")
        scan = page.locator("#scanGym")
        send = scan.locator('[data-scan="send"]')
        await expect(send).to_be_disabled()
        await expect(scan.locator("#scanPhotoCount")).to_have_text("No photos yet.")

        # 2. Picking photos: bounded, removable, nothing sent.
        await scan.locator("#gymScanPick").set_input_files([photo(f"private-{i}.png") for i in range(8)])
        try:
            await expect(scan.locator(".scan-thumbs img")).to_have_count(6)
        except AssertionError:
            print("DIAG error:", await scan.locator("#scanError").text_content(), "count:", await scan.locator("#scanPhotoCount").text_content())
            print("DIAG steps:", await page.evaluate("""async()=>{const out=[];
                const c=document.createElement('canvas');c.width=8;c.height=8;c.getContext('2d').fillRect(0,0,8,8);
                const png=await new Promise(r=>c.toBlob(r,'image/png'));out.push('png '+(png&&png.size));
                const jpg=await new Promise(r=>c.toBlob(r,'image/jpeg',.8));out.push('jpg '+(jpg&&jpg.size));
                const bin=atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kA4kAAAAASUVORK5CYII=');
                const gray=new Blob([Uint8Array.from(bin,ch=>ch.charCodeAt(0))],{type:'image/png'});
                for(const [name,b] of [['canvas-png',png],['gray-pixel',gray]]){
                  const url=URL.createObjectURL(b);
                  out.push(name+' img '+await new Promise(r=>{const i=new Image();i.onload=()=>r('ok '+i.width);i.onerror=e=>r('error');i.src=url;}));
                  try{const r=await shrink(b,1280);out.push(name+' shrink '+(r&&r.size));}catch(e){out.push(name+' shrink fail '+e);}
                }
                return out.join(' | ');}"""))
            raise
        await expect(scan.locator("#scanError")).to_contain_text("Only 6 photos fit")
        await scan.get_by_role("button", name="Remove photo 6").click()
        await scan.get_by_role("button", name="Remove photo 5").click()
        await scan.get_by_role("button", name="Remove photo 4").click()
        await scan.get_by_role("button", name="Remove photo 3").click()
        await expect(scan.locator(".scan-thumbs img")).to_have_count(2)
        await expect(scan.locator("#scanPhotoCount")).to_contain_text("2 of 6 photos ready. Nothing has been sent.")
        await scan.locator("#gymScanPick").set_input_files({"name": "notes.txt", "mimeType": "text/plain", "buffer": b"hello"})
        await expect(scan.locator("#scanError")).to_contain_text("couldn’t be opened")
        await expect(scan.locator(".scan-thumbs img")).to_have_count(2)
        assert not requests

        # 3. Consent is asked first; declining sends nothing.
        await send.click()
        await page.locator("#cNo").click()
        await expect(scan.locator("#scanError")).to_contain_text("needs your OK")
        assert not requests

        # 4. A provider failure keeps the photos and explains.
        replies.append((503, {"error": "The AI service is having trouble right now."}))
        await expect(send).to_have_text("Scan 2 photos")
        await send.click()
        await page.locator("#cYes").click()
        await expect(scan.locator("#scanError")).to_contain_text("having trouble")
        await expect(scan.locator(".scan-thumbs img")).to_have_count(2)
        assert len(requests) == 1

        # 5. An unreadable reply is reported, not silently treated as an empty gym.
        replies.append((200, {"json": {"items": ["db"]}}))
        await send.click()
        await expect(scan.locator("#scanError")).to_contain_text("Couldn’t read a list of equipment")
        assert len(requests) == 2

        # 6. A good scan: every photo sent once as its own JPEG, no file names, then review.
        replies.append((200, {"json": {"visible": ["db", "bn", "rk", "bb", "bogus", "bw"], "environment": "garage",
                                       "capacities": {"dbMax": 50, "unit": "lb"}}}))
        await send.click()
        await expect(scan.get_by_role("heading", name="Check your equipment")).to_be_visible()
        body = requests[-1]
        assert len(requests) == 3
        assert set(body) == {"task", "images", "maxTokens", "system", "prompt"}, body.keys()
        assert len(body["images"]) == 2 and all(base64.b64decode(i).startswith(b"\xff\xd8") for i in body["images"])
        assert "private-" not in json.dumps(body)
        assert '"capacities"' in body["prompt"] and '"environment"' in body["prompt"]
        await expect(scan).to_contain_text("Looks like a garage gym.")
        await expect(scan.locator("#scanNote")).to_contain_text("Found 4 kinds of equipment")
        seen = scan.locator("label.scan-item", has=page.locator(".scan-seen"))
        await expect(seen).to_have_count(4)
        await expect(scan.locator("[data-scan-equip]:checked")).to_have_count(4)
        await expect(scan.locator('[data-scan-max="db"]')).to_have_value("50")
        await expect(scan.locator('[data-scan-max-row="bb"]')).to_be_visible()
        await expect(scan.locator('[data-scan-max-row="kb"]')).to_be_hidden()
        await expect(scan.locator("[data-scan-name]")).to_have_value("Garage gym")
        # Nothing saved yet.
        assert (await page.evaluate("()=>RWDB.get('kv','gymProfiles')")) in (None, [])
        assert (await page.evaluate("async()=>(await RWDB.get('kv','state')).profile.equipment")) == ["db", "bn"]

        # 7. A connection-status redraw keeps the review and typed values.
        await scan.locator('[data-scan-equip="rk"]').uncheck()
        await scan.locator("summary", has_text="Anything else here?").click()
        await scan.locator('[data-scan-equip="pb"]').check()
        await scan.locator('[data-scan-max="bb"]').fill("315")
        await scan.locator("[data-scan-name]").fill("  My   garage ")
        await page.evaluate("()=>redrawAfterConnectionChange()")
        await page.evaluate("()=>render()")
        await expect(scan.locator('[data-scan-max="bb"]')).to_have_value("315")
        await expect(scan.locator('[data-scan-equip="rk"]')).not_to_be_checked()
        await expect(scan.locator('[data-scan-equip="pb"]')).to_be_checked()
        await expect(scan.locator("#scanCheckedCount")).to_have_text("4 items checked.")

        # 8. Validation before saving.
        await scan.locator('[data-scan-max="db"]').fill("900")
        await scan.locator('[data-scan="save"]').click()
        await expect(scan.locator("#scanError")).to_contain_text("between 1 and 300")
        await scan.locator('[data-scan-max="db"]').fill("52.5")

        # 9. Save both: verified in storage.
        await scan.locator('[data-scan="save"]').click()
        await expect(scan.get_by_role("heading", name="Saved", exact=True)).to_be_visible()
        await expect(scan).to_contain_text("Your usual equipment is now 4 items.")
        await expect(scan).to_contain_text("Saved the gym “My garage” (dumbbells up to 52.5 lb, barbell up to 315 lb).")
        await expect(scan.locator(".scan-thumbs img")).to_have_count(0)
        gyms = await page.evaluate("()=>RWDB.get('kv','gymProfiles')")
        assert len(gyms) == 1 and gyms[0]["label"] == "My garage", gyms
        assert gyms[0]["equipment"] == ["bb", "bn", "db", "pb"], gyms
        assert gyms[0]["maxLoads"] == {"db": 52.5, "bb": 315, "unit": "lb"}, gyms
        assert (await page.evaluate("async()=>(await RWDB.get('kv','state')).profile.equipment")) == ["bb", "bn", "db", "pb"]

        # 10. Building a workout here preselects the saved gym.
        await scan.get_by_role("button", name="Build a workout for this gym").click()
        sheet = page.locator("#sheet")
        await expect(sheet.get_by_role("heading", name="Workout for today")).to_be_visible()
        await expect(sheet.locator('button[data-key="where"][aria-pressed="true"]')).to_have_text("My garage")
        await page.evaluate("()=>closeSheet()")

        # 11. The gym maximums cap matching exercises when that gym is used (stricter limits kept).
        capped = await page.evaluate("""async()=>{
            const gym=RWNamedGyms.normalize(await RWDB.get('kv','gymProfiles'),Object.keys(RW.EQUIP))[0];
            const w={exercises:[makeExercise({exId:'Dumbbell bench press',sets:2}),makeExercise({exId:'Back squat',sets:2}),makeExercise({exId:'Leg press — feet high and wide',sets:1})]};
            w.exercises[0].loadBasis='each';w.exercises[0].sets.forEach(z=>{z.w=60;z.u='lb';});
            w.exercises[1].workoutLoadLimit={weight:200,unit:'lb'};
            const held=applyGymMaxLoads(w,gym);
            return {held,limits:w.exercises.map(e=>e.workoutLoadLimit||null),weights:w.exercises[0].sets.map(z=>z.w)};
        }""")
        assert capped["held"] == 2, capped
        assert capped["limits"][0] == {"weight": 52.5, "unit": "lb", "fromGym": "My garage"}, capped
        assert capped["limits"][1] == {"weight": 200, "unit": "lb"}, capped
        assert capped["limits"][2] is None, capped
        assert capped["weights"] == ["", ""], capped

        # 12. Scanning again with the same name updates that gym instead of failing.
        await scan.get_by_role("button", name="Scan another gym").click()
        await expect(scan.locator("#scanPhotoCount")).to_have_text("No photos yet.")
        await scan.get_by_role("button", name="Skip photos and pick equipment myself").click()
        await expect(scan.locator("[data-scan-equip]:checked")).to_have_count(4)   # starts from the usual equipment
        await scan.locator('[data-scan-to="profile"]').uncheck()
        await scan.locator("[data-scan-name]").fill("my garage")
        await expect(scan.locator("#scanGymMatch")).to_contain_text("Updates your saved gym")
        await scan.locator('[data-scan-equip="pb"]').uncheck()
        await scan.locator('[data-scan-max="bb"]').fill("")
        await scan.locator('[data-scan-max="db"]').fill("")
        await scan.locator('[data-scan="save"]').click()
        await expect(scan).to_contain_text("Updated the gym “my garage”.")
        gyms = await page.evaluate("()=>RWDB.get('kv','gymProfiles')")
        assert len(gyms) == 1 and gyms[0]["equipment"] == ["bb", "bn", "db"] and "maxLoads" not in gyms[0], gyms
        assert (await page.evaluate("async()=>(await RWDB.get('kv','state')).profile.equipment")) == ["bb", "bn", "db", "pb"]

        # 13. Nothing to save / nowhere to save are refused.
        await scan.get_by_role("button", name="Scan another gym").click()
        await scan.get_by_role("button", name="Skip photos and pick equipment myself").click()
        await scan.locator('[data-scan-to="profile"]').uncheck()
        await scan.locator('[data-scan-to="gym"]').uncheck()
        await scan.locator('[data-scan="save"]').click()
        await expect(scan.locator("#scanError")).to_contain_text("Choose where to save")
        for key in await scan.locator("[data-scan-equip]:checked").evaluate_all("els=>els.map(e=>e.dataset.scanEquip)"):
            await scan.locator(f'[data-scan-equip="{key}"]').uncheck()
        await scan.locator('[data-scan-to="gym"]').check()
        await scan.locator('[data-scan="save"]').click()
        await expect(scan.locator("#scanError")).to_contain_text("Check at least one")

        # 14. Live camera (Chromium's fake camera): several captures in one session, then a scan with them.
        #     WebKit has no fake camera here, so it scans picked photos instead.
        await scan.get_by_role("button", name="Scan photos instead").click()
        if ENGINE == "webkit":
            await scan.locator("#gymScanPick").set_input_files([photo("a.png"), photo("b.png")])
            await expect(scan.locator(".scan-thumbs img")).to_have_count(2)
        else:
            await scan.get_by_role("button", name="Take photos").click()
            shutter = page.locator("#gymCamCapture")
            await expect(shutter).to_be_enabled(timeout=10000)
            await shutter.click()
            await expect(page.locator("#gymCamCount")).to_have_text("1 of 6 photos")
            await expect(shutter).to_be_enabled()
            await shutter.click()
            await expect(page.locator("#gymCamCount")).to_have_text("2 of 6 photos")
            await page.locator("#gymCamDone").click()
            await expect(page.locator("#gymCamCapture")).to_have_count(0)
            await expect(scan.locator(".scan-thumbs img")).to_have_count(2)
            assert await page.evaluate("()=>!document.querySelector('video')||!document.querySelector('video').srcObject")
        replies.append((200, {"json": {"visible": []}}))
        await send.click()
        await expect(scan.locator("#scanNote")).to_contain_text("Nothing was clear enough")
        assert len(requests) == 4 and len(requests[-1]["images"]) == 2

        # 15. Offline and AI-unavailable states say so and keep manual entry.
        await scan.get_by_role("button", name="Add photos and scan again").click()
        await ctx.set_offline(True)
        await page.evaluate("()=>window.dispatchEvent(new Event('offline'))")
        await expect(scan.locator("#scanAiStatus")).to_contain_text("You’re offline")
        await expect(send).to_be_disabled()
        health["ai"] = False
        await ctx.set_offline(False)
        await page.evaluate("()=>window.dispatchEvent(new Event('online'))")
        await expect(scan.locator("#scanAiStatus")).to_contain_text("isn’t available on this server")
        await expect(scan.get_by_role("button", name="Back to my results")).to_be_enabled()
        assert len(requests) == 4

        # 16. More and the fitness profile link here too.
        await page.goto(BASE + "/#more")
        await expect(page.locator('.more-categories a[href="#scan"]')).to_have_count(1)
        await page.goto(BASE + "/#profile")
        await expect(page.get_by_role("link", name="Scan your gym with photos")).to_be_visible()

        assert not errors, errors
        await browser.close()
    print(f"PASS {ENGINE}: Scan your gym — reachable, explicit consented send, reviewed suggestions, verified saves, gym maximums, camera, errors")


asyncio.run(main())
