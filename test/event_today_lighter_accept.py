"""Chromium: Today's event card offers the existing reviewed "Make next week lighter" flow before a taper week, only with a program."""
import asyncio, datetime, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") and "/api/" not in r.request.url else r.abort())
        pg = await ctx.new_page(); pg.set_default_timeout(10000); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
        await pg.goto(BASE + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
        date = (datetime.date.today() + datetime.timedelta(days=10)).isoformat()
        await pg.evaluate("""async date=>{const s=window.__rw.state.S;
          await RWDB.put('kv','state',{...s,eventGoal:{event:'5k',date,saved:Date.now()}});}""", date)
        await pg.reload()
        card = pg.locator("[aria-label='Event countdown on Today']")
        await expect(card).to_contain_text("5K run")
        await expect(card.locator("[data-act='lighterWeek']")).to_have_count(0)  # no program, nothing to lighten
        await pg.evaluate("""async()=>{const s=window.__rw.state.S;
          await RWDB.put('programs','keep',{id:'keep',name:'Saved plan',weeksTotal:4,blocks:[{name:'Base',weeks:[1,2,3,4],days:[{dow:1,name:'Day A',items:[{exId:'back-squat',ex:'Back squat',kind:'main',sets:3,reps:'5',load:'',rest:150}]}]}]});
          await RWDB.put('kv','state',{...s,activeProgramId:'keep',startDate:new Date().toISOString().slice(0,10)});}""")
        await pg.reload()
        await expect(card).to_contain_text("taper week")
        await expect(card.locator("[data-act='lighterWeek']")).to_be_visible()
        far = (datetime.date.today() + datetime.timedelta(weeks=12)).isoformat()
        await pg.evaluate("""async date=>{const s=window.__rw.state.S;await RWDB.put('kv','state',{...s,eventGoal:{event:'5k',date,saved:Date.now()}});}""", far)
        await pg.reload(); await expect(card).to_contain_text("Week 1 of 12")
        await expect(card.locator("[data-act='lighterWeek']")).to_have_count(0)
        past = (datetime.date.today() - datetime.timedelta(days=2)).isoformat()
        await pg.evaluate("""async date=>{const s=window.__rw.state.S;await RWDB.put('kv','state',{...s,eventGoal:{event:'5k',date,saved:Date.now()-30*864e5}});}""", past)
        await pg.reload(); await expect(card).to_have_count(0)
        await pg.goto(BASE + "/#event")
        done = pg.locator("[aria-label='Event finished']")
        await expect(done).to_contain_text("How did your 5K run go?")
        await expect(done.locator("a[href='#fitnesstests']")).to_be_visible()
        await done.locator("#evNext").click(); assert await pg.input_value("#evDate") == ""
        assert not errors, errors
        await b.close()
    print("PASS Today event card: taper-week lighter-week offer appears only with a program and only before recovery or taper weeks; finished event hides from Today and offers result and next goal")
asyncio.run(main())
