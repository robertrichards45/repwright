"""Coach manages the person's own meals (add, reorder, rename, remove), logs and moves food into them; storage is checked."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block"); page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        ai = []
        async def route(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if "/api/ai" in u:
                import json; return await r.fulfill(json={"text":"OK.\n```beyondrep-tools\n"+json.dumps([ai.pop(0)])+"\n```" if ai else "Done.","nativeTools":True})
            return await (r.continue_() if r.request.method == "GET" else r.abort())
        await ctx.route("**/*", route)
        await page.goto(BASE+"/#coach"); box = page.locator("#coachIn"); await expect(box).to_be_visible()
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state')||window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',nutritionOn:true});await RWDB.put('kv','state',s);}""")
        await page.reload(); await expect(box).to_be_visible()
        meals = lambda: page.evaluate("async()=>RWNutrition.mealSlots(await RWDB.get('kv','foodMeals')).map(x=>x[1])")
        under = lambda name: page.evaluate("""async n=>{const d=new Date(),k=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
          const m=await RWDB.get('kv','foodMeals'),f=(await RWDB.get('meals',k)||[]).find(x=>x.name===n);return f?RWNutrition.slotLabel(m,m?.days?.[k]?.[f.id]):null;}""", name)
        async def do(say, **args):
            ai.append({"tool":"nutrition", **args}); await box.fill(say); await box.press("Enter")
            card = page.locator("[data-act=coachChangeConfirm]"); await expect(card).to_have_count(1, timeout=15000); await card.click(); await expect(card).to_have_count(0); await page.wait_for_timeout(500)
        await do("I want a spot for my shake before dinner", action="meal_add", meal="Pre-workout", place="before", otherMeal="dinner")
        assert await meals() == ["Breakfast","Lunch","Pre-workout","Dinner","Snacks"], await meals()
        await do("put my shake there", action="log_entry", foodName="Shake", meal="pre-workout", calories=200, protein=30)
        assert await under("Shake") == "Pre-workout", await under("Shake")
        await do("actually that was lunch", action="move", foodName="Shake", meal="lunch"); assert await under("Shake") == "Lunch"
        await do("no, back where it was", action="move", foodName="Shake", meal="Pre-workout"); assert await under("Shake") == "Pre-workout"
        await do("call it fuel up", action="meal_rename", meal="Pre-workout", newName="Fuel up"); assert await under("Shake") == "Fuel up"
        await do("make it the first one", action="meal_reorder", meal="Fuel up", place="first"); assert (await meals())[0] == "Fuel up"
        await do("get rid of that meal", action="meal_remove", meal="Fuel up"); assert "Fuel up" not in await meals() and await under("Shake") == ""
        await page.locator("[data-act=coachChangeUndo]").last.click(); await page.wait_for_timeout(700)
        assert (await meals())[0] == "Fuel up" and await under("Shake") == "Fuel up", "undo brings the meal and its food back"
        assert not errors, errors
        await browser.close(); print("PASS Coach manages custom meals")
asyncio.run(main())
