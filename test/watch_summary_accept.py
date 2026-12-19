"""Apple Watch summary from the web app: today's plan when idle; current exercise, set, target and rest end during a
workout; deduplicated; never sent without the native watch flag. Simulated native bridge."""
import asyncio, json, os
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for flag in (True, False):
            ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
            await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") and "/api/" not in r.request.url else r.abort())
            await ctx.add_init_script(f"""window.RW_NATIVE={{platform:'ios',watch:{str(flag).lower()}}};window.sentNative=[];
              window.ReactNativeWebView={{postMessage:raw=>sentNative.push(JSON.parse(raw))}};""")
            pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
            await pg.goto(BASE + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await pg.evaluate("""async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.units='lb';
              const dow=new Date().getDay();
              await RWDB.put('programs','keep',{id:'keep',name:'Saved plan',weeksTotal:4,blocks:[{name:'Base',weeks:[1,2,3,4],days:[{dow,name:'Upper A',items:[
                {exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:3,reps:'8',load:'',rest:120},
                {exId:'seated-cable-row',ex:'Seated cable row',kind:'accessory',sets:2,reps:'10',load:'',rest:90}]}]}]});
              s.activeProgramId='keep';s.startDate=new Date().toISOString().slice(0,10);await RWDB.put('kv','state',s);}""")
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(800)
            msgs = lambda: pg.evaluate("()=>sentNative.filter(m=>m.type==='watchSummary')")
            if not flag:
                assert await msgs() == [], "no watch messages without the native watch flag"
                await ctx.close(); continue
            idle = (await msgs())[-1]
            assert idle["today"]["name"] == "Upper A" and idle["today"]["when"] and idle["today"]["exercises"] == 2 and idle["live"] is None, idle
            n = len(await msgs())
            await pg.evaluate("()=>window.__rw.render?.()")
            now = await pg.evaluate("""async()=>{const t=Date.now();
              await RWDB.put('kv','active',{id:'w1',name:'Upper A',start:t-60000,restEnd:0,swaps:[],exercises:[
                {uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:3,reps:'8',rest:120},
                 sets:[{id:'b1',t:'n',w:'185',u:'lb',r:'8',done:true,at:t-30000},{id:'b2',t:'n',w:'185',u:'lb',r:'',done:false},{id:'b3',t:'n',w:'185',u:'lb',r:'',done:false}]},
                {uid:'r',exId:'seated-cable-row',name:'Seated cable row',kind:'strength',target:{sets:2,reps:'10',rest:90},
                 sets:[{id:'r1',t:'n',w:'120',u:'lb',r:'',done:false},{id:'r2',t:'n',w:'120',u:'lb',r:'',done:false}]}]});return t;}""")
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE"); await pg.wait_for_timeout(800)
            live = (await msgs())[-1]["live"]
            assert live["exercise"] == "Barbell bench press" and live["set"] == 2 and live["sets"] == 3, live
            assert live["target"] == "185 lb × 8" and live["next"] == "Seated cable row" and live["completed"] == 1 and live["total"] == 5, live
            assert (await msgs())[-1]["today"]["when"] == "Now"
            assert live["restEnd"] is None and live["restStart"] is None, live
            assert live["key"] == "b:b2" and live["canLog"] is True, live
            # A stale key (not the set the watch shows) logs nothing.
            await pg.evaluate("()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{detail:{action:'logSet',key:'b:b3'}}))")
            await pg.wait_for_timeout(800)
            assert await pg.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets.filter(z=>z.done).length") == 1
            # The shown key logs that set as planned, and the watch moves to the next set.
            await pg.evaluate("()=>window.dispatchEvent(new CustomEvent('rw-watch-action',{detail:{action:'logSet',key:'b:b2'}}))")
            await pg.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].sets[1].done===true", timeout=8000)
            logged = await pg.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets[1]")
            assert logged["w"] == "185" and str(logged["r"]) == "8", logged
            await pg.wait_for_timeout(800)
            moved = (await msgs())[-1]["live"]
            assert moved["set"] == 3 and moved["key"] == "b:b3", moved
            await pg.evaluate("async()=>{const a=await RWDB.get('kv','active');a.exercises[0].sets[1]={...a.exercises[0].sets[1],done:false,r:''};a.restEnd=0;await RWDB.put('kv','active',a);}")
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE"); await pg.wait_for_timeout(800)
            rest_at = await pg.evaluate("""async()=>{const a=await RWDB.get('kv','active');const at=Date.now()-20000;a.exercises[0].sets[0].at=at;a.restEnd=at+90000;a.restFor='Barbell bench press';
              await RWDB.put('kv','active',a);return at;}""")
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.ACTIVE"); await pg.wait_for_timeout(800)
            resting = (await msgs())[-1]["live"]
            assert resting["restStart"] == rest_at and resting["restEnd"] == rest_at + 90000, resting
            count = len(await msgs())
            await pg.wait_for_timeout(1500)
            assert len(await msgs()) == count, "unchanged state is not re-sent"
            assert not errors, errors
            await ctx.close()
        await b.close()
    print("PASS watch summary: today's plan when idle, live exercise/set/target/next/progress in a workout, rest start and end for the countdown ring, Log set from the watch (exact set only, planned values), deduplicated, nothing without the watch flag")
asyncio.run(main())
