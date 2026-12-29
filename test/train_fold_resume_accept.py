"""Exact set identity and viewport stability on Train across fold and timer transitions."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def later_cardio_identity(browser):
 c=await browser.new_context(viewport={'width':760,'height':844},is_mobile=True,has_touch=True,service_workers='block')
 await c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(BASE + "/") and r.request.method=='GET' else r.abort())
 pg=await c.new_page(); await pg.goto(BASE+"/#train")
 await pg.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
 await pg.evaluate("""async()=>{
   const state=__rw.state.S;
   Object.assign(state.settings,{sound:false,notify:false,vibrate:false,coachWakeEnabled:false,guideAutoStart:false,aiConsent:false});
   await RWDB.put('kv','state',state);
   await RWDB.put('kv','active',{id:'compact-clock',name:'Workout',start:Date.now()-2000,guidanceOff:true,exercises:[
     {uid:'lift',exId:'dumbbell-row',name:'Dumbbell row',kind:'strength',target:{sets:1,reps:'8',rest:90},sets:[{id:'lift-set',t:'n',done:false,w:'35',u:'lb',r:'8'}]},
     {uid:'bike',exId:'spin-bike',name:'Spin bike',kind:'cardio',target:{sets:1,reps:'5 min'},sets:[{id:'bike-set',t:'n',done:false}]}],swaps:[]});
 }""")
 await pg.reload()
 await pg.locator("#ex-bike").wait_for(); await pg.wait_for_timeout(400); await pg.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}"); await pg.locator('#ex-bike [data-act="startIntervals"]').click()
 await expect(pg.locator('#intervalTimer')).to_contain_text('Spin bike')
 await pg.set_viewport_size({'width':320,'height':670})
 sticky=pg.locator('#narrowTrainNext')
 await expect(sticky).to_be_visible()
 await expect(sticky).to_contain_text('Active cardio: Spin bike',timeout=2000)
 await expect(sticky).not_to_contain_text('35 lb')
 await expect(sticky).not_to_contain_text('Dumbbell row')
 await pg.clock.install()
 await pg.clock.fast_forward(62000)
 await pg.get_by_role('button',name='Finish cardio',exact=True).click()
 await expect(pg.locator('#intervalTimer')).to_have_count(0)
 await expect(sticky).to_contain_text('Next: Dumbbell row · Set 1')
 await expect(sticky).to_contain_text('Entered load: 35 lb')
 saved=await pg.evaluate("()=>RWDB.get('kv','active')")
 assert saved['exercises'][0]['sets']==[{'id':'lift-set','t':'n','done':False,'w':'35','u':'lb','r':'8'}],saved
 # Restored timer states never inherit the unrelated lifting row's load.
 for kind,label in (('phase','Warm-up timer'),('outdoor','Active outdoor run: Spin bike'),('unowned','Check active outdoor run in Train')):
  await pg.evaluate("""async kind=>{
    const workout=await RWDB.get('kv','active'), row=workout.exercises[1];
    row.sets[0].done=false;
    delete workout.phaseTimer; delete workout.outdoorRun;
    if(kind==='phase') workout.phaseTimer={version:1,phase:'warmup',target:60,elapsed:10,status:'paused',startedAt:null};
    else workout.outdoorRun={id:'fixture-run',exercise:kind==='outdoor'?row.uid:'old-bike-row',set:row.sets[0].id,unit:'km'};
    await RWDB.put('kv','active',workout);
  }""",kind)
  await pg.reload()
  await expect(sticky).to_contain_text(label)
  await expect(sticky).not_to_contain_text('35 lb')
 await c.close()

async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
  await later_cardio_identity(browser)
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
    guide_then_fold=guide and lock=="skip"
    async def position_at_row():
     if lock=="skip" and not guide:
      # The app captures the pre-fold anchor on scroll. A test-driven
      # scroll followed by two frames need not have delivered that event.
      await pg.evaluate("""()=>{
        const target=document.querySelector('#ex-second').getBoundingClientRect().top+scrollY-140;
        window.trainTestScrollDelivered=Math.abs(scrollY-target)<=1;
        if(window.trainTestScrollDelivered)return;
        const settled=()=>{
          removeEventListener('scroll',settled);
          window.trainTestScrollDelivered=true;
        };
        addEventListener('scroll',settled);
        window.scrollTo(0,target);
      }""")
      await pg.wait_for_function("()=>window.trainTestScrollDelivered")
     else:
      await pg.evaluate("()=>window.scrollTo(0,document.querySelector('#ex-second').getBoundingClientRect().top+scrollY-140)")
     await pg.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
    if guide_then_fold: await position_at_row()
    if guide:
     if guide_then_fold: await pg.evaluate("()=>document.querySelector('[data-act=guideStart]').click()")
     else: await pg.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await pg.get_by_role("button",name="Guided Coach options",exact=True).click()
     await pg.get_by_role("button",name="Start guided workout",exact=True).click()
     await expect(pg.locator("#guidedStatus")).to_contain_text("Guided Coach is ready")
    await pg.clock.install()
    if not guide_then_fold: await position_at_row()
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
     if not guide or guide_then_fold: assert abs(folded['row']-pre_fold['row'])<=4,(lock,guide,pre_fold,folded)
     assert 0<=folded['row']<=560,(lock,guide,pre_fold,folded)
     if lock is True:
      assert folded['sticky'] and 0<=folded['sticky'][0]<folded['sticky'][1]<=670,(guide,folded)
      assert 'Next: Dumbbell row · Set 1' in folded['sticky'][2] and 'Entered load: 35 lb' in folded['sticky'][2],folded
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
     await pg.evaluate("""()=>{window.trainAppScrollCalls=0;const original=window.scrollBy;
       window.scrollBy=(...args)=>{window.trainAppScrollCalls++;return original.apply(window,args);};}""")
     await pg.set_viewport_size({'width':760,'height':844})
     await pg.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
     await expect(field).to_be_focused()
     await expect(field).to_have_value("37")
     assert await pg.evaluate("()=>trainAppScrollCalls")==0
     # Returning to the top has no visible exercise anchor. A fold must not
     # guess a row in the post-fold viewport, or steal focus from the draft.
     await field.evaluate("el=>el.blur()")
     await pg.evaluate("()=>window.scrollTo(0,0)")
     await pg.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
     await pg.set_viewport_size({'width':320,'height':670})
     await pg.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
     assert await pg.evaluate("()=>scrollY===0&&trainAppScrollCalls===0")
     assert (await pg.evaluate("()=>RWDB.get('kv','active')"))["exercises"]==editing["exercises"]
    if guide_then_fold:
     # Hold the resize's pending frame, then deliver a newer genuine key
     # interaction. Releasing the old frame must not scroll the user.
     await pg.evaluate("""()=>{
       const real=window.requestAnimationFrame.bind(window), pending=[];
       const originalScroll=window.scrollBy.bind(window);
       window.trainStaleScrollCalls=0;
       window.scrollBy=(...args)=>{window.trainStaleScrollCalls++;return originalScroll(...args);};
       window.trainResizeHeld=false;
       addEventListener('resize',()=>{window.trainResizeHeld=pending.length>0;},{once:true});
       window.requestAnimationFrame=callback=>{pending.push(callback);return -pending.length;};
       window.releaseTrainFrames=()=>{
         window.requestAnimationFrame=real;
         for(const cb of pending)real(cb);
       };
     }""")
     await pg.set_viewport_size({'width':760,'height':844})
     await pg.wait_for_function("()=>window.trainResizeHeld",polling=50)
     await pg.keyboard.press("Shift")
     await pg.evaluate("()=>{releaseTrainFrames();return new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))}")
     assert await pg.evaluate("()=>trainStaleScrollCalls===0")
    if lock == 'skip' and not guide:
     # The compact identity must agree with what the actual dock action saves.
     await pg.locator('.tb-main [data-act="quickLog"]').tap()
     await expect(pg.get_by_role('heading',name='Dumbbell row · Set 1')).to_be_visible()
     await expect(pg.locator('#quickSet [name="weight"]')).to_have_value('35')
     await pg.locator('#quickSet [name="weight"]').fill('37')
     await pg.get_by_role('button',name='Complete set',exact=True).tap()
     await pg.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[1].sets[0].done")
     committed=await pg.evaluate("()=>RWDB.get('kv','active')")
     assert committed['exercises'][0]==ended['exercises'][0]
     assert committed['exercises'][2]==ended['exercises'][2]
     row=committed['exercises'][1]['sets'][0]
     assert row['id']=='second-set' and str(row['w'])=='37' and row['u']=='lb',row
     assert committed['restSource']['exercise']=='second' and committed['restSource']['set']=='second-set',committed
     await expect(pg.locator('#narrowTrainNext')).to_contain_text('Next: Barbell squat · Set 1')
     await expect(pg.locator('#narrowTrainNext')).to_contain_text('Entered load: 185 lb')
    print(json.dumps({'lock':lock,'guide':guide,'before':a,'folded':folded,'after':b}))
    await c.close()
asyncio.run(main())
