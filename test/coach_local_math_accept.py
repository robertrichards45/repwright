"""Coach's explicit weight conversions and current strength volume use no provider."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,locale="en-US")
        sent=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if any(r.request.url.endswith("/api/"+part) for part in ("ai","voice","guided-voice","live-coach")):
                sent.append(r.request.post_data_json)
                return await r.fulfill(json={"text":"Fixture general advice."})
            await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        await page.goto(BASE+"/#coach")
        async def ask(text,expected,local=True,rerender=False):
            field=page.locator("#coachIn")
            await field.fill(text)
            if rerender:
                # Connectivity can redraw the Coach view after typing but before tapping Send.
                await page.evaluate("()=>window.dispatchEvent(new Event('offline'))")
                await expect(field).to_have_value(text)
                await expect(field).to_be_focused()
            await page.get_by_role("button",name="Send",exact=True).click()
            reply=page.locator("#chat .msg.a").last
            await expect(reply).to_contain_text(expected)
            if local:
                await expect(reply).to_contain_text("On-device answer")
            else:
                await expect(reply).not_to_contain_text("On-device answer")
        await ctx.set_offline(True)
        await ask("Convert 225 lb to kg", "225 lb is about 102.0583 kg.", rerender=True)
        await expect(page.locator("#coachIn")).to_have_value("")
        await ask("How many pounds are in 60 kg?", "60 kg is about 132.2774 lb.")
        await ask("How much volume have I logged so far?", "There isn’t an active workout.")
        assert sent==[]
        await ctx.set_offline(False)
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active'); const e=w.exercises[0];
          Object.assign(e.sets[0],{done:true,t:'n',w:'125',r:'4',u:'lb'});
          Object.assign(e.sets[1],{done:true,t:'w',w:'45',r:'8',u:'lb'});
          Object.assign(e.sets[2],{done:false,t:'n',w:'225',r:'3',u:'lb'});
          w.exercises.push({...e,uid:'assisted',assisted:true,sets:e.sets.map(z=>({...z}))});
          await RWDB.put('kv','active',w);}""")
        await page.reload()
        await page.goto(BASE+"/#coach")
        before=await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")
        await ctx.set_offline(True)
        await ask("What’s my current workout volume?", "about 500 lb of weighted strength volume")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Warm-up, timed and assisted sets aren’t included.")
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==before
        assert sent==[]
        await ctx.set_offline(False)
        await page.goto(BASE+"/#settings/all")
        await page.get_by_label("Allow AI features to send the needed data to OpenAI").check()
        await page.goto(BASE+"/#coach")
        # "What weight should I use (for my next lift)?" now answers on-device from the logs; an open training
        # question still goes to Coach with AI.
        await ask("Is 225 a good bench for my age?", "Fixture general advice.",local=False)
        assert len(sent)==1 and sent[0]["task"]=="coach"
        assert errors==[]
        await b.close()
    print("PASS Chromium: exact conversions and completed strength volume work offline; unclear lifting queries keep normal Coach routing.")

if __name__=="__main__":
    asyncio.run(main())
