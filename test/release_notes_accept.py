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
        # A brand-new install sees the welcome, not historical release notes (owner decision 2026-12-18).
        await expect(page.get_by_role("region",name="Get started")).to_be_visible()
        await expect(notice).to_have_count(0)
        await page.reload()
        await expect(notice).to_have_count(0)
        # An existing install (saved state) that hasn't seen this release still gets the announcement.
        # Let the first-visit service worker take control (it reloads the page once) before simulating it,
        # or that reload re-runs the fresh-install path after the simulated state is written.
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.wait_for_function("()=>!!navigator.serviceWorker.controller")
        await page.wait_for_function("()=>window.__brLaunch?.isReady?.()!==false&&!!window.__rw?.state.S")
        await page.wait_for_timeout(300)
        await page.evaluate("""async()=>{await RWDB.put('kv','state',JSON.parse(JSON.stringify(window.__rw.state.S)));
          for(const [k] of await RWDB.all('kv')) if(String(k).startsWith('whatsNewSeen:')) await RWDB.del('kv',k);}""")
        await page.reload()
        await expect(notice).to_be_visible()
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.evaluate("()=>RWDB.put('kv','whatsNewSeen:workout-tools-2026-12-07',true)")
        await page.reload()
        await expect(notice).to_be_visible()
        await notice.get_by_role("link",name="Read release notes").click()
        notes=page.get_by_role("region",name="Latest release notes")
        await expect(notes).to_contain_text("Files stay on this device")
        await expect(notes).to_contain_text("A target isn’t time performed.")
        await notes.get_by_role("link",name="Import your training plan").click()
        await expect(page.get_by_role("heading",name="Import a training plan")).to_be_visible()
        await page.goto(BASE+"/#about")
        await page.get_by_text("Earlier updates",exact=True).click()
        earlier=page.locator("details").filter(has_text="Earlier updates")
        await expect(earlier).to_contain_text("No background or lock-screen alerts.")
        await earlier.get_by_role("link",name="Device audio check").click()
        await expect(page.get_by_role("region",name="Device voice check")).to_be_visible()
        await page.goto(BASE+"/#today")
        await page.set_viewport_size({"width":320,"height":700})
        await ctx.set_offline(True)
        await page.reload()
        await expect(notice).to_be_visible()
        await page.evaluate("""()=>RWDB.put('kv','active',{id:'busy',name:'Active fixture',start:Date.now(),exercises:[],swaps:[]})""")
        await page.reload()
        await expect(notice).to_have_count(0)
        await page.evaluate("()=>RWDB.del('kv','active')")
        await page.reload()
        await expect(notice).to_be_visible()
        # Offline startup can rerender between two Playwright calls. Read
        # the current banner and its layout together, and retry only while
        # the same user-visible requirement isn't met yet.
        await page.wait_for_function("""() => {
            const banner=document.querySelector(`[aria-label="What's new in BeyondRep"]`);
            const box=banner?.getBoundingClientRect();
            return box && box.width > 0 && box.height > 0 && box.x >= 0 && box.right <= 320;
        }""")
        await notice.get_by_role("button",name="Dismiss update").click()
        await expect(notice).to_have_count(0)
        await page.reload()
        await expect(notice).to_have_count(0)
        await page.goto(BASE+"/#more")
        await page.locator("[data-more-group] summary",has_text="Help").click()
        await page.get_by_role("link",name="What's in this release").click()
        await expect(notes).to_be_visible()
        assert not errors, errors
        assert not writes, writes
        await b.close()
    print("PASS Chromium: version-specific local dismissal, replay, truthful limitations, and working deep links")

if __name__=="__main__":
    asyncio.run(main())
