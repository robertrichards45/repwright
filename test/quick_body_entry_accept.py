"""Quick body check-in uses the existing dictation message bridge without defaulting or saving early."""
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
        await ctx.add_init_script("""window.RW_NATIVE = {guidedCoach:true};
            window.bridge = [];
            window.ReactNativeWebView = {postMessage:s=>window.bridge.push(JSON.parse(s))};""")
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        await page.goto(BASE + "/#body")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.reload()
        await ctx.set_offline(True)
        await page.reload()
        g = page.get_by_role("region", name="Quick body measurement entry")
        voice = g.get_by_role("button", name="Dictate one entry")
        confirm = g.get_by_role("button", name="Confirm measurements")
        async def records():
            return (await page.evaluate("async()=>(await RWDB.get('kv','state'))?.body")) or []
        async def dictate(utterance, valid_id=True):
            await page.evaluate("""([text,valid])=>{const id=window.bridge.findLast(o=>o.type==='guidedListen')?.id;
              if(!id)throw Error('Missing dictation request');
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:valid?id:'stale-id',text}}));
            }""", [utterance, valid_id])

        await g.locator("#quickBodyText").fill("weight 210")
        await g.get_by_role("button", name="Review entry").click()
        await expect(page.locator(".toast")).to_contain_text("with its unit")
        assert await records() == []

        await voice.click()
        await dictate("weight 210 pounds", False)
        await expect(confirm).to_have_count(0)
        await dictate("I checked my weight today and it's 210 pounds and body fat 24 percent")
        await expect(g).to_contain_text("Weight: 210 lb")
        await expect(g).to_contain_text("Body fat: 24 %")
        assert await records() == []
        await g.get_by_role("button", name="Cancel entry").click()
        assert await records() == []

        await voice.click()
        await dictate("weight 210 pounds and body fat 24 percent")
        await page.evaluate("()=>{window.originalQuickWrite=RWDB.compareAndPutBody;RWDB.compareAndPutBody=async()=>({saved:false})}")
        await confirm.click()
        await expect(page.locator(".toast")).to_contain_text("changed in another tab")
        await expect(confirm).to_be_visible()
        assert await records() == []
        await page.evaluate("()=>RWDB.compareAndPutBody=window.originalQuickWrite")
        await confirm.click()
        await expect(page.locator(".toast")).to_contain_text("Measurements saved")
        first = (await records())[0]
        assert first["weight"] == 210 and first["bodyFatPct"] == 24 and first["measurementMeta"]["weight"]["method"] == "unspecified"

        await page.reload()
        await g.locator("#quickBodyText").fill("body fat 23.5%")
        await page.evaluate("()=>window.dispatchEvent(new Event('offline'))")
        await expect(g.locator("#quickBodyText")).to_have_value("body fat 23.5%")
        await expect(g.locator("#quickBodyText")).to_be_focused()
        await g.get_by_role("button", name="Review entry").click()
        await confirm.click()
        await expect(page.locator(".toast")).to_contain_text("Measurements saved")
        new = (await records())[0]
        assert new["weight"] == 210 and new["bodyFatPct"] == 23.5
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: offline body dictation bridge, units, preview, cancel, conflict rejection, and partial updates")


asyncio.run(main())
