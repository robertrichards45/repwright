"""Post-workout review (AI Coach directive §21): "how did I do?", "how was my workout", "did I improve?" and "give me a
recap" answer on-device from the saved workout: each lift's top set and volume against the last time it was logged,
a new heaviest set when it is one, and a plain note when there's nothing to compare. Facts only from logged sets."""
import asyncio, json, os, sys
src=open(os.path.join(os.path.dirname(__file__),'coach_matrix_accept.py')).read().split("SCENARIOS = [")[0]
exec(src)
FIN = """async()=>{const now=Date.now();const st=await RWDB.get('kv','state');Object.assign(st.settings,{coachAutoApply:true,aiConsent:false});await RWDB.put('kv','state',st);
 await RWDB.del('kv','active').catch(()=>{});
 const mk=(id,d,w,r)=>({id,source:'repwright',name:'Upper A',start:now-d*864e5-3600e3,end:now-d*864e5,swaps:[],
  exercises:[{uid:'b'+id,exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[1,2,3].map(k=>({id:id+'b'+k,t:'n',w:String(w),u:'lb',r:String(r),done:true,at:now-d*864e5-3000e3+k*6e4}))},
   {uid:'r'+id,exId:'seated-cable-row',name:'Seated cable row',kind:'strength',sets:[1,2,3].map(k=>({id:id+'r'+k,t:'n',w:'120',u:'lb',r:'10',done:true,at:now-d*864e5-2000e3+k*6e4}))}],prs:[]});
 await RWDB.put('sessions','s7',mk('s7',7,175,8)); await RWDB.put('sessions','s0',mk('s0',0,185,8));}"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
        async def lb(r):
            u=r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
            if "/api/ai" in u: return await r.abort()
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page()
        await page.goto(BASE+"/#today"); await page.wait_for_function(READY)
        await page.evaluate(SEED, True); await page.evaluate(FIN); await page.reload(); await page.wait_for_function(READY)
        await page.goto(BASE+"/#coach"); await page.locator("#coachIn").wait_for()
        replies = []
        for words in ["how did I do?", "how was my workout", "did I improve?", "give me a recap", "how did today go"]:
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
            try: await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n", arg=n, timeout=8000)
            except Exception: pass
            await page.wait_for_timeout(500)
            reply=(await page.locator("#chat .msg.a").last.inner_text()) if await page.locator("#chat .msg.a").count()>n else "(no reply)"
            replies.append(reply)
            assert "Barbell bench press: top set 185 lb × 8, up from 175 lb × 8 last time" in reply, (words, reply)
            assert "A new heaviest logged set." in reply, reply
            assert "Seated cable row: top set 120 lb × 10, same as 120 lb × 10 last time" in reply and "unchanged" in reply, reply
            assert "Based only on what you logged." in reply, reply
        print("  ok five everyday ways of asking get the same review from the saved workout")
    print("PASS post-workout review compares each lift with the last time it was logged, on-device")
asyncio.run(main())
