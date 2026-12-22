"""Mounted synthetic Watch Coach relay must not undo an already logged set."""
import asyncio, json, os
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for flag in (True,):
            ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
            await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") and "/api/" not in r.request.url else r.abort())
            await ctx.add_init_script(f"""window.RW_NATIVE={{platform:'ios',watchCoach:true,watch:{str(flag).lower()}}};window.sentNative=[];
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

            for number, words in enumerate(("undo the last set", "take back my last set", "remove my last set")):
                request_id = f"{number}1234567-89ab-4cde-8f01-23456789abcd"
                await pg.evaluate("""([id,text,workoutId,key])=>dispatchEvent(new CustomEvent('rw-watch-coach-request',{detail:{
                    id,text,at:Date.now(),workoutId,key}}))""",[request_id,words,live["workoutId"],live["key"]])
                await pg.wait_for_function("id=>sentNative.some(m=>m.type==='watchCoachReply'&&m.id===id)", arg=request_id)
                result=await pg.evaluate("async id=>({reply:sentNative.find(m=>m.type==='watchCoachReply'&&m.id===id),done:(await RWDB.get('kv','active')).exercises[0].sets[0].done})", request_id)
                assert result["done"] is True, "Watch Coach changed a saved set without phone review"
                assert result["reply"]["ok"] is False and "iPhone" in result["reply"]["text"], result
            await pg.evaluate("""([workoutId,key])=>dispatchEvent(new CustomEvent('rw-watch-coach-request',{detail:{
                id:'81234567-89ab-4cde-8f01-23456789abcd',text:"How many sets are left?",at:Date.now(),workoutId,key}}))""",[live["workoutId"],live["key"]])
            await pg.wait_for_function("()=>sentNative.some(m=>m.type==='watchCoachReply'&&m.id.startsWith('8123'))")
            readback=await pg.evaluate("()=>sentNative.find(m=>m.type==='watchCoachReply'&&m.id.startsWith('8123'))")
            assert readback["ok"] is True and "set" in readback["text"].lower(), readback
            assert not errors, errors
            await ctx.close()
        await b.close()
asyncio.run(main())
