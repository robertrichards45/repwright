"""Guided (voice) Coach weight step (AI Coach directive §12, voice parity): "put another five pounds on there" in a
Guided workout proposes the change for the lift's unfinished sets and saves only after "confirm"; finished sets stay.
The same typed command check-in path the voice Coach uses. Provider-free browser fixture."""
import asyncio,os
from playwright.async_api import async_playwright,expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
SETS="async()=>JSON.stringify((await RWDB.get('kv','active')).exercises[0].sets.map(z=>[z.done,z.w]))"
async def main():
 async with async_playwright() as p:
  b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
  c=await b.new_context(viewport={"width":390,"height":844},service_workers="block")
  await c.route("**/*",lambda r:r.continue_() if r.request.method=="GET" and r.request.url.startswith(BASE+"/") else r.abort())
  pg=await c.new_page(); errors=[]; pg.on("pageerror",lambda e:errors.append(str(e)))
  await pg.goto(BASE+"/#train"); await pg.wait_for_function("()=>window.__brLaunch?.isReady()&&!!__rw.state.S")
  await pg.evaluate("""async()=>{
    const now=Date.now(),s=__rw.state.S;
    s.imported=true;s.welcomeDismissed=true;Object.assign(s.settings,{coachAutoApply:false,units:"lb",guideSpoken:false,guideEffort:false,guideAutoStart:false,
      aiConsent:false,readinessCheckIn:false,guidedWarmupOffer:false});
    await RWDB.put("kv","state",s);
    await RWDB.put("kv","active",{id:"step",name:"Step fixture",start:now-120000,swaps:[],
       exercises:[{uid:"lift",exId:"barbell-bench-press",name:"Barbell bench press",kind:"strength",target:{sets:3,reps:"8",rest:0},
         sets:[{id:"a",t:"n",done:true,at:now-1000,w:"185",u:"lb",r:"8"},{id:"b",t:"n",done:false,w:"185",u:"lb"},{id:"c",t:"n",done:false,w:"185",u:"lb"}]}]});
  }""")
  await pg.reload()
  await pg.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await pg.get_by_role("button",name="Guided Coach options",exact=True).click()
  await pg.get_by_role("button",name="Start guided workout",exact=True).click()
  async def command(msg):
   await pg.get_by_role("button",name="Type check-in",exact=True).click()
   if await pg.locator("#guideTypeCommand").count(): await pg.locator("#guideTypeCommand").click()
   await pg.locator("#guideInput").fill(msg)
   await pg.locator("#guideForm button").first.click()
  await command("put another five pounds on there")
  await expect(pg.locator("#guidedStatus")).to_contain_text("Change the next 2 sets of Barbell bench press from 185 to 190 pounds?")
  assert await pg.evaluate(SETS)=='[[true,"185"],[false,"185"],[false,"185"]]',"nothing saved before confirming"
  await command("confirm")
  await pg.wait_for_function("""async()=>(await RWDB.get('kv','active')).exercises[0].sets[2].w==='190'""")
  assert await pg.evaluate(SETS)=='[[true,"185"],[false,"190"],[false,"190"]]',await pg.evaluate(SETS)
  await expect(pg.locator("#guidedStatus")).to_contain_text("now 190 lb (was 185)")
  # Everyday workout-floor requests go through the shared Coach engine in Guided too.
  await command("change the weight to 200")
  await expect(pg.locator("#guidedStatus")).to_contain_text("from 190 to 200 pounds?")
  await command("cancel")
  assert await pg.evaluate(SETS)=='[[true,"185"],[false,"190"],[false,"190"]]',"cancel changes nothing"
  # Questions the device can answer from the athlete's logs are answered in Guided too, with no AI call.
  await command("what weight should I use")
  await expect(pg.locator("#guidedStatus")).to_contain_text("There’s no logged Barbell bench press weight yet")
  await command("how many sets do I have left")
  await expect(pg.locator("#guidedStatus")).to_contain_text("Not marked complete: 2 working sets.")
  await command("what's the next exercise")
  await expect(pg.locator("#guidedStatus")).to_contain_text("Next lifting set: Barbell bench press, set 2")
  # "Pause the timer" names no timer; with only the lifting rest running, Guided treats it as that rest.
  await pg.evaluate("""async()=>{const a=await RWDB.get('kv','active'),now=Date.now();a.exercises[0].sets[1].done=true;a.exercises[0].sets[1].at=now-500;
    a.restEnd=now+90000;a.restSource={exercise:'lift',set:'b',at:now-500};await RWDB.put('kv','active',a);}""")
  await pg.reload()
  if await pg.get_by_role("button",name="Start guided workout",exact=True).count()==0:
   await pg.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await pg.get_by_role("button",name="Guided Coach options",exact=True).click()
  if await pg.get_by_role("button",name="Start guided workout",exact=True).count():
   await pg.get_by_role("button",name="Start guided workout",exact=True).click()
  await command("pause the timer")
  await expect(pg.locator("#guidedStatus")).to_contain_text("Pause the current rest timer? Confirm or cancel.")
  await command("cancel")
  assert await pg.evaluate("async()=>(await RWDB.get('kv','active')).restEnd>Date.now()"),"cancel leaves the rest running"
  # Everyday wording reaches the same command through the shared intent layer.
  await command("hold on a second")
  await expect(pg.locator("#guidedStatus")).to_contain_text("Pause the current rest timer? Confirm or cancel.")
  await command("cancel")
  assert not errors,errors
  print("PASS Guided weight step: proposed, confirmed, only unfinished sets changed; 'pause the timer' reviews the lifting rest")
  await b.close()
if __name__=="__main__":
 asyncio.run(main())
