"""Actual mounted Coach structured cardio edits: synthetic provider, exact active state, no live requests."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE=os.environ.get('RW_BASE',os.environ.get('REPWRIGHT_TEST_URL','http://127.0.0.1:3187')).rstrip('/')
async def main():
 async with async_playwright() as p:
  b=await p.chromium.launch(executable_path=os.environ.get('REPWRIGHT_CHROMIUM'))
  ctx=await b.new_context(viewport={'width':390,'height':844},service_workers='block')
  calls=[]; ops=[{'op':'swap','from':'Spin bike — steady','to':'Spin bike — intervals','sets':8,'reps':'25 s hard','rest':35}]
  async def route(r):
   if not r.request.url.startswith(BASE+'/'): return await r.abort()
   if r.request.url.endswith('/api/health'): return await r.fulfill(json={'ok':True,'ai':True,'provider':'openai','passcode':False})
   if '/api/ai' in r.request.url:
    q=r.request.post_data_json
    if q.get('task')!='coach':return await r.fulfill(json={'text':'Fixture'})
    calls.append(q)
    return await r.fulfill(json={'text':'```beyondrep-tools\n'+json.dumps([{'tool':'workout_edit','scope':'today','operations':ops}])+'\n```'})
   return await r.continue_() if r.request.method=='GET' else await r.abort()
  await ctx.route('**/*',route)
  pg=await ctx.new_page();await pg.goto(BASE+'/#coach');await expect(pg.locator('#coachIn')).to_be_visible()
  await pg.evaluate('''async()=>{const s=await RWDB.get('kv','state')||__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',guideAutoStart:false});s.profile.equipment=['bk'];s.activeEquip='gym';await RWDB.put('kv','state',s);const now=Date.now();await RWDB.put('kv','active',{id:'interval-edit-fixture',start:now-60000,name:'Cardio',swaps:[],exercises:[{uid:'steady',exId:'spin-bike-steady',name:'Spin bike — steady',kind:'cardio',target:{sets:1,reps:'20 min',rest:0},sets:[{id:'s1',t:'n',done:false}]},{uid:'completed',exId:'brisk-walk-outdoors',name:'Brisk walk (outdoors)',kind:'cardio',target:{sets:1,reps:'5 min',rest:0},sets:[{id:'c1',t:'n',done:true,min:'5',at:now-1000}]}]});}''')
  await pg.reload();await expect(pg.locator('#coachIn')).to_be_visible()
  read=lambda:pg.evaluate("()=>RWDB.get('kv','active')")
  before=await read();await pg.locator('#coachIn').fill('Revise the cycling block into eight sustained surges with short recoveries for me');await pg.locator('#coachIn').press('Enter')
  await expect(pg.locator('[data-act=coachChangeConfirm]').last).to_be_visible(timeout=15000)
  assert await read()==before
  await pg.locator('[data-act=coachChangeConfirm]').last.click();await expect(pg.locator('[data-act=coachChangeUndo]').last).to_be_visible(timeout=15000)
  after=await read(); e=after['exercises'][0]; assert (e['exId'],len(e['sets']),e['target']['reps'],e['target']['rest'])==('spin-bike-intervals',8,'25 s hard',35),e
  assert before['exercises'][1]==after['exercises'][1]
  ops[:]=[{'op':'prescribe','exercise':'Spin bike — intervals','sets':9,'reps':'26 s hard','rest':34}]
  await pg.locator('#coachIn').fill('Adjust the surges to the nine-round timing instead');await pg.locator('#coachIn').press('Enter');await expect(pg.locator('[data-act=coachChangeConfirm]').last).to_be_visible(timeout=15000);assert await read()==after
  await pg.locator('[data-act=coachChangeConfirm]').last.click();await pg.wait_for_function("async()=>{const e=(await RWDB.get('kv','active')).exercises[0];return e.sets.length===9&&e.target.reps==='26 s hard'&&e.target.rest===34}")
  assert (await read())['exercises'][1]==before['exercises'][1]
  await pg.locator('[data-act=coachChangeUndo]').last.click();await pg.wait_for_function("async old=>JSON.stringify((await RWDB.get('kv','active')).exercises)===JSON.stringify(old)",arg=after['exercises']);print('PASS exact in-place prescription and Undo')
  # Undo the first swap instead of relying on a consumed historical undo card.
  ops[:]=[{'op':'swap','from':'Spin bike — intervals','to':'Spin bike — steady','minutes':20}]
  await pg.locator('#coachIn').fill('Put steady pedaling in place of the surges once more');await pg.locator('#coachIn').press('Enter');await expect(pg.locator('[data-act=coachChangeConfirm]').last).to_be_visible(timeout=15000)
  await pg.locator('[data-act=coachChangeConfirm]').last.click();await pg.wait_for_function("async()=>{const e=(await RWDB.get('kv','active')).exercises[0];return e.exId==='spin-bike-steady'&&e.sets.length===1&&e.target.reps==='20 min'&&e.target.rest===0}")
  stable=await read();assert stable['exercises'][1]==before['exercises'][1];print('PASS exact reverse swap to one steady block')
  print('PASS exact swaps, completed neighbor and Undo')
  ops[:]=[{'op':'add','exercise':'Spin bike — intervals','sets':4,'reps':'20 s hard','rest':40,'count':1}]
  await pg.locator('#coachIn').fill('Finish me off with something a little more challenging');await pg.locator('#coachIn').press('Enter');await expect(pg.locator('[data-act=coachChangeConfirm]').last).to_be_visible(timeout=15000);assert await read()==stable
  await pg.locator('[data-act=coachChangeConfirm]').last.click();await pg.wait_for_function("async()=>{const a=await RWDB.get('kv','active'),e=a.exercises.at(-1);return a.exercises.length===3&&e.exId==='spin-bike-intervals'&&e.sets.length===4&&e.target.reps==='20 s hard'&&e.target.rest===40}")
  assert (await read())['exercises'][:2]==stable['exercises'];await pg.locator('[data-act=coachChangeUndo]').last.click();await pg.wait_for_function("async old=>JSON.stringify((await RWDB.get('kv','active')).exercises)===JSON.stringify(old)",arg=stable['exercises']);print('PASS add exactly one four-round block, Undo')
  ops[:]=[{'op':'add','exercise':'Spin bike — steady','minutes':15},{'op':'add','exercise':'Spin bike — intervals','sets':3,'reps':'20 s hard','rest':40,'count':7}]
  stable=await read();n=len(calls);await pg.locator('#coachIn').fill('Finish me off with the revised combination we discussed');await pg.locator('#coachIn').press('Enter');await pg.wait_for_timeout(1800);assert len(calls)>n,'structured mock must be invoked'
  assert await read()==stable,await read();assert await pg.locator('[data-act=coachChangeConfirm]').count()==0;print('PASS invalid count refused without fallback')
  # An active or paused interval cannot be edited by a model proposal; preserve exact clock and rows.
  await pg.evaluate('''async()=>{const w=await RWDB.get('kv','active'),e=w.exercises[0];w.interval={clockId:'bound-clock',work:1200,recovery:0,steady:true,exercise:e.uid,exId:e.exId,sets:e.sets.map(z=>z.id),index:0,phase:'work',end:Date.now()+1200000,pausedMs:600000};await RWDB.put('kv','active',w);}''')
  await pg.reload();await expect(pg.locator('#coachIn')).to_be_visible();clocked=await read();assert clocked.get('interval',{}).get('clockId')=='bound-clock'
  ops[:]=[{'op':'swap','from':'Spin bike — steady','to':'Spin bike — intervals','sets':5,'reps':'20 s hard','rest':40}]
  n=len(calls);await pg.locator('#coachIn').fill('Reconsider my remaining routine with our alternative in mind');await pg.locator('#coachIn').press('Enter');await pg.wait_for_timeout(1600);assert len(calls)>n,'structured mock must be invoked'
  assert await read()==clocked;assert await pg.locator('[data-act=coachChangeConfirm]').count()==0;print('PASS exact active clock and rows unchanged')
  await ctx.close();await b.close()
asyncio.run(main())
