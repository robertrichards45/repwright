"""The current public release notes are always accessible; only the banner is dismissed."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await ctx.new_page()
        errors, writes=[], []
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.on("request",lambda r:writes.append(r.url) if r.method not in ("GET","HEAD") else None)
        await page.goto(BASE+"/#today")
        notice=page.get_by_role("region",name="What's new in BeyondRep")
        await expect(notice).to_be_visible()
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.evaluate("()=>RWDB.put('kv','whatsNewSeen:older-edition',true)")
        await page.reload()
        await expect(notice).to_be_visible()
        await notice.get_by_role("link",name="Read release notes").click()
        notes=page.get_by_role("region",name="Latest release notes")
        await expect(notes).to_contain_text("No background or lock-screen alerts.")
        await notes.get_by_role("link",name="Device audio check").click()
        await expect(page.get_by_role("region",name="Device voice check")).to_be_visible()
        await page.goto(BASE+"/#today")
        await page.set_viewport_size({"width":320,"height":700})
        await ctx.set_offline(True)
        await page.reload()
        await expect(notice).to_be_visible()
        box=await notice.bounding_box()
        assert box and box["x"]>=0 and box["x"]+box["width"]<=320, box
        await notice.get_by_role("button",name="Dismiss update").click()
        await expect(notice).to_have_count(0)
        await page.reload()
        await expect(notice).to_have_count(0)
        await page.goto(BASE+"/#more")
        await page.get_by_role("link",name="What's in this release").click()
        await expect(notes).to_be_visible()
        assert not errors, errors
        assert not writes, writes
        await b.close()
    print("PASS Chromium: version-specific local dismissal, replay, truthful limitations, and working deep links")

if __name__=="__main__":
    asyncio.run(main())
