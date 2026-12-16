"""Exact set identity and viewport stability on Train across fold and timer transitions."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
  for lock in (False,True,'skip'):
   for guide in (False,True):
    c=await browser.new_context(viewport={'width':760,'height':844},is_mobile=True,has_touch=True,service_workers='block')
    await c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(BASE + "/") and r.request.method=='GET' else r.abort())
    await c.add_init_script("window.RW_NATIVE={platform:'ios',guidedCoach:true};window.ReactNativeWebView={postMessage(){}}")
    pg=await c.new_page(); await pg.goto(BASE + "/#train"); await pg.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
    await pg.evaluate("""async()=>{const s=__rw.state.S;Object.assign(s.settings,{sound:false,notify:false,vibrate:false,coachWakeEnabled:false,guideAutoStart:false,aiConsent:false});await RWDB.put('kv','state',s);
    const n=Date.now(),mk=(uid,exId,name,w,done)=>({uid,exId,name,kind:'strength',target:{sets:1,reps:'8',rest:90},sets:[{id:uid+'-set',t:'n',done,w,u:'lb',r:'8',...(done?{at:n-1000}:{})}]});
    await RWDB.put('kv','active',{id:'train-check',name:'Workout',start:n-2000,guidanceOff:true,exercises:[mk('first','barbell-bench-press','Barbell bench press','235',true),mk('second','dumbbell-row','Dumbbell row','35',false),mk('third','barbell-squat','Barbell squat','185',false)],restEnd:n+25000,restFor:'Barbell bench press',restSource:{exercise:'first',set:'first-set',at:n-1000},swaps:[]});}""")
    await pg.reload(); await expect(pg.locator('#ex-second')).to_be_visible()
    if guide:
     await pg.get_by_role("button",name="Guided Coach",exact=True).click()
     await pg.get_by_role("button",name="Start guided workout",exact=True).click()
    await pg.clock.install()
    await pg.evaluate("()=>window.scrollTo(0,document.querySelector('#ex-second').getBoundingClientRect().top+scrollY-140)")
    await pg.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
    probe="""()=>({y:scrollY,row:document.querySelector('#ex-second').getBoundingClientRect().top,third:document.querySelector('#ex-third').getBoundingClientRect().top,dock:document.querySelector('#thumbbar').getBoundingClientRect().top,label:document.querySelector('.tb-info')?.textContent,sticky:(()=>{const e=document.querySelector("#narrowTrainNext"),r=e?.getBoundingClientRect();return r&&[r.top,r.bottom,e.textContent.trim()]})(),stage:document.querySelector('#guidedStatus')?.textContent,timer:!!document.querySelector('#timer')})"""
    a=await pg.evaluate(probe); saved=await pg.evaluate("()=>RWDB.get('kv','active')")
    if lock is True: await pg.evaluate("()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));}")
    pre_fold=await pg.evaluate(probe)
    if lock:
     # Wait for the actual resize event, then for its queued layout work.
     # set_viewport_size can resolve before Chromium delivers that event.
     width=390 if lock=="skip" else 320
     await pg.evaluate("""width=>{
       window.trainFoldTestSettled=false;
       const resized=()=>{
         if(innerWidth!==width)return;
         removeEventListener('resize',resized);
         requestAnimationFrame(()=>requestAnimationFrame(()=>{window.trainFoldTestSettled=true;}));
       };
       addEventListener('resize',resized);
     }""",width)
     await pg.set_viewport_size({'width':width,'height':670})
     await pg.wait_for_function("()=>window.trainFoldTestSettled")
    folded=await pg.evaluate(probe)
    if lock:
     if not guide: assert abs(folded['row']-pre_fold['row'])<=4,(lock,guide,pre_fold,folded)
     assert 0<=folded['row']<=560,(lock,guide,pre_fold,folded)
     if lock is True:
      assert folded['sticky'] and 0<=folded['sticky'][0]<folded['sticky'][1]<=670,(guide,folded)
      assert 'Dumbbell row · Set 1' in folded['sticky'][2] and 'Entered load: 35 lb' in folded['sticky'][2],folded
     else:
      await expect(pg.locator('#timer')).to_contain_text('Rest after Barbell bench press')
    if lock=='skip': await pg.locator('#timer [data-d=skip]').click()
    else: await pg.clock.fast_forward(saved['restEnd']-await pg.evaluate('Date.now()')+400)
    if lock is True: await pg.evaluate("()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));dispatchEvent(new Event('rw-health-resume'));}")
    if lock != "skip": await expect(pg.locator('#restCompletion')).to_contain_text('Rest is over')
    if lock == "skip": await expect(pg.locator("#timer")).to_have_count(0)
    b=await pg.evaluate(probe); ended=await pg.evaluate("()=>RWDB.get('kv','active')"); assert saved['exercises']==ended['exercises'] and a['label']==b['label'] and ended['restEnd']==0
    assert 'Dumbbell row' in b['label'] and 'Entered load: 35 lb' in b['label'],b
    assert await pg.locator('.tb-main [data-ei="1"][data-si="0"]').count()==1
    # Compare Skip with the already-folded viewport, not the larger inner screen.
    if lock == 'skip':
     assert abs(b['row']-folded['row'])<=4,(guide,folded,b)
    else:
     assert abs(b['row']-folded['row'])<100 and 0<=b['row']<=600,(lock,guide,folded,b)
    if lock is True:
     assert 0<=b['sticky'][0]<b['sticky'][1]<=670 and 'Entered load: 35 lb' in b['sticky'][2],b
    if lock is True and not guide:
     # The app may not force focus or replace the user's unfinished edit.
     field=pg.locator('#ex-second input[data-in="w"]').first
     await field.focus()
     await field.fill("37")
     await pg.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[1].sets[0].w==='37'")
     editing=await pg.evaluate("()=>RWDB.get('kv','active')")
     await pg.set_viewport_size({'width':760,'height':844})
     await pg.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
     await expect(field).to_be_focused()
     await expect(field).to_have_value("37")
     assert (await pg.evaluate("()=>RWDB.get('kv','active')"))["exercises"]==editing["exercises"]
    print(json.dumps({'lock':lock,'guide':guide,'before':a,'folded':folded,'after':b}))
    await c.close()
asyncio.run(main())
