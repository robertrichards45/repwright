"""Exact-unit and equipment scoping when Coach reviews a workout cap (no provider)."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def named_spoken_cap(browser):
    """Review one named cap locally from mock native Shortcut speech."""
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    hits=[]
    async def guard(r):
     if not r.request.url.startswith(BASE+'/') or r.request.method!='GET':
      hits.append(r.request.url);return await r.abort()
     if r.request.url.endswith('/api/health'):return await r.fulfill(json={'ok':True,'ai':False})
     await r.continue_()
    await ctx.route('**/*',guard)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};window.mic=[];window.spoken=[];
     window.ReactNativeWebView={postMessage:x=>mic.push(JSON.parse(x))};
     window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
     Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:'Fixture local',lang:'en-US',localService:true}]},
       cancel(){},speak(u){spoken.push(u.text);setTimeout(()=>u.onend?.(),0);}}});""")
    pg=await ctx.new_page(); await pg.clock.install()
    await pg.goto(BASE+'/#train')
    await pg.get_by_role('button',name='Blank workout',exact=True).wait_for()
    await pg.evaluate("""async()=>{const S=window.__rw.state.S,now=Date.now();
      Object.assign(S.settings,{aiConsent:false,guideAutoStart:false,guideSpoken:true,guideEffort:false,
        coachMicMuted:false,deviceRoutineReadback:true,deviceVoiceFallback:true,guidedWarmupOffer:false});
      await RWDB.put('kv','state',S);
      const gyms=[{id:'home',label:'Home',equipment:['lp','db'],loadLimits:[{exerciseId:'leg-press-standard-stance',basis:'',weight:300,unit:'lb'}]}];
      await RWDB.put('kv','gymProfiles',gyms);
      const rows=[{id:'completed',t:'n',w:'275',u:'lb',r:'6',done:true,at:now-40000},
        {id:'open',t:'n',w:'350',u:'lb',r:'6',done:false}];
      await RWDB.put('kv','active',{id:'spokencap',name:'Cap exact',start:now-120000,swaps:[],
        equipmentToday:{version:1,gym:{id:'home',label:'Home'},available:['lp','db']},
        exercises:[{uid:'leg',exId:'leg-press-standard-stance',name:'Leg press — standard stance',kind:'strength',
          sets:rows,target:{sets:2,reps:'6',load:'350 lb',rest:120}}]});
    }""")
    await pg.reload()
    await pg.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await pg.get_by_role("button",name="Guided Coach options",exact=True).click()
    await pg.locator('#guideSpoken').check(); await pg.locator('#guideEffort').uncheck()
    await pg.locator('#guideConfirmationMic').check(); await pg.locator('#guideStart').click()
    status=pg.locator('#guidedStatus')
    await expect(status).to_be_visible(); await pg.clock.run_for(300)
    read=lambda:pg.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','gymProfiles'),RWDB.all('sessions')])")
    count=lambda:pg.evaluate("()=>mic.filter(x=>x.type==='guidedListen').length")
    async def say(words):
     n=await count()
     await pg.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
     await pg.wait_for_function("n=>mic.filter(x=>x.type==='guidedListen').length===n+1",arg=n,timeout=3000)
     await pg.evaluate("""text=>{const id=mic.findLast(x=>x.type==='guidedListen').id;
       dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));}""",words)
     await pg.clock.run_for(1000)
    before=await read()
    claims="My home leg press only goes up to "
    today="; use slower reps for this workout only"
    invalid="; adjust this workout only and remember the limit at Home for future workouts only"
    chat=lambda:pg.evaluate("()=>RWDB.get('kv','chat')")
    async def no_pending_cap():
     await pg.wait_for_function("""async()=>!(await RWDB.get('kv','chat')).some(m=>m.change?.equipmentCapScope&&m.change.status==='pending')""")
    await say(claims+"250 pounds"+today)
    await expect(status).to_contain_text("You chose Leg press")
    assert await read()==before
    original=(await chat())[-1]["change"]["id"]
    await say(claims+"two hundred fifty or three hundred pounds"+today)
    await expect(status).to_contain_text("Nothing changed")
    await no_pending_cap()
    assert any(m.get("change",{}).get("id")==original and m["change"]["status"]=="cancelled" for m in await chat())
    await say("yes")
    await expect(status).to_contain_text("use the button on its review")
    assert await read()==before
    await say(claims+"250 pounds"+today)
    await expect(status).to_contain_text("You chose Leg press")
    await say("My knee hurts right now; "+claims+"two hundred fifty or three hundred pounds"+today)
    await expect(status).to_contain_text("Stop the movement if it hurts")
    await expect(status).not_to_contain_text("Give one exact equipment limit")
    await no_pending_cap()
    await say("yes")
    await expect(status).to_contain_text("use the button on its review")
    assert await read()==before
    await say(claims+"two hundred fifty pounds"+invalid)
    await expect(status).to_contain_text("Nothing changed")
    await no_pending_cap()
    assert await read()==before
    await say(claims+"two hundred fifty pounds"+today)
    await expect(status).to_contain_text("250 lb, 3-second lowering")
    assert await read()==before
    await pg.evaluate("""async()=>{const w=await RWDB.get('kv','active');
      await RWDB.put('kv','active',{...w,workoutNote:'Newer private note'});}""")
    changed=await read()
    await say("confirm")
    await expect(status).to_contain_text("Nothing was saved because the records changed")
    assert await read()==changed
    before=changed
    await pg.reload()
    await pg.get_by_role("button",name="Resume Guided Coach",exact=True).wait_for()
    await say(claims+"two hundred fifty pounds"+today)
    await expect(status).to_contain_text("250 lb, 3-second lowering")
    assert await read()==before
    await say("confirm")
    await pg.wait_for_function("""async()=> (await RWDB.get('kv','active')).exercises[0].workoutLoadLimit?.weight===250""")
    after=await read()
    lift=after[0]["exercises"][0]
    assert lift["sets"][0]==before[0]["exercises"][0]["sets"][0]
    assert lift["sets"][1]["id"]=="open" and lift["sets"][1]["w"]=="250" and not lift["sets"][1]["done"]
    assert lift["target"]["reps"]=="15" and "3-second lowering" in lift["target"]["note"],lift["target"]
    assert after[0]["equipmentToday"]==before[0]["equipmentToday"]
    assert after[1:]==before[1:] and await count()==2 and not hits,hits
    await ctx.close()
    print("PASS spoken named Home cap: exact words and approval, malformed/combined scope rejected, logged row and gym unchanged")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        context = await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        remote=[]; errors=[]
        async def guard(route):
            if not route.request.url.startswith(BASE+"/") or route.request.method=="POST":
                remote.append(route.request.url)
                return await route.abort()
            return await route.continue_()
        await context.route("**/*",guard)
        page=await context.new_page()
        page.set_default_timeout(9000)
        page.on("pageerror",lambda error:errors.append(str(error)))
        await page.goto(BASE+"/#coach")
        await page.locator("#coachIn").wait_for()
        async def seed(equipment, w="100", u="kg", planned=""):
            await page.evaluate("""async ([equipment,w,u,planned])=>{
              const n=Date.now(), row={id:'completed',t:'n',done:true,r:'6',w:'80',u:'kg',at:n-80000,feedback:{effort:'right',note:'Keep this'}};
              const sets=[row,{id:'remaining',t:'n',done:false,r:'',w,...(u?{u}:{})}];
              await RWDB.put('kv','active',{id:'cap-fixture',name:'Cap check',start:n-120000,exercises:[
                {uid:'legs',exId:'leg-press-standard-stance',kind:'strength',name:'Leg press — standard stance',target:{reps:'6',sets:2,rest:120,load:planned},sets}
              ],swaps:[],equipmentToday:{version:1,available:equipment}});
              await RWDB.put('kv','gymProfiles',[]);
            }""",[equipment,w,u,planned])
            await page.reload()
            await page.locator("#coachIn").wait_for()
        async def say(words):
            await page.locator("#coachIn").fill(words)
            await page.locator("#coachForm button.pri").click()
        active=lambda:page.evaluate("()=>RWDB.get('kv','active')")
        reply=page.locator("#chat .msg.a").last

        await seed(["lp"])
        untouched=await active()
        gym_caps = lambda: page.evaluate("async()=> (await RWDB.get('kv','state'))?.settings?.gymCaps ?? null")
        prior_caps = await gym_caps()
        await say("My leg press only goes up to 225 pounds")
        await expect(reply).to_contain_text("220.46 lb, which fits under 225 lb")
        assert await active()==untouched
        assert await gym_caps()==prior_caps

        await say("My leg press only goes up to 200 pounds")
        await expect(reply).to_contain_text("220.46 lb")
        confirm=page.get_by_role("button",name="Make this change",exact=True).last
        await expect(confirm).to_be_visible()
        assert await active()==untouched
        # A cross-tab workout-note change must beat an earlier genuine preview.
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
          await RWDB.put('kv','active',{...w,workoutNote:'Changed in another window'});
        }""")
        await confirm.click()
        changed=await active()
        assert changed["workoutNote"]=="Changed in another window"
        assert changed["exercises"]==untouched["exercises"]
        await expect(page.locator("#chat")).to_contain_text("Nothing was saved")

        await seed(["lp"])
        unchanged=await active()
        await say("My leg press only goes up to 200 pounds")
        await expect(confirm).to_be_visible()
        await confirm.click()
        await expect(reply).to_contain_text("Today’s Leg press")
        saved=await active()
        entries=[z for e in saved["exercises"] for z in e["sets"]]
        assert entries[0]==unchanged["exercises"][0]["sets"][0]
        assert len(saved["exercises"])<=2 and all(float(z["w"])<=200 and z["u"]=="lb" for z in entries if not z["done"])
        await page.locator("#chat [data-act=coachChangeUndo]").last.click()
        await expect(reply).to_contain_text("Undone")
        assert await active()==unchanged

        await seed(["db","bn"])
        before=await active()
        await say("My leg press only goes up to 200 pounds")
        await expect(reply).to_contain_text("I can’t verify Leg press")
        await expect(reply).not_to_contain_text("Single-leg leg press")
        assert await active()==before

        await seed(["lp"],w="180",u=None)
        await say("My leg press only goes up to 80 kg")
        await expect(reply).to_contain_text("couldn’t verify a comparable weight with explicit units")
        await seed(["lp"],w="",u=None,planned="220 lb")
        await say("My leg press only goes up to 100 kg")
        await expect(reply).to_contain_text("99.79 kg, which fits under 100 kg")
        assert not remote,remote
        assert not errors,errors
        await context.close()
        await named_spoken_cap(browser)
        await browser.close()
    print("PASS Chromium: exact cap units, equipment restriction, stale preview, confirmed write, undo, no paid calls")


asyncio.run(main())
