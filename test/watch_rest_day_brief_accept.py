"""Owner report 2026-12-23: asked what's on the schedule today, the watch said "Legs B" on a rest day. On a rest day
the plan summary sent to the watch must say today is a rest day and name the next workout with its day, never call
it today's."""
import asyncio, os
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def summary(b, offset):
    ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
    await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") and "/api/" not in r.request.url else r.abort())
    await ctx.add_init_script("""window.RW_NATIVE={platform:'ios',watch:true};window.sentNative=[];
      window.ReactNativeWebView={postMessage:raw=>sentNative.push(JSON.parse(raw))};""")
    pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
    await pg.goto(BASE + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
    await pg.evaluate("""async offset=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});
      const dow=(new Date().getDay()+offset)%7;
      await RWDB.put('programs','keep',{id:'keep',name:'Saved plan',weeksTotal:4,blocks:[{name:'Base',weeks:[1,2,3,4],days:[{dow,name:'Legs B',items:[
        {exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:3,reps:'5',load:'',rest:180},
        {exId:'seated-cable-row',ex:'Seated cable row',kind:'accessory',sets:3,reps:'10',load:'',rest:90}]}]}]});
      s.activeProgramId='keep';s.startDate=new Date(Date.now()-86400000).toISOString().slice(0,10);await RWDB.put('kv','state',s);}""", offset)
    await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(800)
    msgs = await pg.evaluate("()=>sentNative.filter(m=>m.type==='watchSummary')")
    today = await pg.evaluate("()=>['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][new Date().getDay()]")
    assert msgs and not errors, (msgs, errors)
    await ctx.close()
    return msgs[-1], today
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        rest, day = await summary(b, 1)
        first = rest["brief"].split("\n")[0]
        assert first.startswith(f"Today ({day}): rest day, no workout planned. Next workout tomorrow: Legs B:"), first
        assert "bench press" in first.lower() and "cable row" in first.lower(), first
        assert rest["today"]["when"] == "Tomorrow", rest["today"]
        lift, day = await summary(b, 0)
        first = lift["brief"].split("\n")[0]
        assert first.startswith(f"Today ({day}): Legs B:") and "rest day" not in first, first
        await b.close()
    print("watch rest-day brief: ok")
asyncio.run(main())
