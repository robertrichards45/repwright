"""Meal reminders (owner, 2026-12-29: "being able to set reminders to tell them it is time to eat could be useful if they
wanted"). Off until turned on; times can be added, removed or copied from the meal plan; Save stores them, reads them
back and sends daily notifications to the iPhone app (here a stand-in bridge); turning them off clears them; a denied
notification permission is explained; Coach can set them through a review card. Synthetic data; mocked AI; external
hosts blocked."""
import asyncio, json, os, re
from playwright.async_api import async_playwright, expect
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
TOOLS = lambda calls: "```beyondrep-tools\n" + json.dumps({"calls": calls}) + "\n```"
# A stand-in iPhone app: records what it's asked to schedule and answers that request (or says notifications are off).
BRIDGE = """window.__sent=[];window.__deny=false;window.RW_NATIVE={platform:'ios',mealReminders:true};
window.ReactNativeWebView={postMessage:m=>{let x;try{x=JSON.parse(m);}catch{return;}window.__sent.push(x);
  if(x.type==='mealReminders')setTimeout(()=>window.dispatchEvent(new CustomEvent('rw-native-result',{detail:window.__deny&&x.items.length
    ?{op:'mealReminders.schedule',ok:false,count:0,cause:'notifications-denied',requestId:x.requestId}
    :{op:'mealReminders.schedule',ok:true,count:x.items.length,requestId:x.requestId}})),50);}};"""


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        await ctx.add_init_script(BRIDGE)
        reply = {"text": ""}

        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE + "/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": True, "provider": "openai", "passcode": False})
            if "/api/ai" in u: return await r.fulfill(json={"text": reply["text"]})
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_function(READY)
        await page.evaluate(SEED, True)
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');Object.assign(s.settings,{nutritionOn:true,aiConsent:true,aiConsentProvider:'openai'});
          s.mealOutlineTimes={slots:['07:00','10:30','13:30','16:30','19:30']};await RWDB.put('kv','state',s);}""")
        await page.reload(); await page.wait_for_function(READY)
        sent = lambda: page.evaluate("()=>window.__sent.filter(m=>m.type==='mealReminders')")
        stored = lambda: page.evaluate("async()=>(await RWDB.get('kv','state')).mealReminders||null")

        await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(500)
        await page.get_by_role("button", name="Meal planning", exact=True).click()
        card = page.locator(".meal-reminders")
        await expect(card).to_contain_text("Off. Nothing is scheduled.")
        await expect(card.locator(".meal-rem-times")).to_be_hidden()
        assert all(m["items"] == [] for m in await sent()), await sent()
        # First load already tells the phone (here: nothing scheduled), so a wiped or restored state resets it (P2).
        assert len(await sent()) >= 1, "meal reminders weren't synced on first load"

        # 1. Turn on, copy the meal plan's times, drop one, add one, save.
        await card.get_by_label("Remind me to eat").check()
        await expect(card.locator(".meal-rem-times")).to_be_visible()
        await card.get_by_role("button", name="Use my meal plan times").click()
        await expect(card.locator("[data-meal-rem]")).to_have_count(5)
        await card.get_by_role("button", name="Remove meal 2 reminder").click()
        await card.get_by_role("button", name="Add a time").click()
        await expect(card.locator("[data-meal-rem]")).to_have_count(5)
        await card.locator("[data-meal-rem]").nth(4).fill("21:45")
        await card.get_by_role("button", name="Save reminders").click()
        await expect(page.locator(".toast")).to_contain_text("Meal reminders on")
        assert await stored() == {"on": True, "times": ["07:00", "13:30", "16:30", "19:30", "21:45"]}, await stored()
        await expect(page.locator(".toast")).to_contain_text("Meal reminders on")
        last = (await sent())[-1]["items"]
        assert [(i["hour"], i["minute"]) for i in last] == [(7, 0), (13, 30), (16, 30), (19, 30), (21, 45)], last
        assert last[0]["id"] == "meal-reminder-0" and last[0]["title"] == "Time to eat", last[0]
        print("  ok turned on with the meal plan's times, edited, saved, read back and sent to the phone as 5 daily reminders")

        await expect(page.locator(".meal-reminders")).to_contain_text("On: 5 a day")
        # 2. The phone says notifications are off: Save doesn't claim they're on, and the card says how to fix it
        #    (Codex P1 on #1329).
        await page.evaluate("()=>{window.__deny=true;}")
        await page.locator(".meal-reminders [data-meal-rem]").nth(0).fill("07:15")
        await page.locator(".meal-reminders").get_by_role("button", name="Save reminders").click()
        await expect(page.locator(".toast")).to_contain_text("notifications are off for BeyondRep")
        assert "Meal reminders on" not in await page.locator(".toast").inner_text()
        await expect(page.locator(".meal-reminders")).to_contain_text("Turn them on in iPhone Settings")
        # A refusal isn't retried by itself: no stream of requests and redraws while Nutrition is open, and what's being
        # typed stays (Codex P1 on #1329). Coming back to the app tries again.
        count = len(await sent())
        await page.locator(".meal-reminders [data-meal-rem]").nth(1).fill("14:05")
        await page.evaluate("()=>window.dispatchEvent(new CustomEvent('rw-native-result',{detail:{op:'mealReminders.schedule',ok:false,cause:'notifications-denied'}}))")
        await page.wait_for_timeout(1200)
        assert len(await sent()) == count, (count, len(await sent()))
        assert await page.locator(".meal-reminders [data-meal-rem]").nth(1).input_value() == "14:05"
        await page.locator(".meal-reminders [data-meal-rem]").nth(1).fill("13:30")
        await page.evaluate("()=>{window.__deny=false;}")
        print("  ok with notifications off Save says no reminders will arrive and how to fix it; a confirmed schedule shows how many a day")

        # 3. Turning the switch off clears them on the phone.
        await page.locator(".meal-reminders").get_by_label("Remind me to eat").uncheck()
        await expect(page.locator(".toast")).to_contain_text("Meal reminders are off")
        assert (await stored())["on"] is False
        assert (await sent())[-1]["items"] == []
        print("  ok turning them off saves it and clears the phone's reminders")

        # 4. Coach sets them through a review card.
        await page.goto(BASE + "/#coach"); await page.locator("#coachIn").wait_for()
        reply["text"] = TOOLS([{"tool": "nutrition", "action": "eat_reminders", "remindersOn": True, "reminderTimes": ["07:30", "12:30", "18:00"]}])
        n = await page.locator("#chat .msg.a").count()
        await page.locator("#coachIn").fill("remind me to eat at 7:30, 12:30 and 6"); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=15000)
        await page.wait_for_timeout(500)
        cc = page.locator("#chat .cc-card").last
        await expect(cc).to_contain_text("7:30 AM, 12:30 PM, 6:00 PM")
        if await cc.locator("[data-act=coachChangeConfirm]").count():
            await cc.locator("[data-act=coachChangeConfirm]").click()
        await page.wait_for_function("async()=>((await RWDB.get('kv','state')).mealReminders||{}).on===true", timeout=8000)
        assert await stored() == {"on": True, "times": ["07:30", "12:30", "18:00"]}, await stored()
        assert len((await sent())[-1]["items"]) == 3
        # A bad time is turned away by the tool's checks.
        before = await stored()
        reply["text"] = TOOLS([{"tool": "nutrition", "action": "eat_reminders", "reminderTimes": ["25:00"]}])
        n = await page.locator("#chat .msg.a").count()
        await page.locator("#coachIn").fill("remind me at 25:00"); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=15000)
        assert await stored() == before
        print("  ok Coach sets meal reminders through a review card; a bad time is refused")
        assert not errors, errors
        await b.close()
        print("PASS meal_reminders_accept")

asyncio.run(main())
