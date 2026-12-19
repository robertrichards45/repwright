"""Start today's planned run from the event plan (Today card button): starts a normal workout with an outdoor run,
the planned time and a pace note; not offered while a workout is active. Clock fixed to a Saturday (long run day)."""
import asyncio, datetime, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") and "/api/" not in r.request.url else r.abort())
        pg = await ctx.new_page(); pg.set_default_timeout(10000); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
        sat = datetime.datetime(2027, 1, 9, 10, 0)
        await pg.clock.install(time=sat)
        await pg.goto(BASE + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
        await pg.evaluate("""async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true,eventGoal:{event:'10k',date:'2027-03-06',saved:Date.now()}});s.settings.units='lb';
          const d=864e5,n=Date.now();for(let i=1;i<=4;i++){const t=n-i*7*d;await RWDB.put('sessions','r'+i,{id:'r'+i,name:'Run',start:t,end:t+18e5,setCount:1,volumeLb:0,source:'repwright',
            exercises:[{exId:'outdoor-run',name:'Outdoor run',kind:'cardio',sets:[{t:'n',min:'30',dist:'3.1 mi',done:true}]}]});}
          await RWDB.put('kv','state',s);}""")
        await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S")
        card = pg.locator("[aria-label='Event countdown on Today']")
        await expect(card).to_contain_text("Run today: Long")
        start = card.locator("[data-act='startEventSession']")
        await expect(start).to_have_text("Start this run")
        await start.click()
        await pg.wait_for_function("()=>!!window.__rw.state.ACTIVE", timeout=8000)
        a = await pg.evaluate("()=>{const A=window.__rw.state.ACTIVE;return {name:A.name,ex:A.exercises.map(e=>[e.exId,e.kind,e.target.reps,e.target.note])}}")
        assert a["name"] == "10K run: Long run", a
        assert a["ex"][0][0] == "outdoor-run" and a["ex"][0][1] == "cardio" and a["ex"][0][2].endswith(" min"), a
        assert "conversational pace" in a["ex"][0][3] and "per mi" in a["ex"][0][3], a
        await pg.goto(BASE + "/#today")
        await expect(card.locator("[data-act='startEventSession']")).to_have_count(0)  # not while a workout is active
        assert not errors, errors
        await b.close()
    print("PASS start today's event run: long run on Saturday starts an outdoor-run workout with time and pace note; hidden during a workout")
asyncio.run(main())
