"""Everyday workout-floor sentences that carry more than one fact, handled on-device (AI Coach directive §5, §7, §8,
§18): "I got eight at 180, but I probably could have done two more" logs the next set with 2 reps in reserve;
"add 10 minutes on the bike at the end" adds a steady bike block to today only, and "undo that" takes it out;
"cut whatever's left after rows, I'm cooked" skips only the unstarted lifts after rows (started ones stay);
"drop everything after rows" is never read as "drop rows". With auto-apply off the same requests open a review
and change nothing until accepted. No AI call."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
READY = "()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S"
SEED = """async(auto)=>{const now=Date.now();const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
 Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{coachAutoApply:auto,units:'lb',aiConsent:false,guideAutoStart:false,restDefault:0});
 s.activeEquip='gym';await RWDB.put('kv','state',s);
 const row=(p,n,w)=>Array.from({length:n},(_,i)=>({id:p+i,t:'n',w,u:'lb',r:'',done:false}));
 await RWDB.put('kv','active',{id:'fi',name:'Upper A',start:now-20*60e3,swaps:[],
 exercises:[{uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',role:'main',target:{sets:3,reps:'8',rest:0},
   sets:[{id:'b0',t:'n',w:'180',u:'lb',r:'8',done:true,at:now-90e3},...row('b',2,'180').map((z,i)=>({...z,id:'b'+(i+1)}))]},
  {uid:'r',exId:'seated-cable-row',name:'Seated cable row',kind:'strength',target:{sets:3,reps:'10',rest:0},sets:row('r',3,'120')},
  {uid:'c',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:3,reps:'12',rest:0},sets:row('c',3,'25')},
  {uid:'l',exId:'dumbbell-walking-lunge',name:'Dumbbell walking lunge',kind:'strength',target:{sets:3,reps:'10',rest:0},sets:row('l',3,'40')}]});}"""
STATE = "async()=>JSON.stringify((await RWDB.get('kv','active')).exercises.map(e=>[e.exId,e.skipped||'',e.target?.reps||'',e.sets.map(z=>(z.done?'x':'.')+z.w+(z.r?'/'+z.r:'')+(Number.isInteger(z.rir)?'@'+z.rir:'')).join(' ')]))"

async def open_app(p, auto):
    b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
    ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
    ai = []
    async def lb(r):
        u = r.request.url
        if not u.startswith(BASE+"/"): return await r.abort()
        if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        if "/api/ai" in u: ai.append(u); return await r.abort()
        return await r.continue_()
    await ctx.route("**/*", lb)
    page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE+"/#today"); await page.wait_for_function(READY)
    await page.evaluate(SEED, auto); await page.reload(); await page.wait_for_function(READY)
    await page.goto(BASE+"/#coach"); await expect(page.locator("#coachIn")).to_be_visible()
    async def ask(q):
        n = await page.locator("#chat .msg.a").count()
        await page.locator("#coachIn").fill(q); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("""([q,n])=>{const rows=[...document.querySelectorAll('#chat .msg')];
          const i=rows.findLastIndex(r=>r.classList.contains('u'));
          return i>=0&&rows[i].innerText.trim()===q&&rows.slice(i+1).some(r=>r.classList.contains('a'))
            &&document.querySelectorAll('#chat .msg.a').length>n;}""", arg=[q, n])
        await page.wait_for_timeout(250)
        return page.locator("#chat .msg.a").last
    async def state(): return json.loads(await page.evaluate(STATE))
    return b, page, ask, state, errors, ai

async def main():
    async with async_playwright() as p:
        b, page, ask, state, errors, ai = await open_app(p, True)
        before = await state()

        r = await ask("I got eight at 180, but I probably could have done two more.")
        print("   reply:", (await r.inner_text())[:300].replace("\n"," | "))
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].sets[1].done===true")
        s = await state()
        assert s[0][3].split(" ")[1] == "x180/8@2", s[0]
        assert s[1:] == before[1:], "only the bench set changed"
        print("  ok 'got eight at 180, could have done two more' logs the set with 2 reps in reserve")

        r = await ask("add 10 minutes on the bike at the end")
        print("   reply:", (await r.inner_text())[:300].replace("\n"," | "))
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises.length===5")
        s = await state()
        assert s[-1][0] == "spin-bike-steady" and s[-1][2] == "10 min", s[-1]
        await expect(r).to_contain_text("undo that")
        r = await ask("undo that")
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises.length===4")
        print("  ok 'add 10 minutes on the bike at the end' adds a 10-minute bike block today, and 'undo that' removes it")

        # Rows is started, so "after rows" leaves rows and bench alone and skips curls and lunges only.
        await page.evaluate("async()=>{const a=await RWDB.get('kv','active');a.exercises[1].sets[0]={...a.exercises[1].sets[0],r:'10',done:true,at:Date.now()};await RWDB.put('kv','active',a);}")
        await page.reload(); await page.wait_for_function(READY); await page.goto(BASE+"/#coach")
        r = await ask("cut whatever's left after rows, I'm cooked")
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises.filter(e=>e.skipped).length===2")
        s = await state()
        assert [e[1] for e in s] == ["", "", "time", "time"], s
        assert s[0][3].startswith("x180/8 x180/8@2") and s[1][3].startswith("x120/10"), s
        print("  ok 'cut whatever's left after rows, I'm cooked' skips only curls and lunges; logged sets stay")
        assert not errors, errors
        assert not ai, ai
        await b.close()

        b, page, ask, state, errors, ai = await open_app(p, False)
        before = await state()
        await ask("drop everything after rows")
        await expect(page.locator("#sheet")).to_contain_text("Dumbbell curl")
        assert await state() == before, "nothing changes before Accept"
        await page.locator("[data-act=propAccept]").first.click()
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises.filter(e=>e.skipped).length===2")
        s = await state()
        assert s[1][1] == "" and s[2][1] == "time" and s[3][1] == "time", s
        print("  ok with auto-apply off, 'drop everything after rows' opens a review and keeps rows")
        assert not errors, errors
        assert not ai, ai
        await b.close()
    print("PASS sentences with a set and its effort, an added cardio block, or 'stop after X' work on-device, both modes")
asyncio.run(main())
