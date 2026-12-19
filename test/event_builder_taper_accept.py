"""Chromium: a program built from an event ends with a lighter Event taper week; without an event it does not."""
import asyncio, datetime, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") and "/api/" not in r.request.url else r.abort())
        pg = await ctx.new_page(); pg.set_default_timeout(15000); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
        await pg.goto(BASE + "/#event"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
        await pg.evaluate("""async()=>{const {S}=window.__rw.state;Object.assign(S.profile,{goals:['conditioning'],experience:'intermediate',daysPerWeek:3,sessionMin:45,
          equipment:['bb','db','bn','rk'],limits:[],avoid:'',activities:[],onlyActivities:false,noWeights:false});await RWDB.put('kv','state',S);}""")
        await pg.reload()
        date = (datetime.date.today() + datetime.timedelta(weeks=8, days=2)).isoformat()
        await pg.select_option("#evType", "10k"); await pg.fill("#evDate", date)
        await pg.locator("#eventForm button.btn.pri").click()
        await pg.locator("#evBuild").click()
        await pg.locator("[aria-label='Event program setup'] [data-premium='applyFitnessSetup']").click()
        assert await pg.input_value("#rwBuildWeeks") == "8"
        await pg.get_by_role("button", name="Build my program", exact=True).click()
        await expect(pg.get_by_role("heading", name="Review your plan")).to_be_visible()
        await expect(pg.locator(".builder-preview")).to_contain_text("Event taper · Weeks 8")
        await pg.get_by_role("button", name="Save for later").click()
        await pg.wait_for_function("async()=>(await RWDB.all('programs')).length===1")
        saved = await pg.evaluate("async()=>{const a=(await RWDB.all('programs'))[0];return Array.isArray(a)?a[1]:a}")
        blocks = saved["blocks"]; taper = blocks[-1]; before = blocks[-2]
        assert taper["name"] == "Event taper" and taper["weeks"] == [8], (taper["name"], taper["weeks"])
        assert sorted(w for blk in blocks for w in blk["weeks"]) == list(range(1, 9))
        lift = lambda blk: [i for d in blk["days"] for i in d["items"] if i["kind"] == "strength"]
        assert lift(taper) and all(t["sets"] <= max(1, -(-f["sets"] // 2)) for t, f in zip(lift(taper), lift(blocks[0]))), "taper halves sets"
        assert "event" in taper["note"].lower()
        cardio = [i.get("ex") or i.get("exId") for d in blocks[0]["days"] for i in d["items"] if i["kind"] == "cardio"]
        assert any("run" in c.lower() for c in cardio), f"a running event gets running cardio: {cardio}"
        # Same setup with no event date: no taper block.
        await pg.goto(BASE + "/#build"); await pg.wait_for_selector("#rwBuildCustomize")
        await pg.evaluate("()=>{const d=document.querySelector('#rwBuildCustomize');if(!d.open)d.querySelector('summary').click()}")
        await pg.fill("#rwBuildEvent", ""); await pg.select_option("#rwBuildWeeks", "8")
        await pg.get_by_role("button", name="Build my program", exact=True).click()
        await expect(pg.get_by_role("heading", name="Review your plan")).to_be_visible()
        await expect(pg.locator(".builder-preview")).not_to_contain_text("Event taper")
        assert not errors, errors
        await b.close()
    print("PASS event-built program: 8-week block ends with an Event taper week at half the sets; running cardio prioritized; none without an event date")
asyncio.run(main())
