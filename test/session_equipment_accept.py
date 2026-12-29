"""Confirmed equipment is scoped to one workout and safe to undo before any new edits."""
import asyncio
import os

from playwright.async_api import async_playwright, expect
from unfold import UNFOLD

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.add_init_script(UNFOLD)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        await page.goto(BASE)
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.reload()
        await ctx.set_offline(True)
        await page.reload()
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.locator('input[data-ei="0"][data-si="0"][data-in="w"]').fill("185")
        state = lambda: page.evaluate("()=>RWDB.get('kv','active')")
        prefs = await page.evaluate("()=>JSON.stringify(window.__rw.state.S.profile.equipment)")
        dialog = page.locator("#sheet")
        await page.get_by_role("button", name="Adjust today").click()
        await dialog.get_by_role("button", name="Choose today's equipment").click()
        await dialog.get_by_role("button", name="Start from travel equipment").click()
        await expect(dialog.locator("#gymPresetStatus")).to_contain_text("Nothing has been applied.")
        assert await dialog.locator("[data-confirmed-equip]:checked").count()>0
        assert not (await state()).get("equipmentToday")
        await dialog.get_by_role("button", name="Clear selection").click()
        await expect(dialog.locator("[data-confirmed-equip]:checked")).to_have_count(0)
        await dialog.get_by_role("button", name="Cancel",exact=True).click()

        async def proposal():
            await page.get_by_role("button", name="Adjust today").click()
            await dialog.get_by_role("button", name="Choose today's equipment").click()
            await expect(dialog.locator("[data-confirmed-equip]:checked")).to_have_count(0)
            await dialog.locator('[data-confirmed-equip="db"]').check()
            await dialog.locator('[data-confirmed-equip="bn"]').check()
            await dialog.get_by_role("button", name="Preview for this workout").click()
            await expect(dialog).to_contain_text("Equipment for this workout")
            await expect(dialog).to_contain_text("Barbell bench press →")

        await proposal()
        assert (await state())["exercises"][0]["exId"] == "barbell-bench-press"
        await dialog.get_by_role("button", name="Decline").click()
        assert not (await state()).get("equipmentToday")

        await proposal()
        await page.evaluate("()=>{window.originalEquipWrite=RWDB.compareAndPutActive;RWDB.compareAndPutActive=async()=>false}")
        await dialog.get_by_role("button", name="Accept", exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("changed in another tab")
        assert not (await state()).get("equipmentToday")
        await page.evaluate("()=>RWDB.compareAndPutActive=window.originalEquipWrite")

        await proposal()
        await dialog.get_by_role("button", name="Accept", exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Equipment applied to this workout only")
        applied = await state()
        assert applied["equipmentToday"]["available"] == ["bn", "db"] and applied["exercises"][0]["exId"] != "barbell-bench-press"
        assert applied["exercises"][0]["sets"][0]["w"] == ""
        assert await page.evaluate("()=>workoutEquipment()") == ["bn", "db"]
        assert await page.evaluate("()=>JSON.stringify(window.__rw.state.S.profile.equipment)") == prefs
        await page.locator(".toast").get_by_role("button", name="Undo").click()
        await expect(page.locator(".toast")).to_contain_text("Equipment adjustment undone")
        previous = await state()
        assert previous["exercises"][0]["exId"] == "barbell-bench-press" and not previous.get("equipmentToday")
        assert previous["exercises"][0]["sets"][0]["w"] == "185"

        await proposal()
        await dialog.get_by_role("button", name="Accept", exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Equipment applied to this workout only")
        await page.reload()
        await expect(page.get_by_role("button", name="Adjust today")).to_be_visible()
        assert await page.evaluate("()=>workoutEquipment()") == ["bn", "db"]
        await page.get_by_role("button", name="Discard", exact=True).click()
        await dialog.get_by_role("button", name="Discard", exact=True).click()
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await expect(page.get_by_role("button", name="Adjust today")).to_be_visible()
        assert not (await state()).get("equipmentToday")
        assert await page.evaluate("()=>JSON.stringify(window.__rw.state.S.profile.equipment)") == prefs
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideStart").click()
        status = page.locator("#guidedStatus")
        async def coach(words):
            await page.get_by_role("button", name="Type check-in").click()
            await page.locator("#guideInput").fill(words)
            await page.locator("#guideForm").get_by_role("button", name="Send", exact=True).click()
        await coach("What equipment is confirmed for this workout?")
        await expect(status).to_contain_text("No equipment has been confirmed for this workout.")
        assert not (await state()).get("equipmentToday")
        await coach("I'm at a hotel gym today")
        await expect(status).to_contain_text("won’t assume")
        assert not (await state()).get("equipmentToday")
        await coach("Today I have dumbbells and an unknown machine")
        await expect(status).to_contain_text("didn’t recognize")
        await coach("Today I have dumbbells and a bench")
        await expect(status).to_contain_text("Confirm or cancel")
        assert not (await state()).get("equipmentToday")
        await page.get_by_role("button",name="Confirm",exact=True).click()
        await expect(status).to_contain_text("Equipment applied to this workout only")
        assert (await state())["equipmentToday"]["available"] == ["bn","db"]
        assert await page.evaluate("()=>JSON.stringify(window.__rw.state.S.profile.equipment)") == prefs
        await expect(page.locator("main")).to_contain_text("Equipment confirmed for this workout")
        applied_before_read=await state()
        await coach("What equipment is confirmed for this workout?")
        await expect(status).to_contain_text("Equipment confirmed for this workout only")
        for equipment in ("bench","dumbbell"):
            assert equipment in (await status.inner_text()).lower()
        assert await state()==applied_before_read
        await page.goto(BASE+"/#coach")
        shortcuts=page.get_by_label("On-device Coach shortcuts",exact=True)
        await shortcuts.get_by_text("Coach shortcuts that work offline",exact=True).click()
        await shortcuts.get_by_role("button",name="Confirmed workout equipment").click()
        reply=page.locator("#chat .msg.a").last
        await expect(reply).to_contain_text("Equipment confirmed for this workout only")
        await expect(reply).to_contain_text("On-device answer")
        assert await state()==applied_before_read
        await page.goto(BASE+"/#train")
        await page.get_by_role("button",name="Adjust today").click()
        await dialog.get_by_role("button",name="Choose today's equipment").click()
        await dialog.get_by_role("button",name="Return to usual equipment").click()
        await expect(dialog).to_contain_text("Current exercises and logged sets stay unchanged.")
        assert (await state())["equipmentToday"]["available"] == ["bn","db"]
        before=(await state())["exercises"]
        await dialog.get_by_role("button",name="Accept",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Usual equipment restored")
        assert not (await state()).get("equipmentToday") and (await state())["exercises"]==before
        assert await page.evaluate("()=>JSON.stringify(window.__rw.state.S.profile.equipment)") == prefs
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: confirmed session-only equipment, preview, stale write protection, undo and reload")


asyncio.run(main())
