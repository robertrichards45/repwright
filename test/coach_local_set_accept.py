"""Typed strength logging saves only a reviewed current set without AI."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        paid=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if any(r.request.url.endswith("/api/"+p) for p in ("ai","live-coach","voice","guided-voice")):
                paid.append(r.request.url)
                return await r.abort()
            await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.goto(BASE+"/#coach")
        original=await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")
        assert len(original[0]["exercises"][0]["sets"])>1
        async def send(text,seen):
            await page.locator("#coachIn").fill(text)
            await page.get_by_role("button",name="Send",exact=True).click()
            await expect(page.get_by_text(seen,exact=False)).to_be_visible()
        await ctx.set_offline(True)
        await send("Log 8 reps", "Include reps, weight and units")
        await send("Log 201 reps at 135 lb", "Use 1 to 200 reps")
        await send("Log 8 reps at 60 kg", "This workout uses lb")
        await send("Log set: 8 reps at 135 lb", "Review set to log")
        await expect(page.get_by_text("Barbell bench press, set 1",exact=True)).to_be_visible()
        await expect(page.get_by_text("8 reps at 135 lb",exact=True)).to_be_visible()
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==original
        await page.get_by_role("button",name="Cancel",exact=True).click()
        await expect(page.get_by_role("button",name="Confirm set")).not_to_be_visible()
        assert await page.evaluate("async()=>RWDB.get('kv','active')")==original[0]
        await send("Log 8 reps at 135 lb", "Review set to log")
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
          await RWDB.put('kv','active',{...w,workoutNote:'Edited from a different view'});}""")
        await page.get_by_role("button",name="Confirm set").click()
        await expect(page.get_by_text("No set was logged.",exact=False)).to_be_visible()
        stale=await page.evaluate("async()=>RWDB.get('kv','active')")
        assert not stale["exercises"][0]["sets"][0]["done"] and stale["workoutNote"]=="Edited from a different view"
        await ctx.set_offline(False)
        await page.reload()
        await expect(page.locator("#coachIn")).to_be_visible()
        await ctx.set_offline(True)
        await send("Log 8 reps at 135 lb and it felt fine but change my program", "Use one short effort rating")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==stale
        compound="Log 8 reps at 135 lb and it felt too light"
        await send(compound, "Review set to log")
        await expect(page.get_by_role("dialog")).to_contain_text("Feedback for this set: it felt too light")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==stale
        await page.evaluate("()=>{window.realSetWrite=RWDB.compareAndPutActive;RWDB.compareAndPutActive=async()=>{throw new Error('fixture storage error');}}")
        await page.get_by_role("button",name="Confirm set").click()
        await expect(page.locator(".toast")).to_contain_text("The set couldn’t be saved")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==stale
        await page.evaluate("()=>RWDB.compareAndPutActive=window.realSetWrite")
        await send(compound, "Review set to log")
        await page.get_by_role("button",name="Confirm set").click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Logged Barbell bench press, set 1: 8 reps at 135 lb. Saved how it felt too.")
        valid=await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")
        sets=valid[0]["exercises"][0]["sets"]
        assert sets[0]["done"] and (sets[0]["r"],sets[0]["w"],sets[0]["u"])==("8","135","lb")
        assert sets[0]["feedback"]=={"note":"it felt too light","effort":"easy","stoppedEarly":False}
        assert not any(z["done"] or z.get("feedback") for z in sets[1:])
        assert valid[0]["workoutNote"]=="Edited from a different view"
        assert valid[1]==original[1]
        await page.goto(BASE+"/#train")
        origin=page.get_by_role("button",name="Barbell bench press",exact=True)
        await origin.click()
        guide=page.get_by_role("dialog",name="Barbell bench press")
        await expect(guide).to_contain_text("doesn’t change your workout or timer")
        await expect(guide.get_by_role("button",name="Add to workout")).to_have_count(0)
        await guide.get_by_role("button",name="☆ Favorite",exact=True).click()
        await expect(guide.get_by_role("button",name="★ Favorited",exact=True)).to_be_visible()
        await expect(guide.get_by_role("button",name="Add to workout")).to_have_count(0)
        alternate=guide.locator('[data-act="exDetail"]').first
        if await alternate.count():
            await alternate.click()
        await page.get_by_role("button",name="Back to workout").click()
        await expect(origin).to_be_focused()
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==valid
        assert paid==[] and errors==[]
        await browser.close()
    print("PASS Chromium: typed local strength entry requires a review, ignores stale edits, writes one set offline, and restores workout focus after written guides without AI.")

if __name__=="__main__":
    asyncio.run(main())
