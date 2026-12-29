"""A departed review cannot save an old Guided load change. Provider-free browser fixture."""
import asyncio,os
from playwright.async_api import async_playwright,expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
async def main():
 async with async_playwright() as p:
  b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
  c=await b.new_context(viewport={"width":390,"height":844},service_workers="block")
  await c.route("**/*",lambda r:r.continue_() if r.request.method=="GET" and r.request.url.startswith(BASE+"/") else r.abort())
  pg=await c.new_page(); await pg.goto(BASE+"/#train"); await pg.wait_for_function("()=>window.__brLaunch?.isReady()&&!!__rw.state.S")
  await pg.evaluate("""async()=>{
    const now=Date.now(),s=__rw.state.S;
    s.imported=true;s.welcomeDismissed=true;Object.assign(s.settings,{guideSpoken:false,guideEffort:false,guideAutoStart:false,
      aiConsent:false,readinessCheckIn:false,guidedWarmupOffer:false});
    await RWDB.put("kv","state",s);
    await RWDB.put("kv","active",{id:"stale-load",name:"Load fixture",start:now-120000,swaps:[],
       exercises:[{uid:"lift",exId:"barbell-bench-press",name:"Barbell bench press",kind:"strength",target:{sets:2,reps:"8",rest:0},
         sets:[{id:"a",t:"n",done:true,at:now-1000,w:"100",u:"lb",r:"8"},{id:"b",t:"n",done:false,w:"100",u:"lb"}]}]});
  }""")
  await pg.reload()
  await pg.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await pg.get_by_role("button",name="Guided Coach options",exact=True).click()
  await pg.get_by_role("button",name="Start guided workout",exact=True).click()
  async def command(msg):
   await pg.get_by_role("button",name="Type check-in",exact=True).click()
   if await pg.locator("#guideTypeCommand").count(): await pg.locator("#guideTypeCommand").click()
   await pg.locator("#guideInput").fill(msg)
   await pg.locator("#guideForm button").first.click()
  await command("too hard")
  await expect(pg.locator("#guidedStatus")).to_contain_text("Confirm to save it for a future workout")
  await pg.goto(BASE+"/#today")
  await pg.goto(BASE+"/#train")
  await command("confirm weight")
  no_old=await pg.evaluate("async()=>!Object.keys((await RWDB.get('kv','state')).guidedLoads||{}).length")
  assert no_old,"Stale confirmation saved the old load"
  await command("too hard")
  await expect(pg.locator("#guidedStatus")).to_contain_text("Confirm to save it for a future workout")
  await command("confirm weight")
  await pg.wait_for_function("""async()=> (await RWDB.get('kv','state')).guidedLoads?.__custom__?.['barbell-bench-press']?.weight===95""")
  assert await pg.evaluate("""async()=> (await RWDB.get('kv','active')).exercises[0].sets[1].w==='100'""")
  print("PASS real Train review: stale load rejected; fresh exact 95 lb preference saved; 100 lb next set preserved")
  await b.close()
if __name__=="__main__":
 asyncio.run(main())
