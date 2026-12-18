"""Mocked widget bridge: navigate on existing state without logging or restarting."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def scenario(browser,mode):
 c=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
 denied=[]
 async def route(r):
  url=r.request.url
  if not url.startswith(BASE+"/") or r.request.method!="GET":
   denied.append(url)
   return await r.abort()
  if url.endswith("/api/health"):return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
  return await r.continue_()
 await c.route("**/*",route)
 await c.add_init_script("""window.shortcutEvents=[];window.RW_NATIVE={platform:'ios',guidedCoach:true};
 window.ReactNativeWebView={postMessage:json=>shortcutEvents.push(JSON.parse(json))};""")
 p=await c.new_page()
 await p.goto(BASE+"/#settings")
 await p.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
 if mode != "today":
  await p.evaluate("""async()=>{
    const now=Date.now(), s=__rw.state.S;
    Object.assign(s.settings,{sound:false,notify:false,guideAutoStart:false,coachWakeEnabled:false,aiConsent:false});
    await RWDB.put("kv","state",s);
    await RWDB.put("kv","active",{id:'fixture-shortcut',name:'Shortcut workout',start:now-100000,restEnd:now+120000,restFor:'Bench Press',
      restSource:{exercise:'bench',set:'s1',at:now-20000},swaps:[],
      exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:2,reps:'8',rest:120},
      sets:[{id:'s1',t:'n',done:true,w:'95',r:'8',u:'lb',at:now-20000},{id:'s2',t:'n',done:false,w:'105',r:'',u:'lb'}]}]});
  }""")
  await p.reload()
  await p.wait_for_function("()=>window.__brLaunch?.isReady()&&window.__rw?.state.ACTIVE?.id==='fixture-shortcut'")
 stored=lambda:p.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
 before=await stored()
 await p.evaluate("()=>{shortcutEvents.length=0; window.shortcutHashChanges=0; addEventListener('hashchange',()=>shortcutHashChanges++);}")
 if mode in ("hidden","resume","stale","cancel"):
  await p.evaluate("()=>Object.defineProperty(document,'hidden',{configurable:true,value:true})")
 await p.evaluate("()=>dispatchEvent(new Event('rw-open-workout-shortcut'))")
 if mode in ("resume","stale","cancel"):
  await expect(p).to_have_url(BASE+"/#settings")
  if mode=="stale":
   await p.wait_for_timeout(1550)
  if mode=="cancel":
   await p.evaluate("()=>dispatchEvent(new Event('rw-clear-workout-shortcut'))")
  await p.evaluate("""()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:false});
    document.dispatchEvent(new Event("visibilitychange"));
   }""")
 where="train" if mode in ("active","resume") else "today" if mode=="today" else "settings"
 await expect(p).to_have_url(BASE+"/#"+where)
 if mode in ("active","resume"):
  await expect(p.locator(".tb-info")).to_contain_text("Entered load: 105 lb")
  await expect(p.locator("#timer")).to_be_visible()
  await p.evaluate("()=>dispatchEvent(new Event('rw-open-workout-shortcut'))")
  assert await p.evaluate("()=>shortcutHashChanges===1")
 assert await stored()==before
 assert not await p.evaluate("()=>shortcutEvents.some(e=>['guidedListen','coachWakePoll','restStart','restCancel'].includes(e.type))")
 assert not denied
 await c.close()
 print(f"PASS workout shortcut: {mode}")

async def main():
 async with async_playwright() as a:
  b=await a.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
  for mode in ("today","active","hidden","resume","stale","cancel"):
   await scenario(b,mode)
  await b.close()
if __name__=="__main__":asyncio.run(main())
