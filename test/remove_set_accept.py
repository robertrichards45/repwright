"""Train › Remove set (owner, 2026-12-21: "add a button to remove sets on exercises, it only has add"). The last
unlogged working set comes off and is saved; a pair comes off together for per-side lifts; a logged set or the only
working set is never removed this way; Undo puts the set back."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async()=>{const now=Date.now();const s=await RWDB.get('kv','state')||window.__rw.state.S;
 Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{guideAutoStart:false,restDefault:0,units:'lb'});await RWDB.put('kv','state',s);
 const set=(id,done,w,r)=>({id,t:'n',w,u:'lb',r,rpe:'',min:'',dist:'',done,...(done?{at:now-60e3}:{})});
 await RWDB.put('kv','active',{id:'w1',name:'Upper',start:now-600e3,swaps:[],exercises:[
  {uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:3,reps:'8',rest:90},sets:[set('b1',true,'185','8'),set('b2',false,'185',''),set('b3',false,'185','')]},
  {uid:'c',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:1,reps:'12',rest:60},sets:[set('c1',false,'30','')]}]});}"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#train"); await page.wait_for_timeout(700)
        await page.evaluate(SEED); await page.reload(); await page.wait_for_timeout(900)
        sets = lambda: page.evaluate("async()=>(await RWDB.get('kv','active')).exercises.map(e=>[e.uid,e.sets.map(z=>z.id),e.target.sets])")
        remove = page.locator('[data-act="removeSet"][data-ei="0"]')
        await expect(remove).to_have_text("Remove set")
        assert await page.locator('[data-act="removeSet"][data-ei="1"]').count() == 0, "the only working set can't be removed"
        await remove.click()
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].sets.length===2", timeout=4000)
        assert await sets() == [["b", ["b1", "b2"], 2], ["c", ["c1"], 1]], await sets()
        await page.locator(".toast button, #toast button").first.click()   # Undo
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].sets.length===3", timeout=4000)
        assert await sets() == [["b", ["b1", "b2", "b3"], 3], ["c", ["c1"], 1]], await sets()
        # Down to the logged set plus one: removing again leaves the logged set alone.
        await remove.click(); await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].sets.length===2", timeout=4000)
        await remove.click(); await page.wait_for_timeout(600)
        assert await sets() == [["b", ["b1"], 1], ["c", ["c1"], 1]], await sets()
        assert await remove.count() == 0, "a logged set is never removed by Remove set"
        assert not errors, errors
        await ctx.close(); await browser.close()
    print("PASS Chromium: Remove set takes off the last unlogged set, saves, never touches logged or only sets, and Undo restores it")

asyncio.run(main())
