"""Nutrition carb and fat targets (owner, 2026-12-21: "do everything that's still open"). The fitness profile
takes carb and fat targets; Nutrition shows each against its goal; targets agreed with Coach before this move
onto the screen when the screen has none of its own. (Coach reading them is in coach_feature_matrix_ai_accept.py.)"""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async()=>{const s=await RWDB.get('kv','state')||window.__rw.state.S;
 Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.nutritionOn=true;
 s.profile={...(s.profile||{}),foodPreferences:{calories:2300}};
 // Targets saved by Coach before the screen showed carbs and fat (its own copy, never on the screen).
 s.nutritionTargets={cal:2600,protein:170,carbs:280,fat:75};
 await RWDB.put('kv','state',s);
 const d=new Date(),day=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
 await RWDB.put('meals',day,[{id:'m1',name:'Rice bowl',cal:600,protein:30,carbs:90,fat:12,at:Date.now()}]);}"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(700)
        await page.evaluate(SEED); await page.reload(); await page.wait_for_timeout(1000)
        prefs = lambda: page.evaluate("()=>window.__rw.state.S.profile.foodPreferences")
        # Migration: the screen's own calorie target stays; Coach's protein, carbs and fat fill the gaps.
        f = await prefs()
        assert f.get("calories") == 2300 and f.get("protein") == 170 and f.get("carbs") == 280 and f.get("fat") == 75, f
        metrics = page.locator(".fuel-metric")
        await expect(metrics.filter(has_text="Carbs")).to_contain_text("Goal 280 g")
        await expect(metrics.filter(has_text="Fat")).to_contain_text("Goal 75 g")
        assert await metrics.filter(has_text="Carbs").locator("progress").count() == 1
        # The profile form edits carbs and fat, and Nutrition follows.
        await page.goto(BASE + "/#profile"); await page.wait_for_timeout(700)
        await page.fill('#fitnessProfile input[name="carbs"]', "240")
        await page.fill('#fitnessProfile input[name="fat"]', "65")
        await page.locator('#fitnessProfile button', has_text='Save fitness profile').click()
        await page.wait_for_function("async()=>{const f=(await RWDB.get('kv','state')).profile.foodPreferences;return f.carbs===240&&f.fat===65;}", timeout=5000)
        await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(700)
        await expect(metrics.filter(has_text="Carbs")).to_contain_text("Goal 240 g")
        await expect(metrics.filter(has_text="Fat")).to_contain_text("Goal 65 g")
        assert not errors, errors
        await ctx.close(); await browser.close()
    print("PASS Chromium: carb and fat targets are set in the profile, shown on Nutrition with progress, Coach-only targets move to the screen")

asyncio.run(main())
