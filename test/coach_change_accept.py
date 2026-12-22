"""Coach changes workouts, history and plans conversationally: understand → propose → confirm → save → verify → undo.
Synthetic records, mocked AI, simulated voice (the same entry point live and guided voice use), paid providers blocked.
Numbers in comments refer to the private directive's acceptance list."""
import asyncio, copy, json, os, re, sys
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const day = 864e5, now = new Date(), dow = now.getDay();
  const it = (exId, ex, kind, sets, reps, load = '', rest = 120) => ({exId, ex, kind, sets, reps, rest, load});
  const days = [0,1,2,3,4].map(k => (dow + k) % 7);
  await RWDB.put('programs', 'cp', {id:'cp', name:'Strength 5-day', weeksTotal:8, blocks:[{name:'Build', weeks:[1,2,3,4,5,6,7,8], days:[
    {dow:days[0], name:'Lower A', items:[it('back-squat','Back squat','main',3,'5','275 lb',180), it('leg-press-standard-stance','Leg press — standard stance','acc',3,'6','350 lb'), it('lying-leg-curl','Lying leg curl','acc',4,'10','',60)]},
    {dow:days[3], name:'Upper A', items:[it('barbell-bench-press','Barbell bench press','main',3,'6','',180), it('barbell-bent-over-row','Barbell bent-over row','acc',4,'8'), it('dumbbell-lateral-raise','Dumbbell lateral raise','acc',4,'12','',60)]},
    {dow:days[2], name:'Conditioning', items:[it('treadmill-run','Treadmill run','cardio',1,'30 min','',0)]},
    {dow:days[1], name:'Lower B', items:[it('back-squat','Back squat','main',4,'3','',180)]},
    {dow:days[4], name:'Upper B', items:[it('standing-overhead-press-barbell','Overhead press','main',4,'5','',180)]}]}]});
  const at = (daysAgo, h = 18) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(h, 0, 0, 0); return d.getTime(); };
  const bench = (id, daysAgo, w, note) => ({id, source:'repwright', name:'Upper A', start:at(daysAgo), end:at(daysAgo) + 3600e3, volumeLb:w * 24, programId:'cp', prs:[],
    exercises:[{uid:'b' + id, exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', target:{sets:3, reps:'6-8'},
      feedback:note ? {note} : undefined, sets:[1,2,3].map(k => ({id:id + k, t:'n', w:String(w), u:'lb', r:'8', rpe:'7', done:true}))},
      {uid:'c' + id, exId:'treadmill-run', name:'Treadmill run', kind:'cardio', target:{sets:1, reps:'20 min'}, sets:[{id:id + 'c', t:'n', min:'20', dist:'2.8 mi', done:true}]}]});
  await RWDB.put('sessions', 'y', bench('y', 1, 205, 'That was easy'));
  await RWDB.put('sessions', 'o', bench('o', 4, 200, 'I could have done three more reps'));
  await RWDB.put('sessions', 'u', bench('u', 9, 195, null));
  await RWDB.put('sessions', 'e', bench('e', 6, 200, 'Felt light, had more in the tank'));
  const st = (await RWDB.get('kv', 'state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const monday = new Date(); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  Object.assign(st, {imported:true, activeProgramId:'cp', startDate:new Date(monday - monday.getTimezoneOffset() * 60000).toISOString().slice(0, 10), welcomeDismissed:true});
  st.settings.aiConsent = true; st.settings.aiConsentProvider = 'openai'; st.settings.coachAutoApply = false;
  st.profile = {...(st.profile || {}), goals:['strength'], equipment:['bb','rk','bn','db','lp','mc','cb','tm']};
  await RWDB.put('kv', 'state', st);
  await RWDB.put('kv', 'gymProfiles', [{id:'home', label:'Home', equipment:['db','bn','lp']}, {id:'big', label:'Big Gym', equipment:['bb','rk','bn','db','lp','mc','cb']}]);
}"""
ACTIVE = """async () => {
  const s = n => Array.from({length:n}, (_, i) => ({id:'a' + i + Math.random().toString(36).slice(2,6), t:'n', w:'', u:'lb', r:'', rpe:'', min:'', dist:'', done:false}));
  const bench = {uid:'xb', exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', role:'main', target:{sets:4, reps:'6', rest:180}, sets:s(4)};
  bench.sets[0] = {...bench.sets[0], w:'185', r:'6', done:true, at:Date.now() - 600e3};
  const row = {uid:'xr', exId:'barbell-bent-over-row', name:'Barbell bent-over row', kind:'strength', role:'', target:{sets:4, reps:'8', rest:120}, sets:s(4)};
  const raise = {uid:'xl', exId:'dumbbell-lateral-raise', name:'Dumbbell lateral raise', kind:'strength', role:'', target:{sets:4, reps:'12', rest:60}, sets:s(4)};
  const press = {uid:'xp', exId:'leg-press-standard-stance', name:'Leg press — standard stance', kind:'strength', role:'', target:{sets:3, reps:'6', rest:120},
    sets:s(3).map(z => ({...z, w:'350', r:'6'}))};
  await RWDB.put('kv', 'active', {id:'act', name:'Upper A', programId:'cp', start:Date.now() - 900e3, swaps:[], exercises:[bench, row, raise, press]});
}"""

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def never_planned_library_swap(browser):
    """Typed Coach accepts an exact unplanned library movement, checks gear, then durably scopes and undoes."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block",timezone_id="UTC")
    provider=[]
    async def offline(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            provider.append(r.request.url);return await r.abort()
        if "/api/health" in r.request.url:
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        if "/api/" in r.request.url:
            provider.append(r.request.url);return await r.abort()
        await r.continue_()
    await ctx.route("**/*",offline)
    page=await ctx.new_page()
    await page.clock.install(time=datetime(2026,12,20,17,0,tzinfo=timezone.utc))
    errors=[];page.on("pageerror",lambda error:errors.append(str(error)))
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate(SEED)
    await page.evaluate("""async()=>{
      const s=await RWDB.get('kv','state');
      Object.assign(s.settings,{aiConsent:false,guideAutoStart:false});
      s.profile.equipment=['bb','rk','bn','db'];s.profile.limits=[];
      await RWDB.put('kv','state',s);
    }""")
    await page.reload();await expect(field).to_be_visible()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('programs','cp'),RWDB.all('sessions'),RWDB.get('kv','active')])")
    replies=page.locator("#chat .msg.a")
    async def say(request):
        prior=await replies.count()
        await field.fill(request)
        await page.locator("#coachForm button.pri").click()
        answer=replies.nth(prior);await expect(answer).to_be_visible()
        return answer
    request="Replace Back squat with Hack squat (machine) today only"
    before=await read()
    assert not any(x["exId"]=="hack-squat-machine" for b in before[0]["blocks"] for d in b["days"] for x in d["items"])
    denied=await say(request)
    await expect(denied).to_contain_text("doesn’t fit the saved equipment")
    await expect(page.locator("[data-act=coachChangeConfirm]")).to_have_count(0)
    assert await read()==before
    await page.evaluate("""async()=>{
      const s=await RWDB.get('kv','state');s.profile.equipment=['bb','rk','bn','db','lp','mc','tm'];
      await RWDB.put('kv','state',s);
    }""")
    await page.reload();await expect(field).to_be_visible()
    review=await say(request)
    await expect(review).to_contain_text("Hack squat (machine)")
    await expect(review).to_contain_text("Today’s planned workout only",ignore_case=True)
    assert await read()==before
    await page.locator("[data-act=coachChangeConfirm]").click()
    undo=page.locator("[data-act=coachChangeUndo]")
    await expect(undo).to_be_visible()
    await page.reload();await expect(undo).to_be_visible()
    after=await read()
    def by_week_day(plan):
        return {(week,day["dow"]):day for block in plan["blocks"] for week in block["weeks"] for day in block["days"]}
    original_days=by_week_day(before[0]);saved_days=by_week_day(after[0])
    assert saved_days.keys()==original_days.keys()
    changed=[key for key in saved_days if saved_days[key]!=original_days[key]]
    assert len(changed)==1 and saved_days[changed[0]]["name"]=="Lower A",changed
    old=original_days[changed[0]];new=saved_days[changed[0]]
    assert new["items"][1:]==old["items"][1:] and new["items"][0]["exId"]=="hack-squat-machine"
    assert new["items"][0]["load"]=="" and new["items"][0]["sets"]==old["items"][0]["sets"]
    assert after[1:]==before[1:],"completed History and active workout stayed exact"
    await undo.click();await expect(undo).to_have_count(0)
    restored=await read()
    assert restored[0]["blocks"]==before[0]["blocks"] and restored[1:]==before[1:]
    await page.reload();await expect(field).to_be_visible()
    assert (await read())[0]["blocks"]==before[0]["blocks"]
    check(not provider and not errors,f"typed new-library swap saved across reload, Undo is exact, no AI ({provider}, {errors})")
    await ctx.close()

async def exact_feedback_reserve_hold(browser):
    """Mounted local Coach loads verified History but never applies the proposal."""
    for low in (False, True):
        ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
        requests=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
                requests.append((r.request.method,r.request.url));return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
            if "/api/" in r.request.url:
                requests.append((r.request.method,r.request.url));return await r.abort()
            await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        await page.goto(BASE+"/#coach")
        field=page.locator("#coachIn")
        await expect(field).to_be_visible()
        await page.evaluate("""async low=>{
          const now=new Date(), start=new Date(now), future=new Date(now);
          start.setDate(start.getDate()-7);future.setDate(future.getDate()+2);
          const ymd=d=>new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
          const state=window.__rw.state.S;
          Object.assign(state,{activeProgramId:'rir-plan',startDate:ymd(start),pause:false,welcomeDismissed:true});
          Object.assign(state.settings,{coachAutoApply:false,aiConsent:false,guideAutoStart:false});
          state.profile={...state.profile,equipment:['bb','rk','bn','db']};
          await RWDB.put('kv','state',state);
          const exId='barbell-bench-press', name='Barbell bench press';
          await RWDB.put('programs','rir-plan',{id:'rir-plan', name:'RIR Plan',weeksTotal:4,
            blocks:[{name:'Build',weeks:[1,2,3,4],days:[{dow:future.getDay(),name:'Upper',
              items:[{exId,ex:name,kind:'main',sets:3,reps:'6-8',load:'135 lb',rest:120}]}]}]});
          for(const offset of [1,5]){
            const id='rir-log-'+offset, at=+now-offset*864e5;
            await RWDB.put('sessions',id,{id,programId:'rir-plan',start:at,end:at+1800e3,name:'Upper',
              setCount:3,volumeLb:3240,prs:[],exercises:[{uid:id+'-bench',exId,name,kind:'strength',
                target:{sets:3,reps:'6-8'},feedback:{effort:'easy',note:'It felt easy.',stoppedEarly:false},
                sets:[1,2,3].map(n=>({id:id+'-'+n,t:'n',w:'135',u:'lb',r:'8',done:true,at:at+n*120000,
                  ...(low&&n===3?{rir:0}:{})}))}]});
          }
        }""",low)
        await page.reload()
        read=lambda:page.evaluate("()=>Promise.all([RWDB.get('programs','rir-plan'),RWDB.all('sessions'),RWDB.get('kv','active')])")
        before=await read()
        replies=page.locator("#chat .msg.a")
        previous=await replies.count()
        await field.fill("Review my notes and make adjustments.")
        await field.press("Enter")
        answer=replies.nth(previous)
        if low:
            await expect(answer).to_contain_text("fewer than three reps in reserve")
            await expect(answer.locator("[data-act=coachChangeConfirm]")).to_have_count(0)
        else:
            await expect(answer).to_contain_text("140 lb")
            await expect(answer.locator("[data-act=coachChangeConfirm]")).to_be_visible()
        check(await read()==before and not requests,"local feedback preview/hold leaves plan, History and active records exact without provider")
        await ctx.close()

async def stale_gym_switch(browser):
    """A gym preview cannot erase a set completed after it opened."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    posts=[]
    async def no_provider(r):
        if not r.request.url.startswith(BASE+"/"):
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        if r.request.method!="GET":
            posts.append(r.request.url)
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",no_provider)
    writer=await ctx.new_page()
    await writer.route("**/passive-gym-writer",lambda r:r.fulfill(content_type="text/html",body='<script src="/db.js"></script>'))
    await writer.goto(BASE+"/passive-gym-writer")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate(SEED)
    await page.reload()
    pending=page.locator("[data-act=coachChangeConfirm]")
    reply=page.locator("#chat .msg.a").last
    read=lambda:page.evaluate("""()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','gymProfiles'),
        RWDB.all('programs'),RWDB.all('sessions')])""")

    async def say():
        await field.fill("I'm at Big Gym today")
        await field.press("Enter")
        await expect(pending.last).to_be_visible()
        await expect(reply).to_contain_text("Use Big Gym for this workout")

    for mode in ("new-set","new-workout","new-cap","readback-undo"):
        await page.evaluate("""async mode=>{
          const row=(id,done=false)=>({id,t:'n',done,w:done?'160':'',r:done?'6':'',u:'lb',...(done?{at:Date.now()-10000}:{})});
          const exercise={uid:'press',exId:'leg-press-standard-stance',name:'Leg press — standard stance',kind:'strength',
            target:{sets:3,reps:'6',rest:120},sets:[row('existing',true),row('target'),row('untouched')]};
          await RWDB.put('kv','active',{id:'preview-'+mode,name:'Exact gym switch',programId:'cp',
            start:Date.now()-180000,swaps:[],equipmentToday:{version:1,gym:{id:'home',label:'Home'},available:['lp']},
            exercises:[exercise]});
          const gyms=await RWDB.get('kv','gymProfiles');
          gyms.find(g=>g.id==='big').loadLimits=[{exerciseId:'leg-press-standard-stance',basis:'',weight:250,unit:'lb'}];
          await RWDB.put('kv','gymProfiles',gyms);
        }""",mode)
        await page.reload()
        before=await read()
        await say()
        await expect(reply).to_contain_text("250 lb")
        assert await read()==before, "preview must not change any stored workouts or gym data"

        await field.evaluate("field=>field.blur()")
        if mode=="readback-undo":
            replies=page.locator("#chat .msg.a")
            review_index=(await replies.count())-1
            # Leave the real CAS untouched. Hold only its first post-commit
            # readback; a passive tab then installs and announces newer data.
            await page.evaluate("""()=>{
              const cas=RWDB.compareAndPutActive, get=RWDB.get;
              let armed=false;
              RWDB.compareAndPutActive=async(...args)=>{
                const saved=await cas(...args);
                if(saved&&typeof args[2]?.expectedGymProfiles==='string'){
                  RWDB.compareAndPutActive=cas;
                  window.committedGymReview=args[1];
                  armed=true;
                }
                return saved;
              };
              RWDB.get=async(store,key)=>{
                if(armed&&store==='kv'&&key==='active'){
                  armed=false;
                  RWDB.get=get;
                  await new Promise(resolve=>{window.continueGymReadback=resolve;});
                }
                return get(store,key);
              };
            }""")
            await pending.last.click()
            await page.wait_for_function("()=>!!window.continueGymReadback")
            committed=await writer.evaluate("()=>RWDB.get('kv','active')")
            assert committed==await page.evaluate("()=>window.committedGymReview")
            assert committed["equipmentToday"]["gym"]["id"]=="big"
            await writer.evaluate("""async()=>{
              const active=await RWDB.get('kv','active');
              active.id='newer-than-verified-gym';
              active.name='New workout during readback';
              active.exercises[0].sets[1]={id:'newer-set',t:'n',done:true,w:'190',r:'8',u:'lb',at:Date.now()};
              await RWDB.put('kv','active',active);
            }""")
            await page.wait_for_function("()=>window.__rw.state.ACTIVE?.id==='newer-than-verified-gym'")
            newer=await read()
            await page.evaluate("()=>continueGymReadback()")
            await expect(replies.nth(review_index+1)).to_contain_text("I couldn’t verify that exact workout adjustment. Check Train before trying again; Undo wasn’t offered.")
            assert await read()==newer
            assert newer[1:]==before[1:]
            card=replies.nth(review_index)
            await expect(card).to_contain_text("Save not verified")
            await expect(card.locator("[data-act=coachChangeUndo], [data-act=coachChangeConfirm]")).to_have_count(0)
            continue
        await writer.evaluate("""async mode=>{
          if(mode==='new-cap'){
            const gyms=await RWDB.get('kv','gymProfiles');
            gyms.find(g=>g.id==='big').loadLimits[0].weight=225;
            await RWDB.put('kv','gymProfiles',gyms);
            return;
          }
          const active=await RWDB.get('kv','active');
          if(mode==='new-workout'){
            active.id='replacement-active';
            active.name='Replacement workout';
            active.exercises[0].sets[1].id='replacement-set';
          }else{
            const at=Date.now();
            Object.assign(active.exercises[0].sets[1],{done:true,w:'180',r:'7',at,
              feedback:{note:'Distinct completed set',effort:'right',stoppedEarly:false}});
            Object.assign(active,{restEnd:at+120000,restFor:active.exercises[0].name,
              restSource:{exercise:'press',set:'target',at}});
          }
          await RWDB.put('kv','active',active);
        }""",mode)
        if mode=="new-set":
            await page.wait_for_function("()=>window.__rw.state.ACTIVE.exercises[0].sets[1].done")
        elif mode=="new-workout":
            await page.wait_for_function("()=>window.__rw.state.ACTIVE.id==='replacement-active'")
        newer=await read()
        replies=page.locator("#chat .msg.a")
        receipt_index=await replies.count()
        await pending.last.click()
        await expect(replies.nth(receipt_index)).to_contain_text("Nothing was saved because the records changed.")
        assert await read()==newer, "stale approval must leave completed work, the newer workout, gym profiles, plans and History exactly intact"

        if mode=="new-cap":
            # The generic stale-review handler proposes the newly saved cap.
            # Nothing is applied until the athlete expressly accepts again.
            await expect(reply).to_contain_text("225 lb")
            await expect(pending.last).to_be_visible()
            assert await read()==newer
            await pending.last.click()
            await expect(reply).to_contain_text("Set up for Big Gym")
            after=await read()
            assert after[1:]==newer[1:]
            new_active=after[0]
            assert new_active["equipmentToday"]["gym"]["id"]=="big"
            assert new_active["exercises"][0]["workoutLoadLimit"]=={"weight":225,"unit":"lb","fromGym":"Big Gym"}
            assert new_active["exercises"][0]["sets"][0]==newer[0]["exercises"][0]["sets"][0]
    await atomic_cap_scope(page,writer,read)
    await explicit_cap_scope(page,read)
    assert not posts and not errors,(posts,errors)
    await ctx.close()

async def atomic_cap_scope(page,writer,read):
    """A reviewed cap and its Undo are all-or-nothing across workout and saved gym."""
    field=page.locator("#coachIn")
    replies=page.locator("#chat .msg.a")
    confirm=page.locator("[data-act=coachChangeConfirm]")
    ask="Coach, my home leg press only goes up to 250 pounds. Adjust my workout."

    async def review_cap():
        await field.fill(ask)
        await field.press("Enter")
        await expect(replies.last).to_contain_text("This workout and this gym")
        await expect(replies.last).to_contain_text("250 lb")
        await expect(confirm.last).to_be_visible()
        return replies.nth((await replies.count())-1)

    async def approval():
        idx=await replies.count()
        await confirm.last.click()
        return replies.nth(idx)

    for mode in ("normal","active-changed","gym-at-commit","undo-gym-changed","undo-ack-lost"):
        await page.evaluate("""async mode=>{
          const now=Date.now();
          const set=(id,w,done=false)=>({id,t:'n',w:String(w),u:'lb',r:'6',done,...(done?{at:now-25000}:{})});
          const exercises=[{uid:'limit-ex',exId:'leg-press-standard-stance',name:'Leg press — standard stance',
            kind:'strength',target:{sets:3,reps:'6',load:'350 lb',rest:120},
            sets:[set('completed',275,true),set('pending-a',350),set('pending-b',350)]}];
          await RWDB.put('kv','active',{id:'cap-'+mode,name:'Atomic cap scope',programId:'cp',
            start:now-120000,swaps:[],equipmentToday:{version:1,gym:{id:'home',label:'Home'},available:['lp']},exercises});
          const gyms=RWNamedGyms.normalize(await RWDB.get('kv','gymProfiles'),Object.keys(RW.EQUIP));
          const home=gyms.find(row=>row.id==='home');
          home.loadLimits=[{exerciseId:'leg-press-standard-stance',basis:'',weight:300,unit:'lb'}];
          await RWDB.put('kv','gymProfiles',gyms);
        }""",mode)
        await page.reload()
        before=await read()
        card=await review_cap()
        assert await read()==before
        await field.evaluate("field=>field.blur()")
        if mode=="active-changed":
            await writer.evaluate("""async()=>{
              const active=await RWDB.get('kv','active');
              Object.assign(active.exercises[0].sets[1],{done:true,w:'320',r:'7',at:Date.now()});
              await RWDB.put('kv','active',active);
            }""")
            await page.wait_for_function("()=>window.__rw.state.ACTIVE?.exercises[0].sets[1].done")
            competing=await read()
            await expect(await approval()).to_contain_text("Nothing was saved")
            assert await read()==competing
            await expect(card.locator("[data-act=coachChangeUndo]")).to_have_count(0)
            continue

        if mode=="gym-at-commit":
            # This edit lands after the application's preview/preflight but
            # before its real commit method. In the old two-write path a stale
            # gym preset could refuse while the active workout still changed.
            await page.evaluate("""()=>{
              window.capCompeting=null;
              for(const key of ['compareAndPutActive','compareAndPutActiveAndGyms']){
                const save=RWDB[key];
                if(typeof save!=='function')continue;
                RWDB[key]=async(...args)=>{
                  RWDB[key]=save;
                  if(!window.capCompeting){
                    const rows=await RWDB.get('kv','gymProfiles');
                    rows.find(row=>row.id==='home').loadLimits[0].weight=285;
                    await RWDB.put('kv','gymProfiles',rows);
                    window.capCompeting=rows;
                  }
                  return save(...args);
                };
              }
            }""")
            race_reply=await approval()
            await expect(race_reply).to_be_visible()
            competing_gyms=await page.evaluate("()=>capCompeting")
            assert competing_gyms, "the competing cap must actually save inside the commit window"
            assert await read()==[before[0],competing_gyms,*before[2:]], "a conflicting gym preset must also reject the workout write"
            await expect(race_reply).to_contain_text("Nothing was saved")
            await expect(card.locator("[data-act=coachChangeUndo]")).to_have_count(0)
            # A new deliberate confirmation may use the refreshed proposal.
            await expect(confirm.last).to_be_visible()
            await expect(replies.last).to_contain_text("This workout and this gym")
            card=replies.nth((await replies.count())-1)
            before=await read()

        await expect(await approval()).to_contain_text("Today’s")
        applied=await read()
        assert applied[2:]==before[2:]
        assert applied[0]["exercises"][0]["sets"][0]==before[0]["exercises"][0]["sets"][0]
        limited=[e for e in applied[0]["exercises"] if (e.get("workoutLoadLimit") or {}).get("weight")==250]
        assert limited and all(float(s["w"])<=250 for e in limited for s in e["sets"] if not s.get("done"))
        saved_home=next(row for row in applied[1] if row["id"]=="home")
        assert saved_home["loadLimits"]==[{"exerciseId":"leg-press-standard-stance","basis":"","weight":250,"unit":"lb"}]
        assert [row for row in applied[1] if row["id"]!="home"]==[row for row in before[1] if row["id"]!="home"]
        if mode=="undo-gym-changed":
            await writer.evaluate("""async()=>{
              const gyms=await RWDB.get('kv','gymProfiles');
              gyms.find(row=>row.id==='home').loadLimits[0].weight=230;
              await RWDB.put('kv','gymProfiles',gyms);
            }""")
            applied_after_competition=await read()
            assert applied_after_competition[0]==applied[0]
        if mode=="undo-ack-lost":
            # The synthetic fault loses only the acknowledgment, after the
            # real all-or-nothing transaction successfully restores both rows.
            await page.evaluate("""()=>{
              const save=RWDB.compareAndPutActiveAndGyms;
              window.capUndoTransaction={attempted:0,committed:0};
              RWDB.compareAndPutActiveAndGyms=async(...args)=>{
                capUndoTransaction.attempted++;
                const saved=await save(...args);
                if(saved){
                  capUndoTransaction.committed++;
                  throw Error('synthetic lost dual Undo acknowledgment');
                }
                return saved;
              };
            }""")
        before_undo_reply=await replies.count()
        await card.locator("[data-act=coachChangeUndo]").click()
        undo_receipt=replies.nth(before_undo_reply)
        if mode=="undo-ack-lost":
            await expect(undo_receipt).to_contain_text("I couldn’t verify the Undo")
            await expect(undo_receipt).not_to_contain_text("Nothing was undone")
            await expect(card.locator("[data-act=coachChangeUndo], [data-act=coachChangeConfirm]")).to_have_count(0)
            assert await page.evaluate("()=>capUndoTransaction")=={"attempted":1,"committed":1}
            assert await read()==before, "the synthetic acknowledgment loss follows one exact committed Undo"
        elif mode=="undo-gym-changed":
            await expect(undo_receipt).to_contain_text("Neither change was undone.")
            assert await read()==applied_after_competition
        else:
            await expect(undo_receipt).to_be_visible()
            assert await read()==before, "Undo must restore both exact workout and prior remembered gym cap"
            await expect(undo_receipt).to_contain_text("Undid the workout adjustment and the saved gym limit together.")

async def explicit_cap_scope(page,read):
    """An explicit local scope writes only its reviewed store, with exact Undo."""
    await page.evaluate("""async()=>{
      const now=Date.now();
      const actual={id:'done',t:'n',w:'275',u:'lb',r:'6',done:true,at:now-25000};
      const plan=(id)=>({id,t:'n',w:'350',u:'lb',r:'6',done:false});
      await RWDB.put('kv','active',{id:'explicit-cap-bounds',programId:'cp',start:now-120000,
        name:'Explicit cap boundaries',swaps:[],equipmentToday:{version:1,gym:{id:'home',label:'Home'},available:['lp','db']},
        exercises:[{uid:'working-leg',exId:'leg-press-standard-stance',name:'Leg press — standard stance',
          kind:'strength',target:{sets:3,reps:'6',load:'350 lb',rest:120},sets:[actual,plan('pending-a'),plan('pending-b')]},
          {uid:'separate-lift',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:1,reps:'10',rest:30},
            sets:[{id:'curl',t:'n',w:'25',u:'lb',r:'10',done:false}]}]});
      const gyms=RWNamedGyms.normalize(await RWDB.get('kv','gymProfiles'),Object.keys(RW.EQUIP));
      gyms.find(g=>g.id==='home').loadLimits=[{exerciseId:'leg-press-standard-stance',basis:'',weight:300,unit:'lb'}];
      await RWDB.put('kv','gymProfiles',gyms);
    }""")
    await page.reload()
    field=page.locator("#coachIn")
    replies=page.locator("#chat .msg.a")
    await expect(field).to_be_visible()
    before=await read()
    claim="My home leg press only goes up to 250 pounds; "
    async def say(words):
        idx=await replies.count()
        await field.fill(claim+words)
        await field.press("Enter")
        return replies.nth(idx)
    async def approve_and_read(card):
        action=card.get_by_role("button",name="Make this change",exact=True)
        await expect(action).to_be_visible()
        assert await read()==before
        await action.click()
        await expect(card.get_by_role("button",name="Undo",exact=True)).to_be_visible()
        return await read()
    async def undo(card):
        await card.get_by_role("button",name="Undo",exact=True).click()
        await expect(card.get_by_role("button",name="Undo",exact=True)).to_have_count(0)
        assert await read()==before

    today=await say("adjust this workout only, don’t save it to the gym")
    await expect(today).to_contain_text("250 lb")
    await expect(today).to_contain_text("This workout only")
    await expect(today).to_contain_text("Your saved gym limit and plan stay unchanged")
    changed=await approve_and_read(today)
    assert changed[1:]==before[1:], "current-only writes neither raw gyms, plans nor History"
    assert changed[0]["exercises"][0]["sets"][0]==before[0]["exercises"][0]["sets"][0]
    lifts=changed[0]["exercises"]
    assert lifts[-1]==before[0]["exercises"][-1] and len(lifts) in (2,3)
    if len(lifts)==3:
        assert lifts[1].get("planned")=="leg-press-standard-stance", "only the intended movement can get a same-machine variant"
    pending=[row for scoped_lift in lifts[:-1] for row in scoped_lift["sets"] if not row.get("done")]
    if len(lifts)==3 and lifts[1].get("sides"):
        assert len(pending)==4 and len({row.get("side") for row in pending})==2 and all(
            sum(other.get("side")==row.get("side") for other in pending)==2 for row in pending),pending
    else:
        assert len(pending)==2,pending
    assert all(0<float(row["w"])<=250 for row in pending),pending
    await undo(today)

    slower=await say("use slower reps for this workout only")
    for text in ("This workout only","You chose","250 lb","3-second lowering"):
        await expect(slower).to_contain_text(text)
    changed=await approve_and_read(slower)
    lift,other=changed[0]["exercises"]
    original=before[0]["exercises"][0]
    assert (lift["uid"],lift["exId"])==(original["uid"],"leg-press-standard-stance")
    assert lift["target"]["load"]=="250 lb"
    assert other==before[0]["exercises"][1] and changed[1:]==before[1:]
    assert lift["sets"][0]==original["sets"][0], "slower reps do not rewrite the completed 275 lb set"
    assert [row["id"] for row in lift["sets"]]==[row["id"] for row in original["sets"]]
    assert all(row["w"]=="250" and not row.get("done") for row in lift["sets"][1:])
    assert "3-second lowering" in lift["target"]["note"],lift
    await undo(slower)

    future=await say("remember the limit at Home for future workouts only")
    await expect(future).to_contain_text("250 lb")
    await expect(future).to_contain_text("Future workouts at Home only")
    await expect(future).to_contain_text("300 lb")
    saved=await approve_and_read(future)
    assert saved[0]==before[0] and saved[2:]==before[2:], "future-only writes neither the active workout, plans nor History"
    home=next(row for row in saved[1] if row["id"]=="home")
    assert home["loadLimits"]==[{"exerciseId":"leg-press-standard-stance","basis":"","weight":250,"unit":"lb"}]
    assert [row for row in saved[1] if row["id"]!="home"]==[row for row in before[1] if row["id"]!="home"]
    await undo(future)

    pending_card=await say("adjust this workout only")
    await expect(pending_card.get_by_role("button",name="Make this change",exact=True)).to_be_visible()
    conflict=await say("adjust this workout only and remember the limit at Home for future workouts only")
    await expect(conflict.locator("[data-act=coachChangeConfirm]")).to_have_count(0)
    await expect(conflict).to_contain_text("Nothing changed")
    last=await replies.count()
    await field.fill("yes")
    await field.press("Enter")
    await expect(replies.nth(last)).to_be_visible()
    assert await read()==before, "even a bare yes after contradictory scope cannot apply a previous review"
    cancel_reply=await replies.count()
    await pending_card.get_by_role("button",name="Cancel",exact=True).click()
    await expect(replies.nth(cancel_reply)).to_contain_text("didn’t change anything")
    unnamed=await say("remember the limit at Home Annex for future workouts only")
    await expect(unnamed).to_contain_text("one saved gym with that exact name")
    await expect(unnamed.locator("[data-act=coachChangeConfirm]")).to_have_count(0)
    assert await read()==before, "an unknown gym can never fall back to today’s or the only saved gym"

    await page.evaluate("""async()=>{
      const profiles=await RWDB.get('kv','gymProfiles');
      delete profiles.find(x=>x.id==='big').loadLimits;
      await RWDB.put('kv','gymProfiles',profiles);
    }""")
    await page.reload()
    await expect(field).to_be_visible()
    before=await read()
    async def switch_equipment(words,label):
        start=await replies.count()
        await field.fill(words)
        await field.press("Enter")
        card=replies.nth(start)
        await expect(card).to_contain_text(f"Use {label} for this workout")
        current=await read()
        await card.get_by_role("button",name="Make this change",exact=True).click()
        await expect(card.get_by_role("button",name="Undo",exact=True)).to_be_visible()
        result=await read()
        assert result[1:]==current[1:] and result[0]["equipmentToday"]["gym"]["label"]==label
        return result
    seed=before[0]
    for manual in (None,300,225):
        seeded=copy.deepcopy(seed)
        if manual:
            seeded["exercises"][0]["workoutLoadLimit"]={"weight":manual,"unit":"lb"}
        await page.evaluate("workout=>RWDB.put('kv','active',workout)",seeded)
        await page.reload()
        await expect(field).to_be_visible()
        before=await read()
        combined=await say("adjust my workout")
        await expect(combined).to_contain_text("This workout and this gym")
        saved=await approve_and_read(combined)
        effective=min(250,manual) if manual else 250
        selected=[e for e in saved[0]["exercises"] if (e.get("workoutLoadLimit") or {}).get("weight")==effective and any(not z.get("done") for z in e["sets"])]
        assert len(selected)==1,selected
        chosen=selected[0]
        assert all(float(z["w"])<=effective for z in chosen["sets"] if not z.get("done"))
        assert saved[2:]==before[2:]
        gym_cap=next(g for g in saved[1] if g["id"]=="home")["loadLimits"][0]
        assert gym_cap["weight"]==250 and gym_cap["unit"]=="lb"
        big=await switch_equipment("I'm at Big Gym today","Big Gym")
        same_lift=next(e for e in big[0]["exercises"] if e["uid"]==chosen["uid"])
        assert same_lift.get("workoutLoadLimit")==({"weight":manual,"unit":"lb"} if manual else None), "same-machine Big Gym must not inherit the combined Home 250 lb ceiling or clear an independent manual cap"
        if not manual or manual>250:
            assert chosen["workoutLoadLimit"].get("fromGymId")=="home"
        assert {k:v for k,v in chosen.items() if k!="workoutLoadLimit"}=={k:v for k,v in same_lift.items() if k!="workoutLoadLimit"}
        assert next(z for e in big[0]["exercises"] for z in e["sets"] if z["id"]=="done")==seeded["exercises"][0]["sets"][0]
        assert big[0]["exercises"][-1]==seeded["exercises"][-1]
        assert big[1:]==saved[1:]
        home_again=await switch_equipment("I'm back at my home gym","Home")
        restored=next(e for e in home_again[0]["exercises"] if e["uid"]==chosen["uid"])
        assert restored["workoutLoadLimit"]["weight"]==effective and restored["workoutLoadLimit"]["unit"]=="lb"
        assert restored["sets"]==chosen["sets"] and restored["target"]==chosen["target"] and home_again[1:]==saved[1:]
    await page.evaluate("""async()=>{
      const profiles=await RWDB.get('kv','gymProfiles');
      profiles.find(g=>g.id==='home').label='Home Upstairs';
      profiles.push({id:'home-garage',label:'Home Garage',equipment:['lp','db']});
      await RWDB.put('kv','gymProfiles',profiles);
    }""")
    await page.reload()
    await expect(field).to_be_visible()
    snapshot=await read()
    collision=await say("adjust my workout")
    await expect(collision).to_contain_text("More than one saved gym uses Home in its name.")
    await expect(collision.get_by_role("button",name="Make this change",exact=True)).to_have_count(0)
    assert await read()==snapshot


async def exact_same_gym_refresh(browser):
    """A saved gym edit is not applied until the same active gym is explicitly reviewed."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    blocked=[]
    async def static_only(r):
        q=r.request
        if not q.url.startswith(BASE+"/") or q.method!="GET":
            blocked.append((q.method,q.url));return await r.abort()
        if q.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await r.continue_()
    await ctx.route("**/*",static_only)
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate("""async()=>{
      const now=Date.now(), s=(await RWDB.get('kv','state'))??window.__rw.state.S;
      s.activeProgramId='gym-refresh-plan';s.startDate=new Date(now).toISOString().slice(0,10);
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,liveVoiceConsent:false,guideAutoStart:false,automaticWorkoutReviews:false});
      await RWDB.put('kv','state',s);
      const plan={id:'gym-refresh-plan',name:'Gym refresh plan',weeksTotal:1,blocks:[{name:'Build',weeks:[1],days:[{
        dow:new Date(now).getDay(),name:'Lower',items:[{kind:'main',exId:'leg-press-standard-stance',ex:'Leg press',sets:2,reps:'6',load:'350 lb',rest:120}]}]}]};
      await RWDB.put('programs',plan.id,plan);
      await RWDB.put('kv','gymProfiles',[{id:'home',label:'Home',equipment:['lp','db'],
        loadLimits:[{exerciseId:'leg-press-standard-stance',basis:'',weight:250,unit:'lb'}]}]);
      await RWDB.put('kv','active',{id:'same-gym-current',name:'Same saved gym fixture',programId:plan.id,start:now-180000,
        swaps:[],workoutNote:'Private workout note',equipmentToday:{version:1,gym:{id:'home',label:'Home'},available:['db','lp']},
        exercises:[{uid:'press',exId:'leg-press-standard-stance',name:'Leg press — standard stance',kind:'strength',
          target:{sets:2,reps:'6',load:'350 lb',rest:120},workoutLoadLimit:{weight:250,unit:'lb',fromGym:'Home',previousManual:{weight:300,unit:'lb'}},
          sets:[{id:'completed',t:'n',done:true,r:'6',w:'270',u:'lb',at:now-30000,feedback:{effort:'hard',note:'Private set note'}},
            {id:'open',t:'n',done:false,r:'6',w:'250',u:'lb'}]},
          {uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:1,reps:'10',rest:30},
            workoutLoadLimit:{weight:30,unit:'lb'},sets:[{id:'curl-open',t:'n',done:false,r:'10',w:'25',u:'lb'}]}]});
    }""")
    await page.reload()
    reader=lambda:page.evaluate("""()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','gymProfiles'),
      RWDB.all('programs'),RWDB.all('sessions')])""")
    async def ask():
        # The Coach route must rehydrate its saved transcript before counting answers.
        await expect(field).to_be_visible()
        answers=page.locator("#chat .msg.a")
        idx=await answers.count()
        await field.fill("I'm at Home today")
        await field.press("Enter")
        return answers.nth(idx)
    async def edit(weight=None,gear=None):
        await page.evaluate("""async args=>{
          const gyms=await RWDB.get('kv','gymProfiles');
          if(args[0]!==null)gyms[0].loadLimits[0].weight=args[0];
          if(args[1]!==null)gyms[0].equipment=args[1];
          await RWDB.put('kv','gymProfiles',gyms);
        }""",[weight,gear])
    before=await reader()
    no_change=await ask()
    await expect(no_change).to_contain_text("already set up for Home")
    assert await reader()==before

    await edit(weight=240)
    saved_gym=await reader()
    card=await ask()
    await expect(card).to_contain_text("Use Home for this workout")
    await expect(card).to_contain_text("up to 240 lb")
    await expect(card).to_contain_text("its weight was not changed")
    assert await reader()==saved_gym
    confirm=card.get_by_role("button",name="Make this change",exact=True)
    await confirm.click()
    undo=card.get_by_role("button",name="Undo",exact=True)
    await expect(undo).to_be_visible()
    applied=await reader()
    assert applied[1:]==saved_gym[1:]
    prior,other=before[0]["exercises"]
    changed=applied[0]["exercises"][0]
    assert changed=={**prior,"workoutLoadLimit":{"weight":240,"unit":"lb","fromGym":"Home","previousManual":{"weight":300,"unit":"lb"}}}
    assert applied[0]["exercises"][1]==other and applied[0]["workoutNote"]==before[0]["workoutNote"]
    await undo.click()
    await expect(undo).to_have_count(0)
    assert await reader()==saved_gym, "Undo restores only the active workout; narrower saved gym cap remains"

    # If a saved preset changes again after preview, the old card cannot apply.
    review=await ask()
    await expect(review).to_contain_text("up to 240 lb")
    await edit(weight=230)
    stale=await reader()
    await review.get_by_role("button",name="Make this change",exact=True).click()
    await expect(review).to_contain_text("Not saved")
    assert await reader()==stale

    # Equipment changes are detected independently of changed projected caps.
    await edit(weight=250,gear=["lp","db","rw"])
    await page.reload()
    gear_before=await reader()
    gear_card=await ask()
    await expect(gear_card).to_contain_text("Use Home for this workout")
    await expect(gear_card).to_contain_text("Rowing")
    assert await reader()==gear_before
    await gear_card.get_by_role("button",name="Make this change",exact=True).click()
    await expect(gear_card.get_by_role("button",name="Undo",exact=True)).to_be_visible()
    gear_after=await reader()
    assert gear_after[0]["equipmentToday"]["available"]==["db","lp","rw"]
    assert gear_after[0]["exercises"]==gear_before[0]["exercises"] and gear_after[1:]==gear_before[1:]
    no_change=await ask()
    await expect(no_change).to_contain_text("already set up for Home")
    assert await reader()==gear_after

    # Removing a named gym cap must review the actual resulting ceiling
    # (including a stricter independent workout cap), not just show gym gear.
    await page.evaluate("""async()=>{
      const gyms=await RWDB.get('kv','gymProfiles');
      delete gyms[0].loadLimits;
      await RWDB.put('kv','gymProfiles',gyms);
    }""")
    removed_before=await reader()
    removed_card=await ask()
    diff=removed_card.locator(".cc-rows li").filter(has_text="equipment limit")
    await expect(diff.locator(".cc-before")).to_have_text("250 lb")
    await expect(diff.locator(".cc-after")).to_have_text("300 lb")
    assert await reader()==removed_before
    await removed_card.get_by_role("button",name="Make this change",exact=True).click()
    removed_undo=removed_card.get_by_role("button",name="Undo",exact=True)
    await expect(removed_undo).to_be_visible()
    removed_after=await reader()
    restored={**removed_before[0]["exercises"][0],"workoutLoadLimit":{"weight":300,"unit":"lb"}}
    assert removed_after[0]["exercises"]==[restored,removed_before[0]["exercises"][1]]
    assert removed_after[1:]==removed_before[1:]
    await removed_undo.click()
    await expect(removed_undo).to_have_count(0)
    assert await reader()==removed_before
    assert not blocked and not errors,(blocked,errors)
    await ctx.close()
    print("  ok same named gym re-reviews exact saved cap or gear change, retaining every set and guarding stale approval/Undo")


async def exact_single_next_set_refusal(browser, timer_words=None):
    """A single-next-set request must not modify all remaining weights."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    traffic=[]
    async def loopback(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            traffic.append((r.request.method,r.request.url));return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await r.continue_()
    await ctx.route("**/*",loopback)
    page=await ctx.new_page()
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate("""async timer=>{
      const n=Date.now(),s=window.__rw.state.S;
      s.activeProgramId='delegated-plan';s.startDate='2026-12-07';
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,guideAutoStart:false,automaticWorkoutReviews:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('programs','delegated-plan',{id:'delegated-plan',name:'Plan',weeksTotal:1,blocks:[]});
      await RWDB.put('kv','active',{id:'delegated-bench',programId:'delegated-plan',name:'Workout',start:n-120000,swaps:[],
        ...(timer?{restEnd:n+90000,restFor:'Barbell bench press',restSource:{exercise:'bench',set:'saved',at:n-30000}}:{}),
        equipmentToday:{version:1,available:['bb','db','bn','cb','mc','rk']},
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:3,reps:'8',rest:120},sets:[{id:'saved',t:'n',done:true,at:n-30000,r:'8',w:'135',u:'lb'},
            {id:'open',t:'n',done:false,r:'',w:'135',u:'lb'},{id:'later',t:'n',done:false,w:'135',u:'lb'}]},
          {uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',sets:[{id:'sibling',t:'n',done:false}]}]});
    }""",timer_words)
    await page.reload()
    async def say(text):
        await expect(field).to_be_visible()
        answers=page.locator("#chat .msg.a")
        i=await answers.count()
        await field.fill(text)
        await field.press("Enter")
        await expect(answers.nth(i)).to_be_visible()
        return answers.nth(i)
    data=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('programs'),RWDB.all('sessions')])")
    before=await data()
    pending=await say("Change my remaining barbell bench press sets to 115 lb")
    await expect(pending.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
    refused=await say("Change my next Barbell bench press set to 125 lb")
    await expect(refused).to_contain_text("Edit that one row in Train. Nothing changed.")
    await expect(refused.locator('[data-act="coachChangeConfirm"]')).to_have_count(0)
    assert await data()==before
    for direction in ("Yes","No","Yes"):
        await expect(await say(direction)).to_contain_text("No single-set change is waiting")
        assert await data()==before
    await expect(pending.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
    natural=await say("Set only the next working set of Barbell bench press to 125 pounds in this workout")
    await expect(natural).to_contain_text("Edit that one row in Train. Nothing changed.")
    assert await data()==before
    for command in ("Change my last Barbell bench press set to 125 lb",
                    "Change only my last open Barbell bench press set to 125 lb in this workout"):
        denied=await say(command)
        await expect(denied).to_contain_text("only the last set here")
        await expect(denied.locator('[data-act="coachChangeConfirm"]')).to_have_count(0)
        for reply in ("Yes","No"):
            await expect(await say(reply)).to_contain_text("No single-set change is waiting")
            assert await data()==before
    if timer_words:
        await expect(await say("Yes, make that change")).to_contain_text("No single-set change is waiting")
        assert await data()==before
        timer=await say(timer_words)
        await expect(timer).to_contain_text("This rest timer only")
        await expect(timer).to_contain_text("Skip the current rest timer")
        assert await data()==before
        await timer.locator('[data-act="coachChangeConfirm"]').click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Rest timer skipped")
        after=await data()
        assert not after[0].get("restEnd") and after[0]["exercises"]==before[0]["exercises"] and after[1:]==before[1:]
        assert not traffic,traffic
        await ctx.close()
        return
    fresh=await say("Change my remaining barbell bench press sets to 135 lb for 9")
    await fresh.locator('[data-act="coachChangeConfirm"]').click()
    await expect(page.locator("#chat .msg.a").last).to_contain_text("Done: Barbell bench press: remaining 2 sets at 135 lb × 9.")
    committed=await data()
    old=before[0]["exercises"][0]["sets"]
    rows=committed[0]["exercises"][0]["sets"]
    assert rows[0]==old[0] and rows[1:]==[{**item,"r":"9","w":"135"} for item in old[1:]]
    assert committed[0]["exercises"][1:]==before[0]["exercises"][1:] and committed[1:]==before[1:]
    assert not traffic,traffic
    await ctx.close()


async def grounded_swap(browser, mode="typed", request_override=None):
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    traffic=[]; errors=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            traffic.append((r.request.method,r.request.url));return await r.abort()
        if r.request.url.endswith("/api/health"):return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.swapMic=[];window.swapSpeech=[];window.swapMedia=[];
      window.SpeechSynthesisUtterance=class {constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{name:'Installed',lang:'en-US',localService:true}],cancel(){},
        speak(u){swapSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}
      }});
      window.Audio=new Proxy(window.Audio,{construct(C,args){const a=new C(...args);swapMedia.push(a);return a;}});
      window.RW_NATIVE={platform:'ios',guidedCoach:true,coachWake:true};
      window.ReactNativeWebView={postMessage:raw=>{
        const m=JSON.parse(raw);swapMic.push(m);
        if(window.swapTrack&&m.type==='guidedListen'&&m.source!=='wake')swapTrack.pause();
      }};""")
    page=await ctx.new_page()
    page.on("pageerror",lambda e:errors.append(str(e)))
    later_cardio=mode.startswith("guided-cardio-later")
    next_steady=mode.startswith("guided-rest-next-steady")
    current_swap=mode.startswith("guided-swap-current")
    path="/#train" if current_swap or next_steady or later_cardio or mode in ("voice","guided","guided-rest-next","guided-rest-next-gear","guided-rest-next-paused","guided-rest-next-stale","guided-open-lift-next","guided-open-lift-blocked","guided-music","guided-cardio","guided-cardio-stale") else "/#coach"
    if mode.startswith("guided-cardio"):
        await page.clock.install()
    await page.goto(BASE+path)
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async mode=>{
      const n=Date.now(),s=window.__rw.state.S;
      // This is a current-schema fixture; startup migrations are separate tests.
      s.volumeBasisVersion=1;
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,guideAutoStart:false,automaticWorkoutReviews:false,coachMicMuted:false,deviceRoutineReadback:false});
      s.profile={...s.profile,limitNotes:'Lower back limitation',noBodyweight:true,equipment:['db','bn','mc']};
      const plannedGear=['planned-gear-only','profile-gear-only'].includes(mode);
      if(plannedGear){
        s.profile.equipment=mode==='planned-gear-only'?['bn']:['db','bn'];
        s.activeProgramId='grounded-equipment-plan';s.startDate='2026-12-07';
        await RWDB.put('programs',s.activeProgramId,{id:s.activeProgramId,name:'Fixture plan',weeksTotal:1,
          preferences:{gear:mode==='planned-gear-only'?['db','bn']:['cb']},blocks:[]});
      }
      const hinge=mode==='back';
      const id=hinge?'romanian-deadlift-barbell':'standing-cable-leg-curl-ankle-strap';
      const name=hinge?'Romanian deadlift (barbell)':'Standing cable leg curl (ankle strap)';
      await RWDB.put('kv','state',s);
      if(mode.startsWith('guided-swap-current')||mode.startsWith('guided-rest-next-steady')||mode.startsWith('guided-cardio')||['guided','guided-rest-next','guided-rest-next-gear','guided-rest-next-paused','guided-rest-next-stale','guided-open-lift-next','guided-open-lift-blocked','guided-music'].includes(mode)){
        if(mode.startsWith('guided-cardio')||mode==='guided-music'){
          s.voiceEngine='device';
          Object.assign(s.settings,{coachAutoApply:false,guideSpoken:true,coachWakeEnabled:true,deviceRoutineReadback:true,deviceVoiceFallback:true,...(mode.startsWith('guided-cardio')?{guideHeartRate:false}:{})});
          await RWDB.put('kv','state',s);
        }
        const squat={uid:'squat',exId:'back-squat',name:'Back squat',kind:'strength',target:{sets:2,reps:'6',rest:90},
          sets:[{id:'squat-saved',t:'n',done:true,at:n-5000,r:'6',w:'135',u:'lb'},{id:'squat-open',t:'n',done:false}]};
        const bench={uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:1,reps:'8',rest:90},
          sets:[{id:'bench-open',t:'n',done:false}]};
        if(mode.startsWith('guided-cardio')){
          const bike={uid:'bike',exId:'spin-bike-intervals',name:'Spin bike — intervals',kind:'cardio',
            target:{sets:2,reps:'60 s hard',rest:60},sets:[{id:'bike-active',t:'n',done:false},{id:'bike-next',t:'n',done:false}]};
          const later=mode.startsWith('guided-cardio-later');
          if(later){
            Object.assign(bike,{exId:'air-bike-intervals',name:'Air bike — intervals'});
            s.profile={...s.profile,limitNotes:'',equipment:['bk','el','rw','ab']};
            await RWDB.put('kv','state',s);
          }
          const elliptical={uid:'elliptical',exId:'elliptical-steady',name:'Elliptical — steady',kind:'cardio',
            target:{sets:1,reps:'15 min',rest:0},sets:[{id:'one-cardio-block',t:'n',done:false}]};
          if(mode==='guided-cardio-later-unsupported'){
            elliptical.target={sets:2,reps:'30 s hard',rest:60};
            elliptical.sets.push({id:'next-cardio-round',t:'n',done:false});
          }
          await RWDB.put('kv','active',{id:'guided-cardio-swap',name:'Workout',start:n-120000,swaps:[],
            interval:{clockId:'swapstable1',exercise:bike.uid,exId:bike.exId,sets:['bike-active','bike-next'],
              work:60,recovery:60,phase:'work',index:0,end:n+55000},
            equipmentToday:{version:1,available:later?['bk','el','rw','ab']:['db','bn']},exercises:later?[bike,elliptical,bench]:[bike,bench]});
          return;
        }
        if(mode.startsWith('guided-swap-current')){
          const saved={id:'bench-saved',t:'n',done:true,at:n-5000,w:'135',r:'8',u:'lb'},
            open={id:'bench-open',t:'n',done:false};
          bench.sets=mode.endsWith('-finished')?[saved]:mode.endsWith('-open')?[open]:[saved,open];
          bench.target.sets=bench.sets.length;
          const next={uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:1,reps:'10',rest:60},
            sets:[{id:'curl-open',t:'n',done:false}]};
          const resting=!mode.endsWith('-open');
          await RWDB.put('kv','active',{id:'guided-current-swap',name:'Workout',start:n-120000,swaps:[],
            restEnd:resting?n+85000:0,restFor:resting?bench.name:'',restSource:resting?{exercise:bench.uid,set:saved.id,at:saved.at}:null,
            equipmentToday:{version:1,available:['db','bn']},exercises:[bench,next]});
          return;
        }
        const untimed=mode.startsWith('guided-open-lift-');
        const steady=mode.startsWith('guided-rest-next-steady');
        const cardio={uid:'next-cardio',exId:steady?'elliptical-steady':'spin-bike-intervals',
          name:steady?'Elliptical — steady':'Spin bike — intervals',kind:'cardio',
          target:steady?{sets:1,reps:'8 min',rest:0}:{sets:2,reps:'60 s hard',rest:60},
          sets:steady?[{id:'cardio-open',t:'n',done:false}]:[{id:'cardio-open',t:'n',done:false},{id:'cardio-next',t:'n',done:false}]};
        await RWDB.put('kv','active',{id:'guided-later-swap',name:'Workout',start:n-120000,swaps:[],
          restEnd:untimed?0:n+85000,restFor:untimed?'':'Back squat',restSource:untimed?null:{exercise:squat.uid,set:'squat-saved',at:n-5000},
          equipmentToday:{version:1,available:steady?['db','bn','bk','rw','el']:['db','bn']},
          exercises:steady||mode==='guided-open-lift-blocked'?[squat,cardio,bench]:[squat,bench]});
        return;
      }
      await RWDB.put('kv','active',{id:'grounded-swap',name:'Workout',start:n-120000,swaps:[],
        ...(plannedGear?{programId:s.activeProgramId}:{equipmentToday:{version:1,available:['multi','gear-revise','gear-initial'].includes(mode)?['db','bn','mc']:['db','bn']}}),
        exercises:[{uid:'main',exId:id,name,kind:'strength',target:{sets:2,reps:'10',rest:60},
          sets:[{id:'done',t:'n',done:true,at:n-30000,r:'10',w:'30',u:'lb'},{id:'open',t:'n',done:false,r:'',w:'',u:'lb'}]},
          {uid:'other',exId:plannedGear?'barbell-bench-press':'dumbbell-curl',name:plannedGear?'Bench press':'Dumbbell curl',kind:'strength',sets:[{id:'other-set',t:'n',done:false}]}]});
    }""",mode)
    await page.reload()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('programs'),RWDB.all('sessions')])")
    before=await read()
    if current_swap or next_steady or later_cardio or mode in ("guided","guided-rest-next","guided-rest-next-gear","guided-rest-next-paused","guided-rest-next-stale","guided-open-lift-next","guided-open-lift-blocked","guided-music","guided-cardio","guided-cardio-stale"):
        await page.get_by_role("button",name="Guided Coach",exact=True).click()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        before=await read()
        status=page.locator("#guidedStatus")
        if later_cardio or mode in ("guided-music","guided-cardio","guided-cardio-stale"):
            import io, wave
            buffer=io.BytesIO()
            with wave.open(buffer,"wb") as wav:
                wav.setparams((1,2,8000,0,"NONE","not compressed"))
                wav.writeframes(bytes(2*8000*45))
            await page.get_by_role("button",name="Workout music",exact=True).click()
            music=page.get_by_role("dialog",name="Workout music",exact=True)
            await music.locator("#rwAudioFile").set_input_files({"name":"Swap fixture.wav","mimeType":"audio/wav","buffer":buffer.getvalue()})
            await music.get_by_role("button",name="Play",exact=True).click()
            await expect(music.get_by_role("status")).to_have_text("Playing: Swap fixture.wav")
            await music.get_by_role("button",name="Done",exact=True).click()
            await page.evaluate("""()=>{const a=window.swapTrack=swapMedia.find(m=>m.src.startsWith('blob:'));
              window.swapPauses=0;a.addEventListener('pause',()=>swapPauses++);swapSpeech.length=0;
            }""")
        wake_epoch=0
        async def speak(words):
            nonlocal wake_epoch
            n=await page.evaluate("()=>swapMic.filter(m=>m.type==='guidedListen').length")
            if later_cardio or mode in ("guided-music","guided-cardio","guided-cardio-stale"):
                await page.wait_for_function("e=>swapMic.some(m=>m.type==='coachWakePoll'&&m.epoch>e)",arg=wake_epoch)
                wake_epoch=await page.evaluate("""()=>{
                  const {name,epoch}=swapMic.findLast(m=>m.type==='coachWakePoll');
                  dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name,epoch}}));return epoch;
                }""")
            else:
                await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
            await page.wait_for_function("n=>swapMic.filter(m=>m.type==='guidedListen').length===n+1",arg=n)
            await page.evaluate("""words=>{
              const {id}=swapMic.findLast(m=>m.type==='guidedListen');
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:words}}));
            }""",words)
        if current_swap:
            if mode.endswith("-paused"):
                await page.get_by_role("button",name="Pause rest timer").click()
                await page.get_by_role("button",name="Resume rest timer").wait_for()
                before=await read()
            request="What can I do instead of this exercise?" if mode.endswith("-finished") else "Hey Coach, swap this exercise"
            await speak(request)
            if mode.endswith(("-finished","-paused")):
                await expect(status).to_contain_text("can’t verify one current exercise with remaining sets",timeout=3500)
                await expect(status).not_to_contain_text("Option 1")
                assert await read()==before
                await speak("yes")
                assert await read()==before
            else:
                await expect(status).to_contain_text("Option 1",timeout=3500)
                assert await read()==before
                await speak("the first one")
                await expect(status).to_contain_text("remaining sets of Barbell bench press")
                assert await read()==before
                if mode.endswith("-stale"):
                    await page.get_by_role("button",name="Pause rest timer").click()
                    await page.get_by_role("button",name="Resume rest timer").wait_for()
                    paused=await read()
                    await speak("yes")
                    await expect(status).to_contain_text("Nothing changed")
                    assert await read()==paused
                else:
                    await speak("yes")
                    await expect(status).to_contain_text("Swapped only the remaining set")
                    after=await read()
                    source,sibling=before[0]["exercises"]
                    original=not mode.endswith("-open")
                    exercises=after[0]["exercises"]
                    assert exercises[-1]==sibling and after[1:]==before[1:]
                    replacement=exercises[1 if original else 0]
                    assert replacement["exId"]!=source["exId"] and replacement["sets"][0]["id"]=="bench-open"
                    if original:
                        assert exercises[0]["sets"]==source["sets"][:1]
                    assert all(after[0].get(k)==before[0].get(k) for k in ("restEnd","restFor","restSource"))
            assert not traffic and not errors,(traffic,errors)
            await ctx.close()
            return
        if next_steady:
            await speak("Hey, swap the next exercise")
            await expect(status).to_contain_text("one continuous block of 8 minutes",timeout=3000)
            await expect(status).to_contain_text("Spin bike — steady")
            assert "Rowing" not in (await status.inner_text())
            await expect(status).to_contain_text("running timer and future workouts stay unchanged")
            assert await read()==before
            if mode.endswith("-stale"):
                await page.get_by_role("button",name="Pause rest timer").click()
                await page.get_by_role("button",name="Resume rest timer").wait_for()
                paused=await read()
                await speak("yes")
                await expect(status).to_contain_text("Nothing changed")
                assert await read()==paused and paused[0]["exercises"]==before[0]["exercises"]
            else:
                await speak("yeah, that sounds good")
                await expect(status).to_contain_text("Swapped the upcoming continuous 8-minute block")
                actual=await read()
                original,target,sibling=before[0]["exercises"]
                assert actual[0]["exercises"][0]==original and actual[0]["exercises"][2]==sibling
                assert actual[1:]==before[1:]
                result=actual[0]["exercises"][1]
                assert result["exId"]=="spin-bike-steady",result
                assert result["uid"]==target["uid"] and result["target"]==target["target"]
                assert len(result["sets"])==1
                row=result["sets"][0]
                assert row["id"]==target["sets"][0]["id"] and row["done"] is False
                assert all(not row.get(k) for k in ("min","dist","hr","at","w","r"))
                assert all(actual[0].get(key)==before[0].get(key) for key in ("restEnd","restFor","restSource"))
            assert not traffic and not errors,(traffic,errors)
            await ctx.close()
            return
        if later_cardio:
            await speak("Hey, swap out the air bike for something else")
            await expect(status).to_contain_text("Nothing changed.")
            assert await read()==before
            await speak("Hey, swap the next exercise" if mode in ("guided-cardio-later-next","guided-cardio-later-unsupported","guided-cardio-later-stale") else "Hey, swap out the elliptical for something else")
            if mode=="guided-cardio-later-unsupported":
                await expect(status).to_contain_text("only swap an unstarted lifting exercise or a supported steady cardio block")
                await expect(status).to_contain_text("Nothing changed.")
                assert await read()==before
                await speak("yes")
                assert await read()==before and not traffic and not errors
                await ctx.close()
                return
            await expect(status).to_contain_text("Option 1:",timeout=2500)
            options=await status.inner_text()
            assert "Spin bike" in options and "Rowing machine" in options and "intervals" not in options
            assert await read()==before
            if mode=="guided-cardio-later-next":
                for not_unique in ("the treadmill one","the steady one"):
                    await speak(not_unique)
                    await expect(status).to_contain_text("couldn’t verify one offered option")
                    assert await read()==before
                await speak("yes")
                await expect(status).to_contain_text("More than one option is open")
                assert await read()==before
                await speak("the first one")
                await expect(status).to_contain_text("one continuous block of 15 minutes")
                assert await read()==before
                await speak("Yeah, the steady one sounds good")
                await expect(status).to_contain_text("couldn’t verify one offered option",timeout=2500)
                await speak("yes")
                await expect(status).to_contain_text("No option is waiting for approval")
                assert await read()==before
                await speak("Yeah, the rower sounds good")
                await expect(status).to_contain_text("Rowing machine — steady")
                assert await read()==before
            else:
                await speak("the first one")
            await expect(status).to_contain_text("15 minutes")
            assert await read()==before
            if mode=="guided-cardio-later-stale":
                now=await page.evaluate("()=>Date.now()")
                await page.clock.fast_forward(before[0]["interval"]["end"]-now+1000)
                await page.wait_for_function("()=>RWDB.get('kv','active').then(w=>w?.interval?.phase==='recovery')")
                boundary=await read()
                await speak("yeah, that sounds good")
                await expect(status).to_contain_text("Ask for new options")
                assert await read()==boundary and boundary[0]["exercises"]==before[0]["exercises"]
            else:
                await speak("yeah, that sounds good")
                await expect(status).to_contain_text("continuous 15-minute")
                after=await read()
                a=after[0]["exercises"][1]
                original=before[0]["exercises"][1]
                assert a["exId"] in ("spin-bike-steady","rowing-machine-steady") and a["uid"]==original["uid"]
                if mode=="guided-cardio-later-next":
                    assert a["exId"]=="rowing-machine-steady"
                    await speak("What did you swap?")
                    await expect(status).to_contain_text("Last verified swap",timeout=2500)
                    await expect(status).to_contain_text("continuous 15-minute block to Rowing machine — steady")
                    assert await read()==after
                assert len(a["sets"])==1 and a["sets"][0]["id"]=="one-cardio-block" and not a["sets"][0]["done"]
                assert a["target"]==original["target"] and after[1:]==before[1:]
                assert after[0]["interval"]==before[0]["interval"] and after[0]["exercises"][0]==before[0]["exercises"][0]
                assert after[0]["exercises"][2:]==before[0]["exercises"][2:]
                now=await page.evaluate("()=>Date.now()")
                await page.clock.fast_forward(after[0]["interval"]["end"]-now+1000)
                await page.wait_for_function("()=>RWDB.get('kv','active').then(w=>w?.interval?.phase==='recovery')")
                progressed=await read()
                assert progressed[0]["interval"]["clockId"]==after[0]["interval"]["clockId"]
                assert progressed[0]["exercises"]==after[0]["exercises"]
            assert await page.evaluate("()=>!swapTrack.paused&&swapPauses===0&&swapMic.filter(m=>m.type==='guidedListen').every(m=>m.source==='wake')")
            assert not traffic and not errors,(traffic,errors)
            await ctx.close()
            return
        if mode.startswith("guided-cardio"):
            await speak("Hey, swap out the spin bike for something else")
            await expect(status).to_contain_text("only swap an unstarted lifting exercise")
            assert await read()==before
        if mode=="guided-rest-next-paused":
            await page.get_by_role("button",name="Pause rest timer").click()
            await page.get_by_role("button",name="Resume rest timer").wait_for()
            paused=await read()
            await speak("Hey, swap the next exercise")
            await expect(status).to_contain_text("Nothing changed.")
            await speak("yes")
            assert await read()==paused and not traffic and not errors
            await ctx.close()
            return
        if mode=="guided-open-lift-blocked":
            await speak("Swap the next exercise")
            await expect(status).to_contain_text("Nothing changed")
            await speak("yes")
            assert await read()==before and not traffic and not errors
            await ctx.close()
            return
        if mode=="guided-rest-next":
            await speak("Can you give me options for my next exercise going forward?")
            await expect(status).to_contain_text("Training questions need an AI connection")
            assert await read()==before
        request = {
            "guided-rest-next":"Can you give me options for my next exercise in this workout?",
            "guided":"What can I do instead of the bench press for this workout?",
            "guided-open-lift-next":"Swap the next exercise",
        }.get(mode,"Hey, swap the next exercise" if mode=="guided-rest-next-stale" else "Hey, swap out the bench press for something else")
        if request_override == "Can you swap out the bench press?":
            for excluded in ("Can you swap out bench press going forward?",
                             "Can you swap out bench press and back squat?",
                             "Can you swap out leg press?"):
                await speak(excluded)
                await expect(status).not_to_contain_text("Option 1:")
                assert await read()==before
        await speak(request_override or request)
        await expect(status).to_contain_text("Option 1:")
        listed=await status.inner_text()
        if mode in ("guided-music","guided-cardio","guided-cardio-stale"):
            assert await page.evaluate("()=>swapSpeech.some(x=>x.includes('Option 1:'))"),await page.evaluate("()=>swapSpeech")
            assert await page.evaluate("()=>!swapTrack.paused&&swapPauses===0")
        assert await read()==before
        await speak("the first one")
        await expect(status).to_contain_text("For this workout only")
        if mode in ("guided-music","guided-cardio","guided-cardio-stale"):
            assert await page.evaluate("()=>swapSpeech.some(x=>x.startsWith('Replace the remaining sets with'))")
        assert await read()==before
        first_review=await status.inner_text()
        if mode=="guided-rest-next-gear":
            settings_before=await page.evaluate("()=>RWDB.get('kv','state')")
            await speak("I can't use the dumbbells right now, what else?")
            await expect(status).to_contain_text("No verified option remains")
            assert await read()==before
            await speak("yes")
            await expect(status).to_contain_text("No verified option remains")
            assert await read()==before
            await speak("Can you give me options for the next exercise without dumbbells or a barbell?")
            await expect(status).to_contain_text("couldn’t verify a same-movement option")
            await speak("yes")
            assert await read()==before
            assert await page.evaluate("()=>RWDB.get('kv','state')")==settings_before
            await speak("Swap the next exercise")
            await expect(status).to_contain_text("Option 1:")
            assert await read()==before
            await speak("the first one")
            await expect(status).to_have_text(first_review)
        if mode in ("guided-music","guided-cardio"):
            # An uncertain equipment correction must not go silent or
            # reveal what the person said while workout music is playing.
            spoken_before=await page.evaluate("()=>swapSpeech.length")
            await speak("I can't use the private resistance station, what else?")
            await expect(status).to_contain_text("I couldn’t identify that equipment")
            await page.wait_for_function("""start=>swapSpeech.slice(start).some(
                x=>x==="I couldn’t identify that equipment. Ask for a fresh swap and say what you can’t use.")""",arg=spoken_before)
            assert await page.evaluate("""i=>swapSpeech.slice(i).every(x=>!x.includes('private resistance station'))""",spoken_before)
            assert await read()==before
            await speak("yes")
            assert await read()==before
            await speak(request)
            await expect(status).to_contain_text("Option 1:")
            await speak("the first one")
            await expect(status).to_have_text(first_review)
        if mode in ("guided-rest-next","guided-music"):
            await speak("option nine")
            await expect(status).to_contain_text("That option wasn’t offered")
            assert await read()==before
            await speak("yeah, that sounds good")
            await expect(status).to_contain_text("No option is waiting for approval")
            assert await read()==before
            if mode=="guided-music":
                await page.wait_for_function("()=>swapSpeech.some(x=>x.startsWith('That option wasn’t offered'))")
                assert await page.evaluate("()=>!swapTrack.paused&&swapPauses===0")
            await speak("the first one")
            await expect(status).to_have_text(first_review)
        if mode=="guided-rest-next":
            await speak("Why that one?")
            await expect(status).to_contain_text("same movement pattern")
            await expect(status).to_contain_text("confirmed equipment")
            await expect(status).to_contain_text("Say yes or no")
            assert await read()==before
        if mode=="guided-rest-next-stale":
            await page.get_by_role("button",name="Pause rest timer").click()
            await page.get_by_role("button",name="Resume rest timer").wait_for()
            paused=await read()
            await speak("yeah, that sounds good")
            await expect(status).to_contain_text("Nothing changed.")
            assert await read()==paused and paused[0]["exercises"]==before[0]["exercises"]
            assert not traffic and not errors
            await ctx.close()
            return
        if mode=="guided-cardio-stale":
            now=await page.evaluate("()=>Date.now()")
            await page.clock.fast_forward(before[0]["interval"]["end"]-now+1000)
            await page.wait_for_function("""()=>RWDB.get('kv','active').then(w=>w?.interval?.phase==='recovery')""")
            boundary=await read()
            await speak("yeah, that sounds good")
            await expect(status).to_contain_text("Ask for new options")
            assert await read()==boundary and boundary[0]["exercises"]==before[0]["exercises"]
            assert await page.evaluate("()=>!swapTrack.paused&&swapPauses===0")
            assert not traffic and not errors,(traffic,errors)
            await ctx.close()
            return
        if mode in ("guided-music","guided-cardio","guided-cardio-stale"):
            await speak("Can you give me another option?")
            await expect(status).to_contain_text("For this workout only")
            second_review=await status.inner_text()
            assert second_review!=first_review
            assert await read()==before
            if "Option 3:" in listed:
                await speak("Could you show me a different option?")
                await expect(status).to_contain_text("For this workout only")
                assert await status.inner_text() not in (first_review,second_review)
            await speak("What else?")
            await expect(status).to_contain_text("I don’t have another verified option")
            assert await read()==before
            await speak("yes")
            await expect(status).to_contain_text("No option is waiting for approval")
            assert await read()==before
            await speak("the second one")
            await expect(status).to_have_text(second_review)
        await speak("yeah, that sounds good")
        await expect(status).to_contain_text("Swapped only the remaining")
        if mode in ("guided-music","guided-cardio","guided-cardio-stale"):
            assert await page.evaluate("""()=>swapSpeech.filter(x=>x==="Swap saved for this workout only.").length===1&&
              !swapTrack.paused&&swapPauses===0&&swapMic.filter(m=>m.type==='guidedListen').every(m=>m.source==='wake')"""),await page.evaluate("()=>swapSpeech")
        after=await read()
        assert after[0]["exercises"][0]==before[0]["exercises"][0]
        assert after[0]["exercises"][1]["exId"]!="barbell-bench-press" and after[0]["exercises"][1]["sets"][0]["id"]=="bench-open"
        if mode in ("guided-music","guided-cardio","guided-cardio-stale"):
            chosen=after[0]["exercises"][1]["name"]
            assert chosen in second_review and chosen not in first_review

        if mode.startswith("guided-cardio"):
            assert after[0]["interval"]==before[0]["interval"]
            now=await page.evaluate("()=>Date.now()")
            await page.clock.fast_forward(after[0]["interval"]["end"]-now+1000)
            await page.wait_for_function("""()=>RWDB.get('kv','active').then(w=>w?.interval?.phase==='recovery')""")
            boundary=await read()
            assert boundary[0]["interval"]["clockId"]==after[0]["interval"]["clockId"]
            assert boundary[0]["interval"]["end"]==after[0]["interval"]["end"]+60000
            assert boundary[0]["exercises"]==after[0]["exercises"]
            assert boundary[1:]==before[1:]
        else:
            assert all(after[0][k]==before[0][k] for k in ("restEnd","restFor","restSource"))
        assert after[1:]==before[1:] and not traffic and not errors,(traffic,errors)
        await ctx.close()
        return
    if mode=="voice":
        await page.get_by_role("button",name="Talk to Coach",exact=True).click()
        panel=page.get_by_role("dialog",name="Talk to Coach")
        status=panel.locator("#liveCoachStatus")
        async def say(words):
            tap=panel.get_by_role("button",name="Tap to speak",exact=True)
            await expect(tap).to_be_enabled()
            await tap.click()
            await page.evaluate("""words=>{
              const {id}=swapMic.findLast(m=>m.type==='guidedListen');
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:words}}));
            }""",words)
            return status
    else:
        field=page.locator("#coachIn")
        async def say(words):
            msgs=page.locator("#chat .msg.a")
            n=await msgs.count()
            await field.fill(words)
            await field.press("Enter")
            await expect(msgs.nth(n)).to_be_visible()
            return msgs.nth(n)
    if mode=="gear-initial":
        settings_before=await page.evaluate("()=>RWDB.get('kv','state')")
        valid="What can I do instead of cable leg curls, but I can't use dumbbells or the cable machine?"
        await expect(await say(valid)).to_contain_text("leg curl (machine)")
        await expect(page.locator("#chat .msg.a").last).not_to_contain_text(re.compile(r"Dumbbell.*leg curl",re.I))
        assert await read()==before
        await expect(await say("I can't use the unknown resistance station, what else?")).to_contain_text("couldn’t identify that equipment")
        await expect(await say("yes")).not_to_contain_text("Swapped")
        assert await read()==before
        await expect(await say("Give me alternatives for cable leg curls without the unknown resistance station")).to_contain_text("couldn’t identify that equipment")
        await expect(await say("yes")).not_to_contain_text("Swapped")
        assert await read()==before
        await expect(await say(valid)).to_contain_text("Option 1: Seated leg curl (machine)")
        await expect(await say("The seated leg curl sounds good")).to_contain_text("For this workout only")
        assert await read()==before
        await expect(await say("yes")).to_contain_text("Swapped only the remaining")
        after=await read()
        assert "leg curl (machine)" in after[0]["exercises"][1]["name"].lower()
        assert after[0]["equipmentToday"]==before[0]["equipmentToday"] and after[1:]==before[1:]
        assert await page.evaluate("()=>RWDB.get('kv','state')")==settings_before
        assert not traffic and not errors,(traffic,errors)
        await ctx.close()
        return
    if mode=="clarify":
        await expect(await say("I wanna change an exercise")).to_contain_text("Which exercise do you want to swap?")
        assert await read()==before
        reply=await say("cable leg curls")
    else:
        reply=await say("Give me alternatives for Romanian deadlift" if mode=="back" else
                        "I don't want to do leg curls on a cable machine because it's not available")
    if mode in ("back","planned-gear-only"):
        await expect(reply).to_contain_text("couldn’t verify a same-movement option")
        assert "dumbbell" not in (await reply.inner_text()).lower()
        assert await read()==before
        if mode=="planned-gear-only":
            await page.goto(BASE+"/#train")
            await page.get_by_role("button",name="Guided Coach",exact=True).click()
            await page.get_by_label("Speak workout cues",exact=True).uncheck()
            await page.get_by_role("button",name="Start guided workout",exact=True).click()
            await page.get_by_role("button",name="Type check-in",exact=True).click()
            await page.locator("#guideInput").fill("Find a substitute")
            await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
            await expect(page.locator("#guidedStatus")).to_contain_text("I don’t have a suitable swap")
            assert await read()==before
    else:
        if mode in ("multi","gear-revise"):
            await expect(reply).to_contain_text("Option 1:")
            await expect(reply).to_contain_text("Option 2:")
            await expect(await say("yes")).to_contain_text("Say the option number first")
            assert await read()==before
            reply=await say("the first one")
        await expect(reply).to_contain_text("For this workout only")
        assert await read()==before
        if mode=="gear-stale":
            await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');s.profile.equipment=['bn'];await RWDB.put('kv','state',s)}""")
            await expect(await say("I don't have dumbbells")).to_contain_text("equipment or restrictions changed")
            assert await read()==before
            await expect(await say("yes")).not_to_contain_text("Swapped")
            assert await read()==before and not traffic and not errors,(traffic,errors)
            await ctx.close()
            return
        if mode in ("gear-revise","gear-none"):
            state_before=await page.evaluate("()=>RWDB.get('kv','state')")
            revised=await say("I don't have dumbbells")
            assert await read()==before
            if mode=="gear-none":
                await expect(revised).to_contain_text("No verified option remains")
                await expect(await say("yes")).to_contain_text("No verified option remains")
                assert await read()==before
                assert await page.evaluate("()=>RWDB.get('kv','state')")==state_before
                await expect(await say("Give me alternatives for cable leg curls")).to_contain_text(re.compile(r"Dumbbell.*leg curl",re.I))
                assert await read()==before and not traffic and not errors,(traffic,errors)
                await ctx.close()
                return
            await expect(revised).to_contain_text("Option 1:")
            await expect(revised).to_contain_text("leg curl (machine)")
            await expect(revised).not_to_contain_text(re.compile(r"Dumbbell.*leg curl",re.I))
            await expect(await say("yes")).to_contain_text("Say the option number first")
            assert await read()==before
            await expect(await say("The dumbbell leg curl sounds good")).not_to_contain_text("Swap saved")
            assert await read()==before
            # Start a fresh conversation; the equipment profile and active inventory were not rewritten.
            await expect(await say("Give me alternatives for cable leg curls")).to_contain_text("Option 1:")
            await expect(await say("The dumbbells are taken")).to_contain_text("leg curl (machine)")
            await expect(await say("option one")).to_contain_text("For this workout only")
            assert await read()==before
            assert await page.evaluate("()=>RWDB.get('kv','state')")==state_before
        if mode in ("typed","voice"):
            original=(await reply.inner_text()).strip()
            await expect(await say("the second one")).to_contain_text("That option wasn’t offered")
            assert await read()==before
            await expect(await say("yes")).to_contain_text("No option is waiting for approval",timeout=2500)
            assert await read()==before
            reviewed_again=await say("Dumbbell leg curls")
            await expect(reviewed_again).to_contain_text("For this workout only")
            assert (await reviewed_again.inner_text()).strip()==original
            assert await read()==before
        if mode=="stale":
            await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');s.profile.avoid='leg curl';await RWDB.put('kv','state',s)}""")
        reply=await say("Yeah, that sounds good" if mode=="voice" else "Yes")
        if mode=="stale":
            await expect(reply).to_contain_text("Nothing changed")
            assert await read()==before
        else:
            await expect(reply).to_contain_text("Swapped only the remaining")
            after=await read()
            src,dst,sibling=after[0]["exercises"]
            assert src["sets"]==before[0]["exercises"][0]["sets"][:1]
            assert dst["uid"] != src["uid"]
            assert dst["sets"][0]["id"]=="open" and dst["name"] not in ("Standing cable leg curl (ankle strap)","Romanian deadlift (barbell)")
            assert sibling==before[0]["exercises"][1] and after[1:]==before[1:]
            if mode=="typed":
                await expect(await say("Did that swap save?")).to_contain_text("Last verified swap",timeout=2500)
                assert await read()==after
                await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');w.name='Changed in another window';await RWDB.put('kv','active',w)}""")
                after_peer=await read()
                await expect(await say("What did you swap?")).to_contain_text("no longer verify the last swap")
                assert await read()==after_peer
            if mode=="gear-revise":
                assert "leg curl (machine)" in dst["name"].lower()
                assert after[0]["equipmentToday"]==before[0]["equipmentToday"]
            if mode=="profile-gear-only":
                assert "dumbbell" in dst["name"].lower()
    assert not traffic and not errors,(traffic,errors)
    await ctx.close()

async def exact_delegated_substitute(browser, mode="saved"):
    """Ranked local recommendation never grants approval to mutate the workout."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    traffic=[]
    async def loopback(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            traffic.append((r.request.method,r.request.url));return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await r.continue_()
    await ctx.route("**/*",loopback)
    page=await ctx.new_page()
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate("""async()=>{
      const n=Date.now(),s=window.__rw.state.S;
      s.activeProgramId='delegated-plan';s.startDate='2026-12-07';
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,guideAutoStart:false,automaticWorkoutReviews:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('programs','delegated-plan',{id:'delegated-plan',name:'Plan',weeksTotal:1,blocks:[]});
      await RWDB.put('kv','active',{id:'delegated-bench',programId:'delegated-plan',name:'Workout',start:n-120000,swaps:[],
        equipmentToday:{version:1,available:['bb','db','bn','cb','mc','rk']},
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:2,reps:'8',rest:120},sets:[{id:'saved',t:'n',done:true,at:n-30000,r:'8',w:'135',u:'lb'},
            {id:'open',t:'n',done:false,r:'',w:'',u:'lb'}]},
          {uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',sets:[{id:'sibling',t:'n',done:false}]}]});
    }""")
    await page.reload()
    async def say(text):
        await expect(field).to_be_visible()
        answers=page.locator("#chat .msg.a")
        i=await answers.count()
        await field.fill(text)
        await field.press("Enter")
        await expect(answers.nth(i)).to_be_visible()
        return answers.nth(i)
    data=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('programs'),RWDB.all('sessions')])")
    before=await data()
    offer=await say("Barbell bench press is taken")
    await expect(offer).to_contain_text("Which one?")
    buttons=offer.locator("[data-act=coachChoice]")
    names=await buttons.all_text_contents()
    assert len(names)>=2,names
    review=await say("Whatever you think")
    await expect(review).to_contain_text(names[0])
    await expect(review).to_contain_text("This workout only")
    approve=review.get_by_role("button",name="Confirm this substitute",exact=True)
    await expect(approve).to_be_visible()
    assert await data()==before
    if mode=="decline":
        review=await say("No")
        await expect(review).to_contain_text(names[1])
        approve=review.get_by_role("button",name="Confirm this substitute",exact=True)
        await expect(approve).to_be_visible()
        assert await data()==before
    chosen=names[1 if mode=="decline" else 0]
    await approve.evaluate("(b)=>b.click()")
    assert await data()==before
    answer=await say("Yes")
    await expect(answer).to_contain_text("Use Confirm this substitute")
    assert await data()==before
    if mode=="other-topic":
        await say("How long has my workout been running?")
    if mode=="stale":
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');w.exercises[0].sets[1].w='125';
          await RWDB.put('kv','active',w);}""")
        before=await data()
    if mode in ("profile","program"):
        await page.evaluate("""mode=>{
          const compare=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=async(...args)=>{
            if(mode==='profile'){
              const state=await RWDB.get('kv','state');
              state.profile={...state.profile,limits:['no pressing']};
              await RWDB.put('kv','state',state);
            }else{
              const p=await RWDB.get('programs','delegated-plan');
              p.preferences={avoid:'pressing'};
              await RWDB.put('programs','delegated-plan',p);
            }
            window.heldRankedRecords=await Promise.all([RWDB.get('kv','active'),RWDB.all('programs'),RWDB.all('sessions')]);
            return compare(...args);
          };
        }""",mode)
    await approve.click()
    if mode in ("stale","profile","program","other-topic"):
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Nothing was saved")
        assert await data()==(await page.evaluate("()=>heldRankedRecords") if mode in ("profile","program") else before)
    else:
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Swapped")
        after=await data()
        src,dst,sibling=after[0]["exercises"]
        assert src["sets"]==before[0]["exercises"][0]["sets"][:1]
        assert dst["name"]==chosen and len(dst["sets"])==1 and dst["sets"][0]["id"]=="open" and not dst["sets"][0]["done"]
        assert sibling==before[0]["exercises"][1] and after[1:]==before[1:]
        await page.reload()
        await expect(field).to_be_visible()
        assert await data()==after
    assert not traffic,traffic
    await ctx.close()


async def exact_named_swap_with_rest(browser):
    """Named open-set swaps use the current inventory and never take over lifting rest."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    traffic=[]
    async def loopback(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            traffic.append((r.request.method,r.request.url));return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await r.continue_()
    await ctx.route("**/*",loopback)
    await ctx.add_init_script("""window.__restSwapBridge=[];window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:m=>__restSwapBridge.push(JSON.parse(m))};""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate("""async()=>{
      const now=Date.now(), s=(await RWDB.get('kv','state'))??window.__rw.state.S;
      s.activeProgramId='named-swap-guard';s.startDate='2026-12-07';
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,liveVoiceConsent:false,guideAutoStart:true,guideSpoken:false,automaticWorkoutReviews:false});
      await RWDB.put('kv','state',s);
      const move=(id,ex)=>({exId:id,ex,kind:'main',sets:2,reps:'8',rest:120});
      await RWDB.put('programs','named-swap-guard',{id:'named-swap-guard',name:'Named swap plan',weeksTotal:1,
        blocks:[{name:'Current',weeks:[1],days:[{dow:1,name:'Strength',items:[
          move('barbell-bench-press','Barbell bench press'),move('barbell-back-squat','Barbell back squat')]}]}]});
      await RWDB.put('kv','active',{id:'swap-rest-live',programId:'named-swap-guard',wk:1,dow:1,name:'Active exact rest',
        start:now-180000,restEnd:now+90000,restFor:'Barbell bench press',restSource:{exercise:'bench',set:'recorded',at:now-30000},
        swaps:[],equipmentToday:{version:1,gym:{id:'home',label:'Home'},available:['bb','bn','rk']},
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:2,reps:'8',rest:120},sets:[
            {id:'recorded',t:'n',done:true,r:'8',w:'135',u:'lb',at:now-30000,feedback:{note:'Confirmed exact effort',effort:'hard'}},
            {id:'open',t:'n',done:false,r:'',w:'',u:'lb'}]}]});
    }""")
    await page.reload()
    async def say(text):
        # Let this route finish rehydrating its saved transcript after reload.
        await expect(field).to_be_visible()
        answers=page.locator("#chat .msg.a")
        idx=await answers.count()
        await field.fill(text)
        await field.press("Enter")
        await expect(answers.nth(idx)).to_be_visible()
        return answers.nth(idx)
    read=lambda:page.evaluate("""()=>Promise.all([RWDB.get('kv','active'),RWDB.all('programs'),RWDB.all('sessions')])""")
    request="Replace Barbell bench press with Dumbbell bench press in this workout only"
    refused_before=await read()
    refused=await say(request)
    await expect(refused).to_contain_text("needs equipment you don't have here")
    await expect(refused.locator("[data-act=coachChangeConfirm]")).to_have_count(0)
    assert await read()==refused_before
    missing=await say("Replace Barbell back squat with Dumbbell bench press in this workout only")
    await expect(missing).to_contain_text("one exact exercise in this workout")
    await expect(missing.locator("[data-act=coachChangeConfirm]")).to_have_count(0)
    assert await read()==refused_before
    fuzzy=await say("Replace press with Dumbbell bench press in this workout only")
    await expect(fuzzy).to_contain_text("one exact exercise in this workout")
    await expect(fuzzy.locator("[data-act=coachChangeConfirm]")).to_have_count(0)
    assert await read()==refused_before

    for paused in (False,True):
        base=copy.deepcopy(refused_before[0])
        base["equipmentToday"]["available"].append("db")
        if paused:
            base["restEnd"]=0
            base["restPausedMs"]=90000
        await page.evaluate("w=>RWDB.put('kv','active',w)",base)
        await page.reload()
        snapshot=await read()
        await page.evaluate("""() => {
          const el=document.createElement("output"); el.id="guidedStatus";
          document.body.appendChild(el);
          window.editCues=[];
          new MutationObserver(() => editCues.push(el.textContent)).observe(el,{childList:true,subtree:true});
        }""")
        related_bridge="()=>window.__restSwapBridge.filter(row=>['restStart','restCancel','guidedListen'].includes(row.type))"
        bridge=await page.evaluate(related_bridge)
        preview=await say(request)
        await expect(preview).to_contain_text("remaining set")
        confirm=preview.get_by_role("button",name="Make this change",exact=True)
        await expect(confirm).to_be_visible()
        assert await read()==snapshot
        await preview.get_by_role("button",name="Cancel",exact=True).click()
        await expect(preview).to_contain_text("Cancelled")
        assert await read()==snapshot

        card=await say(request)
        confirm=card.get_by_role("button",name="Make this change",exact=True)
        await expect(confirm).to_be_visible()
        # A refused typed replacement explicitly retires the older active
        # replacement instead of letting either its card or bare assent apply.
        invalid=await say("Replace Barbell back squat with Dumbbell bench press in this workout only")
        await expect(invalid).to_contain_text("one exact exercise in this workout")
        await expect(confirm).to_have_count(0)
        await say("yes")
        assert await read()==snapshot

        card=await say(request)
        confirm=card.get_by_role("button",name="Make this change",exact=True)
        await confirm.click()
        undo=card.get_by_role("button",name="Undo",exact=True)
        await expect(undo).to_be_visible()
        after=await read()
        assert after[1:]==snapshot[1:]
        assert {k:v for k,v in after[0].items() if k not in ("exercises","adjustLog")}=={k:v for k,v in snapshot[0].items() if k!="exercises"}
        source, replacement=after[0]["exercises"]
        assert source=={**snapshot[0]["exercises"][0],"sets":snapshot[0]["exercises"][0]["sets"][:1]}
        assert replacement["exId"]=="dumbbell-bench-press" and replacement["sets"][0]["id"]=="open"
        assert not replacement["sets"][0]["done"] and not replacement["sets"][0]["w"]
        assert await page.evaluate(related_bridge)==bridge
        assert await page.evaluate("()=>editCues.filter(s=>s.includes('Dumbbell bench press'))")==[], await page.evaluate("()=>editCues")
        if paused:
            assert await page.evaluate("()=>editCues.some(s=>s.includes('Resume or skip it'))")
        await undo.click()
        await expect(undo).to_have_count(0)
        assert await read()==snapshot
    # New run: hold through trusted save, then let the real live clock expire.
    restored=copy.deepcopy(refused_before[0])
    restored["equipmentToday"]["available"].append("db")
    await page.evaluate("w=>RWDB.put('kv','active',w)",restored)
    await page.reload()
    await page.evaluate("""() => {
      const el=document.createElement("output"); el.id="guidedStatus";
      document.body.appendChild(el);
      window.editCues=[];
      new MutationObserver(() => editCues.push(el.textContent)).observe(el,{childList:true,subtree:true});
    }""")
    card=await say(request)
    await card.get_by_role("button",name="Make this change",exact=True).click()
    await expect(card.get_by_role("button",name="Undo",exact=True)).to_be_visible()
    assert await page.evaluate("()=>editCues.filter(s=>s.includes('Dumbbell bench press'))")==[], await page.evaluate("()=>({editCues, deadline:window.__rw.restEnd()})")
    await page.clock.set_fixed_time("2026-12-07T12:01:31Z")
    await page.wait_for_function("()=>window.__rw.restEnd()===0")
    await page.wait_for_function("()=>editCues.some(s=>s.includes('Dumbbell bench press'))")
    await page.wait_for_timeout(500)
    assert len(await page.evaluate("()=>editCues.filter(s=>s.includes('Dumbbell bench press'))"))==1
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    await page.evaluate("w=>RWDB.put('kv','active',w)",restored)
    await page.reload()
    stale_card=await say(request)
    stale_button=stale_card.get_by_role("button",name="Make this change",exact=True)
    await expect(stale_button).to_be_visible()
    # Exact persisted equipment can change while the in-memory review is open.
    await page.evaluate("""async()=>{
      const w=await RWDB.get('kv','active');
      w.equipmentToday.available=w.equipmentToday.available.filter(key=>key!=='db');
      await RWDB.put('kv','active',w);
    }""")
    changed_gear=await read()
    await stale_button.click()
    await expect(stale_card).to_contain_text("Not saved")
    await expect(page.locator("[data-act=coachChangeConfirm]")).to_have_count(0)
    assert await read()==changed_gear
    await page.evaluate("""async()=>{
      const w=await RWDB.get('kv','active');
      w.equipmentToday.available.push('db');
      w.phaseTimer={version:1,phase:'cooldown',target:120,elapsed:0,status:'running',startedAt:Date.now()};
      await RWDB.put('kv','active',w);
    }""")
    await page.reload()
    with_phase=await read()
    blocked_phase=await say(request)
    await expect(blocked_phase).to_contain_text("Finish or close the active cardio or phase timer")
    await expect(blocked_phase.locator("[data-act=coachChangeConfirm]")).to_have_count(0)
    assert await read()==with_phase
    assert not traffic and not errors,(traffic,errors)
    await ctx.close()
    print("  ok checked named active replacement preserves exact running/paused rest, completed records, cancel and Undo")


async def exact_cardio_split_source_duration(browser):
    """An explicit source duration is selection criteria, never an estimate or retarget."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block",timezone_id="UTC")
    blocked=[]
    async def local_only(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            blocked.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    async def seed(minutes):
        await page.evaluate("""async minutes=>{
          const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
          Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,liveVoiceConsent:false,guideAutoStart:false,automaticWorkoutReviews:false});
          s.profile.equipment=['el','bk','rw','tm'];s.activeProgramId='source-duration-plan';
          s.startDate='2026-12-07';s.dayOverrides={};delete s.pause;
          await RWDB.put('kv','state',s);
          const machine=(min,note)=>({exId:'elliptical-steady',ex:'Elliptical — steady',kind:'cardio',
            sets:1,reps:min+' min',rest:0,note});
          await RWDB.put('programs','source-duration-plan',{id:'source-duration-plan',name:'Scope fixture',weeksTotal:3,
            blocks:[{name:'Current and 20-minute Mondays',weeks:[1,2],days:[{dow:1,name:'Monday conditioning',items:[machine(20,'shorter Monday')]}]},
            {name:'Later 30-minute Monday',weeks:[3],days:[{dow:1,name:'Monday conditioning',items:[machine(30,'longer Monday')]}]}]});
          const exercises=minutes.map((min,i)=>{const item=machine(min,'source-'+min);return {
            uid:'source-'+min,exId:item.exId,name:item.ex,kind:item.kind,target:{sets:1,reps:item.reps,note:item.note,rest:0},
            sets:[{id:'source-row-'+i,t:'n',done:false,min:'',dist:''}]};});
          await RWDB.put('kv','active',{id:'source-duration-workout',name:'Active conditioning',start:Date.now()-120000,swaps:[],exercises});
        }""",minutes)
        await page.reload()
        await expect(field).to_be_visible()
    read=lambda:page.evaluate("""()=>Promise.all([RWDB.get('kv','active'),
      RWDB.get('programs','source-duration-plan'),RWDB.all('sessions')])""")
    approval=page.locator('[data-act="coachChangeConfirm"]')
    async def say(text):
        # The previous turns rehydrate before the input becomes usable.
        await expect(field).to_be_visible()
        answers=page.locator("#chat .msg.a")
        prior=await answers.count()
        await field.fill(text)
        await field.press("Enter")
        await expect(answers).to_have_count(prior+1)
        return answers.last

    active_request="Split the 20-minute elliptical block into elliptical, bike, and row machine in this workout only"
    # A refused split must not make a bare assent apply an older card.
    await seed([20,15])
    await page.evaluate("""async()=>{
      const workout=await RWDB.get('kv','active'), [elliptical,bike]=workout.exercises;
      Object.assign(elliptical.sets[0],{done:true,min:'20',at:Date.now()-60000});
      Object.assign(bike,{exId:'spin-bike-steady',name:'Spin bike — steady'});
      await RWDB.put('kv','active',workout);
    }""")
    await page.reload()
    await expect(field).to_be_visible()
    before_refusal=await read()
    await say("Set the bike block to 12 minutes this workout only")
    await expect(approval).to_have_count(1)
    refused=await say(active_request)
    await expect(refused).to_contain_text("already logged")
    assert await read()==before_refusal, "refusing a completed block never writes"
    await say("yes")
    assert await read()==before_refusal, "bare yes after a refused split must not apply the older bike card"
    await say("no")
    assert await read()==before_refusal, "bare no after a refused split must not apply the older bike card"
    await expect(approval).to_have_count(1)
    await approval.click()
    await page.locator('[data-act="coachChangeUndo"]').last.wait_for()
    bike_edited=await read()
    assert bike_edited[0]["exercises"][0]==before_refusal[0]["exercises"][0]
    assert bike_edited[0]["exercises"][1]["target"]["reps"]=="12 min" and bike_edited[1:]==before_refusal[1:], "explicit original review still changes only the bike"
    await page.locator('[data-act="coachChangeUndo"]').last.click()
    await expect(page.locator("#chat .msg.a").last).to_contain_text("back the way it was")
    assert await read()==before_refusal

    await say("Set the bike block to 14 minutes this workout only")
    await expect(approval).to_have_count(1)
    refused_timing=await say("Set the elliptical block to 18 minutes this workout only")
    await expect(refused_timing).to_contain_text("already has logged work")
    reminder=await say("What time are my workout reminders?")
    await expect(reminder).to_contain_text("Workout reminders")
    await say("yes")
    await say("no")
    await expect(approval).to_have_count(1)
    assert await read()==before_refusal, "a refused one-off timing edit also fences bare yes/no after an intervening answer"

    # Today's scheduled workout and an unfinished workout from yesterday
    # both contain the exact machine and duration. They are not the same scope.
    await seed([10,20])
    await page.evaluate("""async()=>{
      const workout=await RWDB.get('kv','active');
      workout.start=Date.now()-86400000;
      workout.exercises.unshift({uid:'logged-sibling',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
        sets:[{id:'logged-1',t:'n',done:true,r:'8',w:'135',u:'lb',at:workout.start+30000}]});
      await RWDB.put('kv','active',workout);
    }""")
    await page.reload()
    before=await read()
    await say("Set the last elliptical block to 12 minutes this workout only")
    await expect(approval).to_have_count(1)
    old=await approval.get_attribute("data-id")
    today_request=active_request.replace("in this workout only","today only")
    refused=await say(today_request)
    await expect(refused).to_contain_text("not today’s workout")
    await expect(approval).to_have_count(0)
    assert await page.locator(f'[data-change="{old}"]').count()==1, "older proposal remains visible only as a retired record"
    await say("yes")
    await say("no")
    assert await read()==before, "date refusal cannot edit the old workout, plan, or History"

    choices=await say(today_request.removesuffix(" today only"))
    await expect(choices).to_contain_text("Choose")
    refused_followup=await say("Today only")
    await expect(refused_followup).to_contain_text("not today’s workout")
    await expect(approval).to_have_count(0)
    assert await read()==before

    current=await say(active_request)
    await expect(current).to_contain_text("This workout only")
    await expect(approval).to_have_count(1)
    await approval.click()
    await page.locator('[data-act="coachChangeUndo"]').last.wait_for()
    edited,plan,history=await read()
    assert edited["exercises"][:2]==before[0]["exercises"][:2], "logged strength and unrelated cardio are exact"
    assert [(row["exId"],row["target"]["reps"]) for row in edited["exercises"][2:]]==[
        ("elliptical-steady","7 min"),("spin-bike-steady","7 min"),("rowing-machine-steady","6 min")]
    assert plan==before[1] and history==before[2]
    await page.locator('[data-act="coachChangeUndo"]').last.click()
    await expect(page.locator("#chat .msg.a").last).to_contain_text("back the way it was")
    assert await read()==before

    await seed([10,20])
    before=await read()
    answer=await say(today_request)
    await expect(approval).to_have_count(1)
    await expect(answer).to_contain_text("7 min")
    await expect(answer).to_contain_text("6 min")
    assert await read()==before
    await approval.click()
    await page.locator('[data-act="coachChangeUndo"]').last.wait_for()
    edited,plan,history=await read()
    assert edited["exercises"][0]==before[0]["exercises"][0]
    assert [(row["exId"],row["target"]["reps"]) for row in edited["exercises"][1:]]==[
        ("elliptical-steady","7 min"),("spin-bike-steady","7 min"),("rowing-machine-steady","6 min")]
    assert plan==before[1] and history==before[2]
    await page.locator('[data-act="coachChangeUndo"]').last.click()
    await expect(page.locator("#chat .msg.a").last).to_contain_text("back the way it was")
    assert await read()==before

    # A valid same-day review cannot follow the workout into the next day.
    await say(today_request)
    await expect(approval).to_have_count(1)
    await page.clock.set_fixed_time("2026-12-08T00:00:05Z")
    await approval.click()
    await expect(page.locator("#chat .msg.a").last).to_contain_text("no longer for today’s workout")
    await expect(approval).to_have_count(0)
    assert await read()==before
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")

    await seed([30])
    mismatch=await read()
    answer=await say(active_request)
    await expect(approval).to_have_count(0)
    await expect(answer).to_contain_text("20")
    assert await read()==mismatch

    answer=await say("Split Monday's 20-minute elliptical block into elliptical, bike, and row machine going forward")
    await expect(approval).to_have_count(0)
    await expect(answer).to_contain_text("20")
    assert await read()==mismatch, "later unequal Monday must not allow a partial future edit"

    await page.evaluate("""async()=>{
      const id='source-duration-plan', program=await RWDB.get('programs',id);
      program.blocks[1].days[0].items[0].reps='20 min';
      await RWDB.put('programs',id,program);
    }""")
    await page.reload()
    await expect(field).to_be_visible()
    recurring=await read()
    answer=await say("Split Monday's 20-minute elliptical block into elliptical, bike, and row machine going forward")
    await expect(approval).to_have_count(1)
    await expect(answer).to_contain_text("Future Monday")
    assert await read()==recurring
    await approval.click()
    await page.locator('[data-act="coachChangeUndo"]').last.wait_for()
    current,saved,history=await read()
    assert current==recurring[0] and history==recurring[2]
    for block in saved["blocks"]:
        expected=["20 min"] if 1 in block["weeks"] else ["7 min","7 min","6 min"]
        assert [row["reps"] for row in block["days"][0]["items"]]==expected,block
    await page.locator('[data-act="coachChangeUndo"]').last.click()
    await expect(page.locator("#chat .msg.a").last).to_contain_text("back to the previous version")
    restored=await read()
    assert restored[0]==recurring[0] and restored[1]["blocks"]==recurring[1]["blocks"] and restored[2]==recurring[2]
    assert not blocked and not errors,(blocked,errors)
    await ctx.close()
    print("  ok named split resolves the stated 20 minutes, refuses 30, and never partially edits mismatched Mondays")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True)
        ai, cloud = [], {"reply":"Fixture advice."}
        async def route(r):
            url = r.request.url
            if not url.startswith(BASE + "/"): return await r.abort()          # paid providers and the internet are blocked
            if url.endswith("/api/health"): return await r.fulfill(json={"ok":True, "ai":True, "provider":"openai", "passcode":False})
            if "/api/ai" in url or "/api/voice" in url or "/api/live-coach" in url or "/api/guided-voice" in url:
                ai.append({"url":url, "body":r.request.post_data_json})
                is_coach = "/api/ai" in url and (r.request.post_data_json or {}).get("task") == "coach"
                reply = (cloud["reply"].pop(0) if is_coach else "Fixture advice.") if isinstance(cloud["reply"], list) else cloud["reply"]
                if isinstance(cloud["reply"], list) and not cloud["reply"]: cloud["reply"] = "Fixture advice."
                return await r.fulfill(json={"text":reply})
            await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200])); page.on("console", lambda m: "coach-retry" in m.text and print("CONSOLE", m.text[:400]))
        await page.goto(BASE); await page.wait_for_timeout(400)
        await page.evaluate(SEED)
        await page.goto(BASE + "/#coach"); await page.reload(); await page.wait_for_timeout(800)

        async def say(text):
            await page.locator("#coachIn").fill(text)
            await page.locator("#coachForm button.pri").click()
            await page.wait_for_timeout(600)
            return await page.evaluate("()=>{const m=[...document.querySelectorAll('#chat .msg.a')].at(-1);return m?m.innerText.replace(/\\s+/g,' '):''}")
        async def tap(act):
            await page.locator(f"[data-act={act}]").last.click(); await page.wait_for_timeout(700)
            return await page.evaluate("()=>{const m=[...document.querySelectorAll('#chat .msg.a')].at(-1);return m?m.innerText.replace(/\\s+/g,' '):''}")
        db = lambda expr: page.evaluate(f"async()=>{{{expr}}}")
        prog = lambda: db("return (await RWDB.get('programs','cp'))")

        print("Understanding (1–3)")
        r = await say("Can you make changes to my exercise plan?")
        check("Yes, I can change it" in r and "Replace barbell squats" in r, "1 understands 'Can you make changes to my exercise plan?'")
        r = await say("Can u make changes to my exercise plan?")
        check("Yes, I can change it" in r, "2 understands 'Can u make changes…'")
        r = await say("Can you edit my workout?")
        check("one you already did, today’s, an upcoming one, or your whole program" in r and await page.locator("[data-act=coachChoice]").count() == 4, "3 asks which workout when the scope is unclear")
        r = await say("A past workout")
        check("Tell me what to fix" in r, "3 scope answer continues the conversation")
        check(not ai, "no AI request for any of that")

        print("Past workouts (4–6, 17, 20, 22, 24)")
        untouched = await db("return JSON.stringify(await RWDB.get('sessions','u'))")
        r = await say("Coach, yesterday on my second bench press set, I did 225 pounds for eight reps, not 205.")
        check("I found yesterday’s Barbell bench press. You recorded 8 reps at 205 pounds for set 2. I’ll correct that to 8 reps at 225 pounds. Is that right?" in r, "4 restates the record and the correction before saving")
        check(await db("return (await RWDB.get('sessions','y')).exercises[0].sets[1].w") == "205", "4 nothing saved before confirmation")
        r = await say("yes")
        y = await db("return await RWDB.get('sessions','y')")
        check(y["exercises"][0]["sets"][1]["w"] == "225" and y["volumeLb"] == 205*8*2 + 225*8, "4 correction saved and volume recalculated")
        check("Corrected and saved" in r and "your plan didn’t change" in r, "4 confirms exactly what changed")
        check((await prog())["blocks"][0]["days"][1]["items"][0].get("load", "") == "", "4 history correction doesn't change future prescriptions")
        r = await say("yesterday my treadmill run was 3.1 miles not 2.8")
        check("distance" in r.lower() and "3.1 mi" in r, "5 proposes a cardio correction")
        await tap("coachChangeConfirm")
        check(await db("return (await RWDB.get('sessions','y')).exercises[1].sets[0].dist") == "3.1 mi", "5 cardio distance corrected")
        r = await say("add a note to yesterday's bench press: my grip gave out before my chest")
        await say("yes")
        check(await db("return (await RWDB.get('sessions','y')).exercises[0].feedback.note") == "my grip gave out before my chest", "6 feedback saved on the right exercise")
        check(await db("return JSON.stringify(await RWDB.get('sessions','u'))") == untouched, "17 unrelated history untouched")
        r = await say("yesterday on my second bench press set i did 2500 lb for 8 reps")
        check("up to 2000" in r and await page.locator("[data-act=coachChangeConfirm]").count() == 0, "20 unrealistic values rejected without a proposal")
        await page.goto(BASE + "/#session/y"); await page.wait_for_timeout(600)
        check("225" in await page.locator("main").inner_text(), "24 History screen shows the corrected set")
        await page.reload(); await page.wait_for_timeout(600)
        check(await db("return (await RWDB.get('sessions','y')).exercises[0].sets[1].w") == "225", "22 survives closing and reopening")
        await page.goto(BASE + "/#coach"); await page.wait_for_timeout(500)

        print("Future plan (3, 12–15, 19, 21, 24)")
        r = await say("replace barbell squats with leg press")
        check("today’s workout only, tomorrow, one week, or all future workouts" in r, "3 asks today, tomorrow, a week or all future")
        before = json.dumps(await prog())
        r = await say("Tomorrow")
        check(await page.locator("[data-act=coachChangeConfirm]").count() >= 1 and "tomorrow only" in r.lower(), "12 proposal scoped to tomorrow")
        await tap("coachChangeCancel")
        check(json.dumps(await prog()) == before, "19 cancel changes nothing")
        r = await say("replace barbell squats with hack squat for good")
        r = await tap("coachChangeConfirm")
        p1 = await prog()
        squats = [i for b in p1["blocks"] for d in b["days"] for i in d["items"] if i["exId"] == "back-squat"]
        hacks = [i for b in p1["blocks"] for d in b["days"] for i in d["items"] if i["exId"] == "hack-squat-machine"]
        future_weeks = [b["weeks"] for b in p1["blocks"] if any(i["exId"] == "hack-squat-machine" for d in b["days"] for i in d["items"])]
        check(hacks and all(i["load"] == "" for i in hacks) and min(w[0] for w in future_weeks) >= 1, "14 permanently replaced in future weeks, old load not copied")
        check(p1["revisions"][0]["label"].startswith("Coach:"), "14 previous version kept in Edit history")
        await page.goto(BASE + "/#plan"); await page.wait_for_timeout(500)
        check("Hack squat" in await page.locator("main").inner_text(), "24 Plan screen shows the change")
        await page.goto(BASE + "/#coach"); await page.wait_for_timeout(500)
        r = await tap("coachChangeUndo")
        check(json.dumps((await prog())["blocks"]) == json.dumps(json.loads(before)["blocks"]), "19 undo restores the previous plan")
        r = await say("replace barbell squats with hack squat next week")
        await tap("coachChangeConfirm")
        p2 = await prog()
        one = [b for b in p2["blocks"] if len(b["weeks"]) == 1 and any(i["exId"] == "hack-squat-machine" for d in b["days"] for i in d["items"])]
        others = [b for b in p2["blocks"] if b not in one]
        check(len(one) == 1 and not any(i["exId"] == "hack-squat-machine" for b in others for d in b["days"] for i in d["items"]), "13 only one training week changed")
        await tap("coachChangeUndo")
        r = await say("replace barbell squats with hack squat tomorrow")
        await tap("coachChangeConfirm")
        p3 = await prog()
        changed_days = [(b["weeks"], d["name"]) for b in p3["blocks"] for d in b["days"] if any(i["exId"] == "hack-squat-machine" for i in d["items"])]
        check(len(changed_days) == 1 and len(changed_days[0][0]) == 1, "12 tomorrow only: one day of one week")
        await tap("coachChangeUndo")
        r = await say("Change my five-day workout program to four days")
        await tap("coachChangeConfirm")
        p4 = await prog()
        build = [b for b in p4["blocks"] if 2 in b["weeks"] or 3 in b["weeks"]][0]
        mains = [i["exId"] for d in build["days"] for i in d["items"] if i["kind"] in ("main", "cardio")]
        check(len(build["days"]) == 4 and all(x in mains for x in ["back-squat", "barbell-bench-press", "standing-overhead-press-barbell", "treadmill-run"]), "15 five days become four and no main lift is lost")
        await tap("coachChangeUndo")
        # The same change said as "make my plan 4 days a week"
        r = await say("make my plan 4 days a week")
        await tap("coachChangeConfirm")
        p5 = await prog()
        build = [b for b in p5["blocks"] if 2 in b["weeks"] or 3 in b["weeks"]][0]
        check(len(build["days"]) == 4, "15b “make my plan 4 days a week” makes four days")
        await tap("coachChangeUndo")
        # Failed save: the write is refused; Coach must not claim success.
        await page.evaluate("()=>{window.__realPut=RWDB.compareAndPutProgram;RWDB.compareAndPutProgram=async()=>false;}")
        before = json.dumps(await prog())
        await say("replace barbell squats with hack squat for good")
        r = await tap("coachChangeConfirm")
        recent = await page.evaluate("()=>[...document.querySelectorAll('#chat .msg.a')].slice(-3).map(m=>m.innerText).join(' ')")
        check("Nothing was saved" in recent and "Saved to your plan" not in recent and json.dumps(await prog()) == before, "21 a failed save is reported, never confirmed")
        await page.evaluate("()=>{RWDB.compareAndPutProgram=async()=>{throw new Error('disk full')};}")
        await say("replace barbell squats with hack squat for good")
        r = await tap("coachChangeConfirm")
        check("Nothing was saved" in r and "Saved" not in r.split("Nothing was saved")[1], "21 a storage error is reported, never confirmed")
        await page.evaluate("()=>{RWDB.compareAndPutProgram=window.__realPut;}")

        print("Recorded feedback (16)")
        progression_calls=len(ai)
        r = await say("I think my current program is too easy")
        check("235 lb" not in r and "Barbell bench press" in r and "don’t point to a change" in r,
              "16 unlike working weights cannot justify adding load")
        fixture_original=await page.evaluate("""async()=>{
          const entries=await Promise.all(["y","o"].map(id=>RWDB.get('sessions',id)));
          for(const row of entries){
            const next=structuredClone(row), e=next.exercises[0];
            e.feedback={note:"That was easy",effort:"easy"};
            for(const z of e.sets)Object.assign(z,{w:"225",u:"lb",r:"8",rpe:"7",done:true,t:"n"});
            await RWDB.put('sessions',row.id,next);
          }
          return entries;
        }""")
        r=await say("I think my current program is too easy")
        check("couldn’t find an upcoming planned load" in r and "235 lb" not in r, f"16 blank plan loads never get a guessed increase: {r}")
        prior_program=await page.evaluate("""async()=>{
          const original=await RWDB.get("programs","cp"), next=structuredClone(original);
          for(const b of next.blocks)for(const d of b.days)for(const item of d.items)
            if(item.exId==="barbell-bench-press")Object.assign(item,{load:"225 lb",reps:"6-8",sets:3});
          await RWDB.put("programs","cp",next);
          return original;
        }""")
        await page.reload()
        await expect(page.locator("#coachIn")).to_be_visible()
        feedback_plan_before=await prog()
        r=await say("I think my current program is too easy")
        check("barbell bench press" in r.lower() and "235 lb" in r.lower() and "felt easy" in r.lower() and "only" in r.lower(), "16 uses two comparable completed sessions to review one exact upcoming bench")
        check(await prog()==feedback_plan_before, "16 reviewing the increase doesn't save it")
        await page.evaluate("""()=>{
          window.realProgressionWrite=RWDB.compareAndPutFeedbackProgram;
          RWDB.compareAndPutFeedbackProgram=async (...args)=>{
            const row=await RWDB.get('sessions','y'), next=structuredClone(row);
            window.lastFeedbackFixture=row;
            next.exercises[0].sets[0].feedback={effort:"pain",note:""};
            await RWDB.put('sessions',row.id,next);
            return window.realProgressionWrite(...args);
          };
        }""")
        r=await tap("coachChangeConfirm")
        check("saved training evidence, equipment or schedule changed" in r and await prog()==feedback_plan_before,
              "16 feedback arriving immediately before the transaction blocks the earlier increase")
        await page.evaluate("""async()=>{
          RWDB.compareAndPutFeedbackProgram=window.realProgressionWrite;
          await RWDB.put('sessions','y',window.lastFeedbackFixture);
        }""")
        r=await say("I think my current program is too easy")
        check("235 lb" in r, "16 a fresh valid review is still offered")
        await tap("coachChangeConfirm")
        edited_progress=await prog()
        adjusted=[(b["weeks"],d["dow"]) for b in edited_progress["blocks"] for d in b["days"] for i in d["items"]
                  if i["exId"]=="barbell-bench-press" and i["load"]=="235 lb"]
        check(len(adjusted)==1 and len(adjusted[0][0])==1,"16 only the reviewed day in one week changes")
        await tap("coachChangeUndo")
        plan_after_undo=await prog()
        check(plan_after_undo["blocks"]==feedback_plan_before["blocks"],"16 undo restores the exact target blocks")
        saved_gym_profiles=await page.evaluate("""async()=>{
          const rows=await RWDB.get('kv','gymProfiles');
          for(const id of ["y","o"]){
            const entry=await RWDB.get('sessions',id);
            entry.equipmentToday={version:1,gym:{id:"home",label:"Home"},available:["bb","bn","rk"]};
            await RWDB.put('sessions',id,entry);
          }
          await RWDB.put('kv','gymProfiles',rows.map(row=>row.id==="home"?{...row,loadLimits:[
             {exerciseId:"barbell-bench-press",basis:"",weight:225,unit:"lb"}
          ]}:row));
          return rows;
        }""")
        r=await say("I think my current program is too easy")
        check("exceed your recorded equipment limit" in r and "235 lb" not in r and await prog()==plan_after_undo,
              f"16 a matched saved-gym cap overrides a comparable progression signal: {r}")
        await page.evaluate("async rows=>await RWDB.put('kv','gymProfiles',rows)",saved_gym_profiles)
        await page.evaluate("async list=>{for(const row of list)await RWDB.put('sessions',row.id,row);}",fixture_original)
        await page.evaluate("async program=>RWDB.put('programs','cp',program)",prior_program)
        await page.reload()
        check(len(ai)==progression_calls,"16 positive, negative and stale reviews stayed on device")

        print("Workout in progress (7–11, 18, 23, 26)")
        await page.evaluate(ACTIVE); await page.reload(); await page.wait_for_timeout(800)
        # Owner report: Coach couldn't edit the workout in progress from its own advice. A "today" proposal opens the
        # same review sheet as Adjust today; Accept changes the open workout and never the saved plan.
        plan_before = json.dumps((await prog())["blocks"])
        cloud["reply"] = ("Swap the dumbbell lateral raise for a cable lateral raise today.\n```beyondrep-change\n" + json.dumps({"title":"Cable laterals today",
            "reason":"Smoother tension for your shoulders.", "scope":"today", "operations":[{"op":"replace", "from":"Dumbbell lateral raise", "to":"Cable lateral raise"}]}) + "\n```")
        n_ai = len(ai)
        r = await say("can you change today's workout like you said")
        check(len(ai) == n_ai + 1 and "Today's workout in progress" in ai[-1]["body"]["system"] and "scope \"today\"" in ai[-1]["body"]["system"], f"a change to today's workout sends today's exercise names and the today scope: {len(ai)-n_ai} call(s), reply {r[:200]}")
        await expect(page.locator("[data-act=propAccept]")).to_be_visible()
        await page.locator("[data-act=propAccept]").click(); await page.wait_for_timeout(700)
        act = await db("return await RWDB.get('kv','active')")
        check(any(e["exId"] == "cable-lateral-raise" for e in act["exercises"]) and not any(e["exId"] == "dumbbell-lateral-raise" and not e.get("skipped") for e in act["exercises"]), "Coach's change is applied to the open workout")
        check(json.dumps((await prog())["blocks"]) == plan_before, "the saved plan is unchanged by a today-only change")
        cloud["reply"] = "Fixture advice."
        # Live voice: words the device can't place go to Coach with AI, which proposes a reviewed plan change; the
        # voice Coach then asks for yes, instead of "I couldn't check that against your records".
        cloud["reply"] = ("Done as a proposal.\n```beyondrep-change\n" + json.dumps({"title":"Heavier squats", "reason":"Your last sessions moved fast.",
            "scope":"program", "operations":[{"op":"prescribe", "exercise":"Back squat", "load":"285 lb"}]}) + "\n```")
        v = await page.evaluate("()=>window.__rw.coachVoiceChange('make my squat sets heavier like you said')")
        check(v and v.get("pending") and "say yes" in v.get("text", "").lower(), f"voice change the device can't place becomes a reviewed proposal: {v}")
        v = await page.evaluate("()=>window.__rw.coachVoiceChange('yes', {confirm:true})")
        squat = [i for bl in (await prog())["blocks"] for d in bl["days"] for i in d["items"] if i["exId"] == "back-squat"]
        check(v and v.get("saved") and any(i.get("load") == "285 lb" for i in squat), f"saying yes saves it: {v}")
        await tap("coachChangeUndo")
        cloud["reply"] = "Fixture advice."
        # Owner report (2026-12-18): Coach replied "I'm proposing … it's waiting for your approval" with no review card.
        # That wording now triggers the same one-time request for the reviewable change, so the card appears.
        cloud["reply"] = ["I'm proposing heavier squat sets for you. It's waiting for your approval.",
            "Here it is.\n```beyondrep-change\n" + json.dumps({"title":"Heavier squats", "reason":"Your last sessions moved fast.",
            "scope":"program", "operations":[{"op":"prescribe", "exercise":"Back squat", "load":"285 lb"}]}) + "\n```"]
        n_ai = len(ai)
        r = await say("make my squats a bit heavier")
        await expect(page.locator("[data-act=coachChangeConfirm]").last).to_be_visible()
        check(len(ai) == n_ai + 2 and "waiting for your approval" not in r and "Nothing is saved until you confirm" in r,
            f"a 'waiting for your approval' reply without a change asks Coach once more and shows the review card: {len(ai)-n_ai} call(s), {r[:200]}")
        squat_before = [i.get("load") for bl in (await prog())["blocks"] for d in bl["days"] for i in d["items"] if i["exId"] == "back-squat"]
        check("285 lb" not in squat_before, "nothing is saved before confirming")
        while await page.locator("[data-act=coachChangeCancel]").count(): await tap("coachChangeCancel")
        cloud["reply"] = ["I've proposed a lighter week; it's pending your approval.", "I can't turn that into a saved change right now."]
        r = await say("give me a lighter week")
        check("Nothing was changed" in r and "pending your approval" not in r, f"if Coach still gives no change, the reply says nothing changed instead of claiming approval is pending: {r[:200]}")
        cloud["reply"] = "Fixture advice."
        # Owner report: "I'm thinking about a new plan" with goals got "I can't do that". Coach proposes a new plan,
        # and confirming builds it with the person's equipment and opens it for review; the current plan stays.
        cloud["reply"] = ("Let's build you a fresh 4-day strength plan.\n```beyondrep-change\n" + json.dumps({"title":"New strength plan", "reason":"New goals.",
            "scope":"program", "operations":[{"op":"new_plan", "goal":"strength", "days":4, "minutes":60, "split":"upperLower", "outcome":"Get stronger and lean out"}]}) + "\n```")
        active_plan = (await db("return (await RWDB.get('kv','state')).activeProgramId"))
        r = await say("I'm thinking about making a new workout plan. I want to get stronger and lean out, 4 days a week, an hour each")
        check("beyondrep-change" in ai[-1]["body"]["system"] and "new_plan" in ai[-1]["body"]["system"], "a new-plan conversation carries the new-plan option")
        check(await page.locator("[data-act=coachChangeConfirm]").count() > 0, f"Coach offers to build the new plan: {r[:160]}")
        await page.locator("[data-act=coachChangeConfirm]").last.click()
        await expect(page.get_by_role("heading", name="Review your plan")).to_be_visible(timeout=15000)
        check("#build" in page.url and await db("return (await RWDB.get('kv','state')).activeProgramId") == active_plan, "the new plan opens for review and the current plan stays active")
        await page.goto(BASE + "/#coach"); await page.wait_for_timeout(500)
        cloud["reply"] = "Fixture advice."
        # Owner report: Coach said the changes were made, but nothing was. A claimed change with no reviewable block
        # is asked for again; the block becomes a card, and the claim is never left standing.
        block = "```beyondrep-change\n" + json.dumps({"title":"Rows for 5 sets", "reason":"More back work.", "scope":"program",
            "operations":[{"op":"prescribe", "exercise":"Barbell bent-over row", "sets":5}]}) + "\n```"
        cloud["reply"] = ["Done! I've updated your rows to 5 sets on all your upper days.", "Here's that change.\n" + block]
        n_ai = len(ai)
        # Program wording: during a running workout, plain "make my rows 5 sets" is today's change, done on-device.
        r = await say("make my rows 5 sets on all my upper days")
        check(len(ai) == n_ai + 2 and await page.locator("[data-act=coachChangeConfirm]").count() > 0 and "I've updated" not in r and "Nothing is saved until you confirm" in r,
              f"a claimed change is turned into a reviewable card, never left as 'done': {r[:200]}")
        await tap("coachChangeCancel") if await page.locator("[data-act=coachChangeCancel]").count() else None
        cloud["reply"] = ["I've changed your squat to 5 sets.", "Sure, sounds good."]
        r = await say("make my squats 5 sets on all my leg days")
        check("Nothing was changed" in r and await page.locator("[data-act=coachChangeConfirm]").count() == 0, f"if no change can be produced, Coach says plainly nothing changed: {r[:200]}")
        cloud["reply"] = "Fixture advice."
        await page.evaluate(ACTIVE); await page.reload(); await page.wait_for_timeout(800)
        calls_before = len(ai)
        r = await say("Coach, someone is using the bench press. Give me something else that works the same muscles.")
        check("work the same muscles as Barbell bench press" in r and await page.locator("[data-act=coachChoice]").count() >= 1, "7 offers alternatives for the busy bench")
        await page.locator("[data-act=coachChoice]").first.click(); await page.wait_for_timeout(700)
        r = await tap("coachChangeConfirm")
        act = await db("return await RWDB.get('kv','active')")
        bench = [e for e in act["exercises"] if e["exId"] == "barbell-bench-press"][0]
        check(len(bench["sets"]) == 1 and bench["sets"][0]["done"] and bench["sets"][0]["w"] == "185", "7 completed bench set stays logged under bench press")
        sub = act["exercises"][1]
        check(sub["exId"] != "barbell-bench-press" and len(sub["sets"]) == 3 and sub.get("planned") == "barbell-bench-press", "7 remaining 3 sets moved to the substitute")
        nxt = await page.evaluate("()=>window.__rw.nextOpen()")
        check(nxt and nxt["exId"] == sub["exId"], "23 guided Coach's next set is the substitute")
        r = await say("change my remaining row sets to 155 lb for 10")
        await say("yes")
        act = await db("return await RWDB.get('kv','active')")
        row = [e for e in act["exercises"] if e["exId"] == "barbell-bent-over-row"][0]
        check(all(z["w"] == "155" and z["r"] == "10" for z in row["sets"] if not z["done"]), "8 remaining sets changed")
        check(bench["sets"][0]["w"] == "185", "8 completed sets unchanged")
        # 13/18: hands-free, through the same entry point live and guided voice use.
        v = await page.evaluate("()=>window.__rw.coachVoiceChange('Hey Coach, this workout is taking too long. I\\'ve only got another 20 minutes.')")
        check(v and "remaining" in v["text"] and "Would you like me to adjust today’s session?" in v["text"] and v["pending"], "9 voice: proposes fitting today into 20 minutes")
        v = await page.evaluate("()=>window.__rw.coachVoiceChange('Yeah, do it.', {confirm:true})")
        check(v and v["saved"] and v["text"].startswith("Done:"), "18 voice confirmation applies it and says what changed")
        act = await db("return await RWDB.get('kv','active')")
        check(any(e.get("skipped") == "time" or len(e["sets"]) < 4 for e in act["exercises"][1:]), "9 accessory work reduced")
        check(act["exercises"][0]["sets"][0]["done"], "9 completed work preserved")
        v = await page.evaluate("()=>window.__rw.coachVoiceChange('maybe later', {confirm:true})")
        check(v["text"].startswith("There’s no change waiting"), "20 a tool call can't confirm without a real proposal")
        # A time limit said per workout is about the plan, even with a workout in progress.
        before_plan = json.dumps(await prog()); before_active = json.dumps(await db("return await RWDB.get('kv','active')"))
        r = await say("I only have 45 minutes per workout")
        # The plan's answer depends on its days: a review, already fits, or a day whose main work alone runs longer.
        check(any(s in r for s in ("Fit workouts into about 45 minutes", "planned workouts already fit in about 45 minutes", "Choose more than 45 minutes"))
              and "today’s session" not in r and "remaining" not in r, f"9 'per workout' answers for the plan, not today's workout: {r[:300]}")
        if await page.locator("[data-act=coachChangeConfirm]").count(): await say("no")
        check(json.dumps(await prog()) == before_plan and json.dumps(await db("return await RWDB.get('kv','active')")) == before_active, "9 declining the plan-wide time change saves nothing")
        # 10/11: equipment limit, remembered for this gym only.
        r = await say("Coach, my home leg press only goes up to 250 pounds. Adjust my workout.")
        check("250 lb is your machine’s limit, not your strength limit" in r and "Single-leg leg press" in r, "10 treats 250 lb as an equipment limit and keeps a heavy option")
        check("not the same heavy strength stimulus" in r, "10 honest that 15 reps at 250 isn't identical to 6 at 350")
        await tap("coachChangeConfirm")
        act = await db("return await RWDB.get('kv','active')")
        legs = [e for e in act["exercises"] if e.get("planned") == "leg-press-standard-stance" or e["exId"] == "leg-press-standard-stance"]
        check(legs and all(float(z["w"] or 0) <= 250 for e in legs for z in e["sets"] if not z["done"]), "10 nothing prescribed above the 250 lb machine")
        gyms = await db("return await RWDB.get('kv','gymProfiles')")
        home = [g for g in gyms if g["id"] == "home"][0]; big = [g for g in gyms if g["id"] == "big"][0]
        check(home.get("loadLimits") == [{"exerciseId":"leg-press-standard-stance", "basis":"", "weight":250, "unit":"lb"}], "11 limit remembered for Home")
        check(not big.get("loadLimits") and "350 lb" in json.dumps(await prog()), "11 the better gym and the saved program keep normal targets")
        # Switching gyms: Big Gym has no 250 lb limit, so today's leg press loses the Home limit; Home again brings it back.
        r = await say("I'm at Big Gym today")
        check("you’re at Big Gym" in r and "program and other gyms don’t change" in r, "11 switching gym is proposed for this workout only")
        await tap("coachChangeConfirm")
        act = await db("return await RWDB.get('kv','active')")
        check(act["equipmentToday"]["gym"]["id"] == "big" and not any((e.get("workoutLoadLimit") or {}).get("fromGym") == "Home" for e in act["exercises"]), "11 Big Gym: Home limit no longer applies")
        r = await say("I'm back at my home gym")
        await tap("coachChangeConfirm")
        act = await db("return await RWDB.get('kv','active')")
        capped = [e for e in act["exercises"] if (e.get("workoutLoadLimit") or {}).get("fromGym") == "Home"]
        check(act["equipmentToday"]["gym"]["id"] == "home" and capped and capped[0]["workoutLoadLimit"]["weight"] == 250, "11 Home again: the remembered 250 lb limit applies")
        asked = len(ai)
        r = await say("I'm at my last set")   # not a change: an ordinary question for the cloud Coach
        calls_before += len(ai) - asked
        check(await page.locator("[data-act=coachChangeConfirm]").count() == 0 or "gym" not in r.lower(), "gym switch doesn't trigger on 'I'm at my last set'")
        # Nutrition targets (supported fields only).
        r = await say("Set my calories to 2200 and raise my protein to 190 grams")
        check("2200 kcal" in r and "190 g" in r, "nutrition: proposes calorie and protein targets")
        await tap("coachChangeConfirm")
        food = await db("return (await RWDB.get('kv','state')).profile.foodPreferences")
        check(food["calories"] == 2200 and food["protein"] == 190, "nutrition: saved and verified")
        await tap("coachChangeUndo")
        food = await db("return (await RWDB.get('kv','state')).profile.foodPreferences || {}")
        check(food.get("calories") in (None, 0) and food.get("protein") in (None, 0), "nutrition: undo restores the previous targets")
        r = await say("set my calories to 900")
        check("under 1,200" in r and await page.locator("[data-act=coachChangeConfirm]").count() == 0, "nutrition: an unsafe target is refused")
        r = await say("add 200 calories to my daily target")
        check("don’t have a calorie target yet" in r, "nutrition: “add 200 calories to my daily target” reaches the calorie target")
        r = await say("my protein should be 180")
        check("180 g" in r and await page.locator("[data-act=coachChangeConfirm]").count() > 0, "nutrition: “my protein should be 180” proposes the protein target")
        await say("no")
        food = await db("return (await RWDB.get('kv','state')).profile.foodPreferences || {}")
        check(food.get("protein") in (None, 0), "nutrition: declining the protein target saves nothing")
        check(len(ai) == calls_before, "26 none of the on-device changes made an AI request")

        print("Cloud proposals (validated), cost, unsafe input (20, 25)")
        cloud["reply"] = ("For strength, I'd lower the reps and rest longer on your main lifts.\n```beyondrep-change\n"
            + json.dumps({"title":"Shift toward strength", "reason":"Heavier, lower-rep main lifts with longer rest.", "scope":"program",
                "operations":[{"op":"prescribe", "exercise":"Barbell bench press", "sets":5, "reps":"3-5", "rest":240},
                              {"op":"prescribe", "exercise":"Back squat", "reps":"3-5", "rest":240},
                              {"op":"delete_everything"}, {"op":"prescribe", "exercise":"Bench press", "load":"9000 lb"}]}) + "\n```")
        n = len(ai)
        r = await say("I want to start training for strength instead of size")
        print("  debug invalid cloud proposal:", r)
        check(len(ai) == n + 1 and "beyondrep-change" in ai[-1]["body"]["system"], "goal change goes to the cloud with the proposal protocol")
        check("```" not in r and "shift toward strength" in r.lower() and "unknown change" in r and "not realistic" in r, "20 invalid operations rejected and listed; valid ones shown")
        await tap("coachChangeConfirm")
        p5 = await prog()
        b = [i for bl in p5["blocks"] for d in bl["days"] for i in d["items"] if i["exId"] == "barbell-bench-press"][-1]
        check(b["sets"] == 5 and b["reps"] == "3-5" and b["rest"] == 240 and b.get("load", "") != "9000 lb", "cloud proposal saved only after confirm, with validated values")
        # No workout open: a change "for today" changes only today's planned workout; the rest of the plan stays.
        cloud["reply"] = ("Hack squats today instead.\n```beyondrep-change\n" + json.dumps({"title":"Hack squat today", "reason":"Knees.", "scope":"today",
            "operations":[{"op":"replace", "from":"Leg press — standard stance", "to":"Hack squat (machine)"}]}) + "\n```")
        await page.evaluate("async()=>{await RWDB.put('kv','active',null);}"); await page.reload(); await page.wait_for_timeout(800)
        before_blocks = (await prog())["blocks"]
        r = await say("do what you suggested for today")
        check("Today’s planned workout only" in r or "TODAY’S PLANNED WORKOUT ONLY" in r.upper(), f"no workout open: a today change targets today's planned workout: {r[:200]}")
        await tap("coachChangeConfirm")
        after_blocks = (await prog())["blocks"]
        hack_days = [d for bl in after_blocks for d in bl["days"] if any(i["exId"] == "hack-squat-machine" for i in d["items"])]
        today_dow = await page.evaluate("new Date().getDay()")
        check(hack_days and all(d["dow"] == today_dow for d in hack_days) and len(hack_days) == 1, "only today's workout gets the change")
        await tap("coachChangeUndo")
        cloud["reply"] = "Bench three times a week is fine."
        r = await say("What's a good bench press frequency?")
        check("beyondrep-change" in ai[-1]["body"]["system"], "25 with a plan, every question carries the change instructions so Coach can always act (owner decision)")
        # Owner report: Coach gave advice, then "do it" couldn't change anything. A follow-up after Coach's own advice
        # carries the change protocol with the exact names, and the proposal it returns is applied after confirm.
        cloud["reply"] = "For your knees I'd swap the leg press for a hack squat and add barbell hip thrusts on Lower A."
        await say("What would you change about my leg day?")
        cloud["reply"] = ("Here's that change.\n```beyondrep-change\n" + json.dumps({"title":"Leg day: hack squat and hip thrusts",
            "reason":"Easier on the knees with more glute work.", "scope":"program", "operations":[
            {"op":"replace", "from":"Leg press — standard stance", "to":"Hack squat (machine)"},
            {"op":"add", "day":"Lower A", "exercise":"Barbell hip thrust", "sets":3, "reps":"10", "rest":90}]}) + "\n```")
        n = len(ai)
        r = await say("ok do it")
        sysmsg = ai[-1]["body"]["system"]
        check(len(ai) == n + 1 and "beyondrep-change" in sysmsg and "Leg press — standard stance" in sysmsg and "Hack squat (machine)" in sysmsg and "Lower A" in sysmsg,
              "'ok do it' after Coach's advice sends the change protocol with exact plan and library names")
        check("asking you to make the change you just recommended" in sysmsg, "the follow-up tells Coach to propose its own advice now")
        check(await page.locator("[data-act=coachChangeConfirm]").count() > 0 and "couldn" not in r.lower(), f"the proposal is shown for review: {r[:160]}")
        await tap("coachChangeConfirm")
        lower = [d for bl in (await prog())["blocks"] for d in bl["days"] if d["name"] == "Lower A"][0]["items"]
        ids = [i["exId"] for i in lower]
        check("hack-squat-machine" in ids and "barbell-hip-thrust" in ids and "leg-press-standard-stance" not in ids, "Coach's own advice is saved to the plan after confirm")
        await tap("coachChangeUndo")
        ctx_sizes = [len(json.dumps(x["body"])) for x in ai if "/api/ai" in x["url"]]
        check(max(ctx_sizes) < 40000, "25 bounded request size (recent workouts only, not the whole history)")

        await page.reload(); await page.wait_for_timeout(600)
        check(await page.locator(".cc-card").count() > 0 and await page.locator("[data-act=coachChangeConfirm]").count() == 0, "22 after reopening, old proposals can't be applied")
        print("A single cardio block, never the whole workout")
        await page.evaluate("""async()=>{
          const st=(await RWDB.get('kv','state'));st.dayOverrides={};st.pause=null;
          st.profile.equipment=[...new Set([...st.profile.equipment,'tm','bk','el'])];
          Object.assign(st.settings,{guideAutoStart:false,guideQuiet:false});
          await RWDB.put('kv','state',st);
          const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);
          const plan=await RWDB.get('programs','cp');
          const items=[
            {exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:2,reps:'6',rest:90},
            {exId:'treadmill-run',ex:'Treadmill run',kind:'cardio',sets:1,reps:'20 min',rest:0,note:'Easy pace'},
            {exId:'spin-bike-steady',ex:'Spin bike',kind:'cardio',sets:1,reps:'10 min',rest:0,note:'Stay seated'}];
          const days=[{dow:tomorrow.getDay(),name:'Tomorrow mixed workout',items}];
          plan.blocks=[{name:'Block',weeks:Array.from({length:plan.weeksTotal},(_,i)=>i+1),days}];
          await RWDB.put('programs','cp',plan);
          const exercises=items.map((it,i)=>({uid:'section'+i,exId:it.exId,name:it.ex,kind:i?'cardio':'strength',
            target:{sets:it.sets,reps:it.reps,rest:it.rest,...(it.note?{note:it.note}:{})},sets:[{id:'section-set-'+i,t:'n',...(i?{}:{w:'125',r:'6',u:'lb',done:true,at:Date.now()-120000,feedback:{note:'Good form'}})}]}));
          await RWDB.put('kv','active',{id:'section-workout',name:'Today’s mixed workout',start:Date.now()-120000,swaps:[],exercises});
        }""")
        await page.reload()
        await page.locator("#coachIn").wait_for()
        scope_calls=len(ai)
        original=await db("return await RWDB.get('kv','active')")
        plan_original=await prog()
        r=await say("Can you change up the cardio for one section?")
        check("Which cardio block" in r, "ambiguous change asks which cardio block, not the event")
        check((await page.locator("[data-act=coachChoice]").count())==2, "only the two actual cardio blocks are offered")
        await page.get_by_role("button",name="Cardio 2: Spin bike",exact=True).click()
        await page.get_by_text("For Spin bike only",exact=False).wait_for()
        r=await say("15 minutes")
        check("Change only Spin bike" in r and "15:00" in r, "follow-up timing applies only to selected cardio")
        check(await db("return await RWDB.get('kv','active')")==original, "preview does not change today's workout")
        r=await tap("coachChangeConfirm")
        active_after=await db("return await RWDB.get('kv','active')")
        check(active_after["exercises"][:2]==original["exercises"][:2] and active_after["exercises"][2]["target"]["reps"]=="15 min",
              f"only selected cardio changed, preserving strength feedback and first cardio ({r})")
        check(active_after["exercises"][2]["target"]["note"]=="Stay seated" and await prog()==plan_original, "active edit kept instructions and plan")
        await tap("coachChangeUndo")
        check(await db("return await RWDB.get('kv','active')")==original, "undo returns exact active workout")
        await page.goto(BASE+"/#train")
        await page.get_by_role("button",name="Guided Coach",exact=True).click()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideStart").click()
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        await page.locator("#liveCoachText").fill("Change the first cardio section to 30 seconds hard and 60 seconds easy")
        await page.locator("#liveCoachSend").click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Change only Treadmill run")
        await page.locator("#liveCoachConfirm").click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Saved Treadmill run")
        active_after=await db("return await RWDB.get('kv','active')")
        check(active_after["exercises"][1]["target"]["reps"]=="30 sec hard" and active_after["exercises"][1]["target"]["rest"]==60
              and active_after["exercises"][0]==original["exercises"][0] and active_after["exercises"][2]==original["exercises"][2],
              "local live-panel text changes only the selected interval target")
        await page.locator("#liveCoachClose").click()
        await page.goto(BASE+"/#coach")
        print("One scheduled cardio edit cannot race a workout start or completion")
        for request,race in [("Change the bike to 18 minutes tomorrow","history"),
                             ("Split the treadmill into elliptical and bike tomorrow only","active")]:
            preview=await say(request)
            check(("Change only Spin bike" if race=="history" else "Replace only Treadmill") in preview,
                  f"the intended one-off preview is selected ({race}): {preview}")
            await page.locator("[data-act=coachChangeConfirm]").last.wait_for()
            await page.evaluate("""async race=>{
              const next=new Date();next.setDate(next.getDate()+1);
              const settings=await RWDB.get("kv","state");
              const monday=new Date(next);monday.setDate(monday.getDate()-((monday.getDay()+6)%7));
              const stamp=Date.UTC(monday.getFullYear(),monday.getMonth(),monday.getDate());
              const expected={id:"cardio-race-fixture",programId:"cp",dow:next.getDay(),
                wk:1+Math.round((stamp-Date.parse(settings.startDate))/604800000),source:"repwright",
                start:Date.now(),exercises:[],name:"Concurrent workout"};
              const active=await RWDB.get("kv","active"), originals={};
              for(const method of ["compareAndPutProgram","compareAndPutScheduledProgram"]){
                originals[method]=RWDB[method];
                RWDB[method]=async(...params)=>{
                  await RWDB.put(race==="history"?"sessions":"kv",race==="history"?expected.id:"active",expected);
                  return originals[method](...params);
                };
              }
              window.cardioRaceExpected=expected;
              window.cardioRaceRestore=async()=>{
                Object.assign(RWDB, originals);
                if(race==="history") await RWDB.del("sessions",expected.id);
                else await RWDB.put("kv","active",active);
              };
            }""",race)
            try:
                count=await page.get_by_text("Nothing was saved",exact=False).count()
                reply=await tap("coachChangeConfirm")
                read="return race==='history'?await RWDB.get('sessions','cardio-race-fixture'):await RWDB.get('kv','active')"
                raced=await page.evaluate(f"async race=>{{{read}}}",race)
                await expect(page.get_by_text("Nothing was saved",exact=False)).to_have_count(count+1)
                check(await prog()==plan_original,
                      f"a concurrent workout {race} change prevents a stale one-off cardio save ({reply})")
                check(raced==await page.evaluate("()=>window.cardioRaceExpected") and len(ai)==scope_calls,
                      "the concurrent record remains intact and the refusal uses no AI")
            finally:
                await page.evaluate("async()=>{await window.cardioRaceRestore();delete window.cardioRaceRestore;}")
        r=await say("Change the bike to 18 minutes tomorrow")
        check("Change only Spin bike" in r and "Tomorrow mixed workout" in r, "tomorrow preview names the exact planned cardio block")
        await tap("coachChangeConfirm")
        plan_after=await prog()
        original_items=plan_original["blocks"][0]["days"][0]["items"]
        edited=[bl for bl in plan_after["blocks"] if bl["days"][0]["items"][2]["reps"]=="18 min"]
        check(len(edited)==1 and len(edited[0]["weeks"])==1 and edited[0]["days"][0]["items"][:2]==original_items[:2],
              "single planned block in one week changes; all other exercises stay")
        check(all(bl["days"][0]["items"]==original_items for bl in plan_after["blocks"] if bl not in edited),
              "other weeks retain the original planned cardio")
        check(await db("return await RWDB.get('kv','active')")==active_after, "tomorrow edit doesn't touch active workout")
        check(len(ai)==scope_calls, "section edits and follow-up questions used no provider")

        r=await say("Split the treadmill into elliptical and bike tomorrow only")
        check("Replace only Treadmill" in r,"fresh one-off split previews the affected treadmill block")
        await page.locator("[data-act=coachChangeConfirm]").last.wait_for()
        split_before=await prog()
        reply=await tap("coachChangeConfirm")
        saved_blocks=(await prog())["blocks"]
        exact_days=[day for block in saved_blocks for day in block["days"] if len(day["items"])==4]
        check(len(exact_days)==1 and [row["reps"] for row in exact_days[0]["items"][1:3]]==["10 min","10 min"] and
              exact_days[0]["items"][0]==original_items[0] and exact_days[0]["items"][-1]["reps"]=="18 min",
              f"a fresh one-off scheduled split saves only the selected block ({reply})")
        check(await db("return await RWDB.get('kv','active')")==active_after and len(ai)==scope_calls,
              "scheduled split leaves the current workout untouched and costs no AI calls")
        await tap("coachChangeUndo")
        check((await prog())["blocks"]==split_before["blocks"],"scheduled split undo restores the exact prior template")

        print("Split one block, just today or in the saved plan")
        await page.evaluate("""async()=>{
          const st=await RWDB.get('kv','state');st.profile.equipment=['bb','bn','el','bk','rw','tm'];
          st.settings.guideAutoStart=false;await RWDB.put('kv','state',st);
          const plan=await RWDB.get('programs','cp'),d=new Date();d.setDate(d.getDate()+1);
          const items=[{exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:1,reps:'6',rest:90},
            {exId:'elliptical-steady',ex:'Elliptical — steady',kind:'cardio',sets:1,reps:'20 min',rest:0,note:'Smooth pace'},
            {exId:'treadmill-run',ex:'Treadmill run',kind:'cardio',sets:1,reps:'10 min',rest:0}];
          plan.blocks=[{name:'Split fixture',weeks:Array.from({length:plan.weeksTotal},(_,i)=>i+1),days:[{dow:d.getDay(),name:'Mixed plan day',items}]}];
          await RWDB.put('programs','cp',plan);
          const exercises=items.map((it,i)=>({uid:'split'+i,exId:it.exId,name:it.ex,kind:i?'cardio':'strength',
            target:{sets:it.sets,reps:it.reps,rest:it.rest,...(it.note?{note:it.note}:{})},
            sets:[{id:'split-set-'+i,t:'n',...(i?{}:{w:'125',r:'6',u:'lb',done:true,at:Date.now()-120000,feedback:{note:'Good form'}})}]}));
          await RWDB.put('kv','active',{id:'split-workout',name:'Mixed active workout',start:Date.now()-120000,swaps:[],exercises});
        }""")
        await page.reload()
        await page.locator("#coachIn").wait_for()
        scope_calls=len(ai)
        original=await db("return await RWDB.get('kv','active')")
        plan_original=await prog()
        print("Future timing changes only the named, unstarted cardio section")
        history=await db("return await RWDB.all('sessions')")
        weekday=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][plan_original["blocks"][0]["days"][0]["dow"]]
        approval=page.locator("[data-act=coachChangeConfirm]")
        request=f"Set {weekday}'s elliptical block to 12 minutes going forward"
        unnamed=await say("Set the elliptical block to 12 minutes for future workouts only")
        check("Name one weekday" in unnamed and "Today’s workout stays unchanged" in unnamed and await approval.count()==0,
              f"unnamed future edit does not accidentally target today: {unnamed}")
        check(await prog()==plan_original and await db("return await RWDB.get('kv','active')")==original,"unnamed future request changes nothing")
        for mode in ("stale","apply"):
            review=await say(request)
            check("Change only Elliptical" in review and f"future {weekday.lower()} workouts only" in review.lower() and "12:00" in review,
                  f"future review shows the exact timing and leaves today's workout alone: {review}")
            check("this workout only" not in review.lower() and await approval.count()==1,
                  "explicit named future timing shows one plan approval, not a today's workout approval")
            check(await prog()==plan_original and await db("return await RWDB.get('kv','active')")==original,
                  "review is nonmutating")
            if mode=="stale":
                old_state=await page.evaluate("()=>RWDB.get('kv','state')")
                await page.evaluate("""async()=>{
                  const s=await RWDB.get('kv','state');s.pause={from:Date.now(),why:'Concurrent schedule edit'};
                  await RWDB.put('kv','state',s);
                }""")
                try:
                    stale=await tap("coachChangeConfirm")
                    check("plan or schedule changed" in stale.lower() or "not saved" in stale.lower(),f"stale schedule is refused: {stale}")
                    check(await prog()==plan_original,"stale review writes no plan")
                finally:
                    await page.evaluate("s=>RWDB.put('kv','state',s)",old_state)
                await page.reload()
                await page.locator("#coachIn").wait_for()
            else:
                await tap("coachChangeConfirm")
                edited=await prog()
                old_day=plan_original["blocks"][0]["days"][0]
                old_items=old_day["items"]
                changed=[d for b in edited["blocks"] for d in b["days"] if d["items"][1]["reps"]=="12 min"]
                check(bool(changed) and all(d["dow"]==old_day["dow"] and
                    d["items"]==[old_items[0],{**old_items[1],"reps":"12 min"},old_items[2]] for d in changed),
                    "only named future elliptical duration changes; other blocks and same-block notes are preserved")
                check(all(d["items"]==old_items or d in changed for b in edited["blocks"] for d in b["days"]),
                    "unrelated exercises remain unchanged")
                await tap("coachChangeUndo")
                check((await prog())["blocks"]==plan_original["blocks"],"Undo restores exact prior plan blocks")
            check(await db("return await RWDB.get('kv','active')")==original and await db("return await RWDB.all('sessions')")==history and len(ai)==scope_calls,
                  "future scope preview, save, rejection, and Undo preserve active session, History, and no AI calls")
        plan_original=await prog()
        await page.evaluate("""async()=>{
          const p=await RWDB.get('programs','cp');
          for(const b of p.blocks) for(const day of b.days){
            day.items[1]={...day.items[1],exId:'spin-bike-intervals',ex:'Spin bike — intervals',sets:3,reps:'30 sec brisk',rest:60};
          }
          await RWDB.put('programs','cp',p);
        }""")
        await page.reload()
        await page.locator("#coachIn").wait_for()
        intervals_before=await prog()
        check("won’t convert" in await say(f"Set {weekday}'s bike intervals to 12 minutes going forward"),
              "an interval request with a steady duration cannot turn rounds into one long block")
        check(await approval.count()==0 and await prog()==intervals_before,"conversion request makes no edit")
        preview=await say(f"Set {weekday}'s bike intervals to 40 seconds hard and 80 seconds recovery going forward")
        check(f"future {weekday.lower()} workouts only" in preview.lower() and "40 sec work / 80 sec recovery" in preview,"exact future work and recovery are previewed")
        await tap("coachChangeConfirm")
        intervals_after=await prog()
        old_day=intervals_before["blocks"][0]["days"][0]
        changed_intervals=[d for b in intervals_after["blocks"] for d in b["days"] if d["items"][1]["rest"]==80]
        check(bool(changed_intervals) and all(d["items"]==[old_day["items"][0],
            {**old_day["items"][1],"reps":"40 sec brisk","rest":80},old_day["items"][2]] for d in changed_intervals),
            "future interval timing preserves round count, configured effort and adjacent targets")
        await tap("coachChangeUndo")
        check((await prog())["blocks"]==intervals_before["blocks"] and await db("return await RWDB.get('kv','active')")==original and len(ai)==scope_calls,
              "interval timing Undo also preserves exact workout and does not call AI")
        await page.evaluate("p=>RWDB.put('programs','cp',p)",plan_original)
        await page.reload()
        await page.locator("#coachIn").wait_for()
        phrase="Break up the 20-minute elliptical block into elliptical, bike, and row machine"
        r=await say(phrase)
        check("this workout only" in r.lower() and "future workouts" in r.lower(), "explicit scope choice for a split")
        check(await db("return await RWDB.get('kv','active')")==original and await prog()==plan_original,"scope question writes no workout or plan")
        await page.get_by_role("button",name="This workout only",exact=True).click()
        await page.get_by_text("Replace only Elliptical",exact=False).first.wait_for()
        check(await db("return await RWDB.get('kv','active')")==original,"single-workout split is previewed before confirmation")
        reply=await tap("coachChangeConfirm")
        done=await db("return await RWDB.get('kv','active')")
        check([x["exId"] for x in done["exercises"]]==["barbell-bench-press","elliptical-steady","spin-bike-steady","rowing-machine-steady","treadmill-run"],
              f"exact block replaced in place with three exercises ({reply})")
        check([x["target"]["reps"] for x in done["exercises"][1:4]]==["7 min","7 min","6 min"],"implicit split keeps the original 20 minutes")
        check(done["exercises"][0]==original["exercises"][0] and done["exercises"][-1]==original["exercises"][-1] and await prog()==plan_original,
              "one-workout split leaves other exercises, completed logs and saved plan unchanged")
        await tap("coachChangeUndo")
        check(await db("return await RWDB.get('kv','active')")==original,"undo restores the original block exactly")
        r=await say("Split the elliptical into 5 minutes and 30 seconds of elliptical, 10 minutes bike and four minutes thirty seconds rowing")
        await page.get_by_role("button",name="Future workouts",exact=True).click()
        await page.get_by_text("Replace only Elliptical",exact=False).first.wait_for()
        check(await prog()==plan_original,"future split is also previewed before confirmation")
        reply=await tap("coachChangeConfirm")
        edited=await prog()
        future=[bl for bl in edited["blocks"] if len(bl["days"][0]["items"])==5]
        check(future and all([x["reps"] for x in bl["days"][0]["items"][1:4]]==["5:30","10 min","4:30"] for bl in future),
              f"future plan saves only the exact split and respects explicit minutes ({reply})")
        check(all(bl["days"][0]["items"][0]==plan_original["blocks"][0]["days"][0]["items"][0] and
              bl["days"][0]["items"][-1]==plan_original["blocks"][0]["days"][0]["items"][-1] for bl in future) and
              await db("return await RWDB.get('kv','active')")==original,"future edit leaves active workout and unrelated plan items untouched")
        await tap("coachChangeUndo")
        check((await prog())["blocks"]==plan_original["blocks"] and len(ai)==scope_calls,"future split undo is exact, with no AI calls")

        print("Future cardio split rejects a stale schedule at confirmation")
        stale_plan=await prog()
        stale_history=await db("return await RWDB.all('sessions')")
        for change in ("start date", "pause", "moved day", "local date rollover"):
            r=await say(phrase)
            check("future workouts" in r.lower(), f"preview can choose future scope ({change})")
            await page.get_by_role("button",name="Future workouts",exact=True).click()
            await page.locator("[data-act=coachChangeConfirm]").last.wait_for()
            await page.evaluate("""async change=>{
              const save=RWDB.compareAndPutScheduledProgram;
              const settings=await RWDB.get("kv","state"), before=structuredClone(settings);
              window.testRestoreCardioSchedule=async()=>{
                RWDB.compareAndPutScheduledProgram=save;
                if(change!=="local date rollover")await RWDB.put("kv","state",before);
              };
              RWDB.compareAndPutScheduledProgram=async(...args)=>{
                if(change==="local date rollover"){
                  const now=Date.now, tomorrow=new Date();
                  tomorrow.setHours(0,0,0,0);tomorrow.setDate(tomorrow.getDate()+1);
                  Date.now=()=>+tomorrow;
                  try{return await save(...args);}finally{Date.now=now;}
                }
                if(change==="start date")settings.startDate="2025-03-03";
                if(change==="pause")settings.pause={from:Date.now(),why:"another window paused"};
                if(change==="moved day")settings.dayOverrides={"2026-12-21":{type:"moved",wk:2,dow:1}};
                await RWDB.put("kv","state",settings);
                return save(...args);
              };
            }""",change)
            try:
                count=await page.get_by_text("Nothing was saved",exact=False).count()
                reply=await tap("coachChangeConfirm")
                await expect(page.get_by_text("Nothing was saved",exact=False)).to_have_count(count+1)
                check(await prog()==stale_plan,
                      f"{change} invalidates the preview and leaves the saved plan exact ({reply})")
                check(await db("return await RWDB.get('kv','active')")==original and
                      await db("return await RWDB.all('sessions')")==stale_history and len(ai)==scope_calls,
                      "stale split leaves today's workout and completed history intact with no AI calls")
            finally:
                await page.evaluate("async()=>{await window.testRestoreCardioSchedule();delete window.testRestoreCardioSchedule;}")

        print("Explicit Monday split preserves the conflicting Tuesday and rejects blocked Mondays")
        scoped_state=await db("return await RWDB.get('kv','state')")
        scoped_plan=await prog()
        scoped_active=await db("return await RWDB.get('kv','active')")
        scoped_history=await db("return await RWDB.all('sessions')")
        scoped_calls=len(ai)
        monday, moved_date=await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state'), p=await RWDB.get('programs','cp');
          const d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()-(d.getDay()+6)%7);
          const ymd=x=>new Date(+x-x.getTimezoneOffset()*60000).toISOString().slice(0,10);
          const moved=new Date(+d);moved.setDate(moved.getDate()+16);
          s.startDate=ymd(d);delete s.pause;s.dayOverrides={};s.missedDismissed={};
          p.weeksTotal=4;
          const rows=structuredClone(p.blocks[0].days[0].items);
          const tue=structuredClone(rows);
          tue[1].reps='16 min';tue[1].note='Keep Tuesday exactly as saved';
          p.blocks=[{name:'Weekday split fixture',weeks:[1,2,3,4],
            days:[{dow:1,name:'Monday mixed day',items:rows},{dow:2,name:'Tuesday mixed day',items:tue}]}];
          await RWDB.put('kv','state',s);await RWDB.put('programs','cp',p);
          return [ymd(d),ymd(moved)];
        }""")
        req="Split Monday’s elliptical block into elliptical, bike, and row machine going forward"
        def by_weekday(plan):
            return {(week,day["dow"]):day for b in plan["blocks"] for week in b["weeks"] for day in b["days"]}
        await page.reload()
        await page.locator("#coachIn").wait_for()
        weekday_plan=await prog()
        exact_days=by_weekday(weekday_plan)
        save_plan=page.get_by_role("button",name="Save to my plan",exact=True)
        try:
            missing=await say("Split the elliptical block into elliptical, bike, and row machine for future workouts only")
            check("weekday" in missing.lower() and await save_plan.count()==0 and await prog()==weekday_plan,
                  f"a recurring request with no weekday cannot edit the plan: {missing}")
            preview=await say(req)
            check("future monday workouts only" in preview.lower() and all(x in preview.lower() for x in ("elliptical","bike","row")) and
                  "7 min" in preview and "6 min" in preview and await save_plan.count()==1 and await prog()==weekday_plan,
                  f"Monday-only dry review names all three portions without writing: {preview}")
            check(await db("return await RWDB.get('kv','active')")==scoped_active,"Monday preview never changes today's active workout")
            await save_plan.click()
            await page.locator("[data-act=coachChangeUndo]").last.wait_for()
            changes=by_weekday(await prog())
            expected=exact_days.copy()
            for wk in (2,3,4):
                before_day=exact_days[(wk,1)]
                advanced=changes[(wk,1)]
                edited_rows=advanced["items"][1:4]
                check([(row["exId"],row["reps"]) for row in edited_rows]==
                    [("elliptical-steady","7 min"),("spin-bike-steady","7 min"),("rowing-machine-steady","6 min")],
                    f"week {wk} has the three exact replacement rows totaling 20 minutes")
                expected[(wk,1)]={**before_day,"items":[before_day["items"][0],*edited_rows,before_day["items"][2]]}
            check(changes==expected and await db("return await RWDB.get('kv','active')")==scoped_active and
                  await db("return await RWDB.all('sessions')")==scoped_history,
                  "exactly three future Mondays changed; Tuesday, this week, neighboring lifts and cardio, active and history are untouched")
            edited_named_split=await prog()
            await page.reload()
            await page.locator("#coachIn").wait_for()
            check(await prog()==edited_named_split and by_weekday(edited_named_split)==expected,
                  "the exact weekday edit persists across reload")
            await tap("coachChangeUndo")
            check((await prog())["blocks"]==weekday_plan["blocks"],"the explicit Monday split Undo restores exact original plan blocks")
            weekday_plan=await prog()
            # Force a competing workout start inside the confirming writer,
            # before the scheduled programs transaction reads kv and sessions.
            await say(req)
            check(await save_plan.count()==1,"the exact split gets one review before the intervening start")
            await page.evaluate("""()=>{
              const write=RWDB.compareAndPutScheduledProgram;
              RWDB.compareAndPutScheduledProgram=async(...args)=>{
                RWDB.compareAndPutScheduledProgram=write;
                const active=await RWDB.get('kv','active');
                await RWDB.put('kv','active',{...active,id:'weekday-split-conflict',source:'repwright',programId:'cp',wk:3,dow:1});
                return write(...args);
              };
            }""")
            refused=await tap("coachChangeConfirm")
            check("Nothing was saved" in refused and await prog()==weekday_plan and
                  (await db("return await RWDB.get('kv','active')"))["id"]=="weekday-split-conflict",
                  f"a matching workout started just before confirming blocks the entire split: {refused}")
            await page.evaluate("a=>RWDB.put('kv','active',a)",scoped_active)
            await page.reload()
            await page.locator("#coachIn").wait_for()
            for conflict in ("active","completed","moved"):
                await page.evaluate("""async({conflict,monday,movedDate})=>{
                  const s=await RWDB.get('kv','state');
                  const d=new Date(monday+'T12:00:00');d.setDate(d.getDate()+14);
                  const stamp=new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
                  if(conflict==='moved'){
                    s.dayOverrides={[stamp]:{type:'rest',reason:'moved',wk:3,dow:1,to:movedDate},
                      [movedDate]:{type:'moved',wk:3,dow:1,from:stamp}};
                    await RWDB.put('kv','state',s);
                  }else{
                    const act=await RWDB.get('kv','active');
                    const blocked={...act,id:'weekday-split-conflict',name:'Week three Monday fixture',
                      programId:'cp',wk:3,dow:1,start:conflict==='active'?Date.now()-60e3:+d,source:'repwright'};
                    if(conflict==='active')await RWDB.put('kv','active',blocked);
                    else await RWDB.put('sessions',blocked.id,{...blocked,end:+d+3600e3});
                  }
                }""",{"conflict":conflict,"monday":monday,"movedDate":moved_date})
                await page.reload()
                await page.locator("#coachIn").wait_for()
                conflict_active=await db("return await RWDB.get('kv','active')")
                conflict_history=await db("return await RWDB.all('sessions')")
                blocked=await say(req)
                check(await save_plan.count()==0 and await prog()==weekday_plan and
                      await db("return await RWDB.get('kv','active')")==conflict_active and
                      await db("return await RWDB.all('sessions')")==conflict_history,
                      f"{conflict} matching Monday prevents even a partial preview/save: {blocked}")
                if conflict=="active":
                    await page.evaluate("a=>RWDB.put('kv','active',a)",scoped_active)
                elif conflict=="completed":
                    await page.evaluate("()=>RWDB.del('sessions','weekday-split-conflict')")
            check(len(ai)==scoped_calls,"explicit and blocked recurring schedules never contact an AI provider")
        finally:
            await page.evaluate("""async({s,p,a})=>{
              await RWDB.put('kv','state',s);await RWDB.put('programs','cp',p);await RWDB.put('kv','active',a);
              await RWDB.del('sessions','weekday-split-conflict');
            }""",{"s":scoped_state,"p":scoped_plan,"a":scoped_active})
            await page.reload()
            await page.locator("#coachIn").wait_for()

        print("Coach changes one phase target without starting or logging it")
        phase_before=await db("return await RWDB.get('kv','active')")
        saved_before=await prog()
        msg=await say("Change my cool-down target to seven minutes for this workout only")
        check("7 minutes" in msg and "this workout" in msg,"active phase edits are previewed in Coach")
        check(await db("return await RWDB.get('kv','active')")==phase_before,"preview writes no workout change")
        await tap("coachChangeConfirm")
        after=await db("return await RWDB.get('kv','active')")
        check(after.get("phaseTargets")=={"version":1,"warmup":None,"cooldown":7}, "only the optional cool-down target changes")
        check(after["exercises"]==phase_before["exercises"] and "phaseTimer" not in after and "prePost" not in after and await prog()==saved_before,
              "no timer, completed activity, exercise or saved plan change")
        await tap("coachChangeUndo")
        check(await db("return await RWDB.get('kv','active')")==phase_before,"undo restores the prior target exactly")
        reply=await page.evaluate("()=>window.__rw.coachVoiceChange('Set my cool-down timer target to six minutes today only')")
        check(reply["pending"] is True and reply["saved"] is False,"the same exact scoped proposal is available to the voice bridge")
        reply=await page.evaluate("()=>window.__rw.coachVoiceChange('yes',{confirm:true})")
        check(reply["saved"] is True and (await db("return await RWDB.get('kv','active')"))["phaseTargets"]["cooldown"]==6,
              "voice confirmation uses the same verified write")
        msg=await say("Change my warm-up target to five minutes for this workout only")
        check("Nothing changed" in msg and len(ai)==scope_calls,"started warm-up is not rewritten and phase changes use no provider")

        print("A named opening activity is scoped to this workout and keeps the phase timer target")
        opening_before=await db("return await RWDB.get('kv','active')")
        opening=await say("Set my cool-down opening activity to the easy stationary bike for this workout only")
        check("stationary bike" in opening and "this workout" in opening,"activity change clearly previews scope")
        check(await db("return await RWDB.get('kv','active')")==opening_before,"opening activity not saved at preview")
        await tap("coachChangeConfirm")
        opening_saved=await db("return await RWDB.get('kv','active')")
        check(opening_saved.get("phaseActivities")=={"version":1,"warmup":None,"cooldown":"spin-bike-steady"},"only exact requested catalog activity saved")
        check({k:v for k,v in opening_saved.items() if k != "phaseActivities"}==opening_before and await prog()==saved_before,
              "no timer, duration, logged set or saved plan touched")
        shown=await page.evaluate("async()=>RWWorkoutPhases.coachStatus(await RWDB.get('kv','active'),'cooldown','guide','general')")
        check("stationary bike" in shown and "ease down" in shown,"selected opening produces actual guided instruction")
        await tap("coachChangeUndo")
        check(await db("return await RWDB.get('kv','active')")==opening_before and len(ai)==scope_calls,"undo is exact and the named edit uses no provider")

        print("A named future weekday can change through Coach without touching this workout")
        active_saved=await db("return await RWDB.get('kv','active')")
        future_before=await prog()
        weekday=await page.evaluate("""()=>{
          const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);
          return ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][tomorrow.getDay()];
        }""")
        request=f"Set {weekday}'s warm-up target to seven minutes going forward"
        reply=await page.evaluate("s=>window.__rw.coachVoiceChange(s)",request)
        check(reply["pending"] is True and reply["saved"] is False and await prog()==future_before,
              "future voice proposal identifies scope and leaves plan unchanged until confirmed")
        reply=await page.evaluate("()=>window.__rw.coachVoiceChange('yes',{confirm:true})")
        changed=await prog()
        edited_days=[d for b in changed["blocks"] for d in b["days"] if d.get("phaseTargets",{}).get("warmup")==7]
        check(reply["saved"] is True and edited_days and all(d["name"]=="Mixed plan day" for d in edited_days),"only the named future day gets the seven minute target")
        check(all(d["items"]==future_before["blocks"][0]["days"][0]["items"] for d in edited_days) and
              await db("return await RWDB.get('kv','active')")==active_saved,"saved notes/exercises and active workout stay unchanged")
        await tap("coachChangeUndo")
        check((await prog())["blocks"]==future_before["blocks"] and len(ai)==scope_calls,"undo restores the saved template without an AI call")
        future_opening=f"Set {weekday}'s warm-up opening activity to easy rowing machine going forward"
        reply=await page.evaluate("s=>window.__rw.coachVoiceChange(s)",future_opening)
        check(reply["pending"] is True and reply["saved"] is False,"future opening activity needs confirmation")
        check((await prog())["blocks"]==future_before["blocks"],"future opening activity preview leaves plan unchanged")
        reply=await page.evaluate("()=>window.__rw.coachVoiceChange('yes',{confirm:true})")
        changed=(await prog())["blocks"]
        open_days=[d for b in changed for d in b["days"] if d.get("phaseActivities")]
        check(reply["saved"] is True and open_days and all(d["name"]=="Mixed plan day" and d["phaseActivities"]["warmup"]=="rowing-machine-steady" for d in open_days),
              "only the selected future weekday receives the named opening")
        check(all(d["items"]==future_before["blocks"][0]["days"][0]["items"] and "phaseTargets" not in d for d in open_days) and
              await db("return await RWDB.get('kv','active')")==active_saved,"future phase activities don't affect workout content or today's active session")
        await tap("coachChangeUndo")
        check((await prog())["blocks"]==future_before["blocks"] and len(ai)==scope_calls,"undo and future activity change use no provider")
        final_plan=await prog()
        reply=await page.evaluate("s=>window.__rw.coachVoiceChange(s)",request)
        check(reply["pending"] is True,"Coach reviews another future edit")
        await page.evaluate("""async()=>{
          const state=await RWDB.get("kv","state");
          state.pause={from:Date.now(),why:"paused in another window"};
          await RWDB.put("kv","state",state);
        }""")
        reply=await page.evaluate("()=>window.__rw.coachVoiceChange('yes',{confirm:true})")
        check(reply["saved"] is False and await prog()==final_plan,"a concurrent schedule change blocks the stale future write")
        print("Future cardio changes cannot edit the template before the plan starts")
        fixed_monday=await page.evaluate("""()=>{
          const d=new Date();d.setDate(d.getDate()-((d.getDay()+6)%7));d.setHours(12,0,0,0);return d.toISOString();
        }""")
        await page.clock.set_fixed_time(fixed_monday)
        await page.evaluate("""async()=>{
          const state=await RWDB.get("kv","state"), friday=new Date();friday.setDate(friday.getDate()+4);
          state.startDate=new Date(+friday-friday.getTimezoneOffset()*60000).toISOString().slice(0,10);
          state.pause=null;state.dayOverrides={};await RWDB.put("kv","state",state);
          const p=await RWDB.get("programs","cp");
          p.weeksTotal=2;p.blocks=[{...p.blocks[0],weeks:[1,2],days:[{...p.blocks[0].days[0],dow:2}]}];
          await RWDB.put("programs","cp",p);
        }""")
        await page.reload()
        await page.locator("#coachIn").wait_for()
        before=await prog()
        preview=await say(phrase+" going forward")
        check("Replace only Elliptical" in preview,f"planned-start edge previews the recurring split: {preview}")
        await page.locator("[data-act=coachChangeConfirm]").last.wait_for()
        await tap("coachChangeConfirm")
        after=await prog()
        def week_items(p,week): return next(b for b in p["blocks"] if week in b["weeks"])["days"][0]["items"]
        check(week_items(after,1)==week_items(before,1) and
              len(week_items(after,2))==len(week_items(before,2))+2,
              "the Tuesday before Friday's start stays untouched; the next week's Tuesday receives the edit")
        check(len(ai)==scope_calls,"start-date scheduling is local with no AI calls")
        print("Broad future cardio edits accept conversational durations and segment counts")
        await tap("coachChangeUndo")
        bulk_before=await prog()
        bulk_request="Break up all twenty-minute cardio blocks into four shorter pieces"
        reply=await page.evaluate("s=>window.__rw.coachVoiceChange(s)",bulk_request)
        check(reply["pending"] is True, "a conversational voice request opens the program review")
        check(await prog()==bulk_before, "the program is unchanged before approval")
        await tap("coachChangeConfirm")
        bulk_after=await prog()
        check(week_items(bulk_after,1)==week_items(bulk_before,1), "days before the scheduled start keep their original cardio")
        five_min=[row for row in week_items(bulk_after,2) if row["exId"]=="elliptical-steady" and row["reps"]=="5 min"]
        check(len(five_min)==4 and len(ai)==scope_calls, "the saved program has four equal parts with no provider call")
        await tap("coachChangeUndo")
        check((await prog())["blocks"]==bulk_before["blocks"],"the bulk edit can be undone")
        print("Skip one exact, named set without changing a different lift")
        skip_named="Skip set 2 of Barbell bench press today"
        skip_calls=len(ai)
        read_skip=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
        confirm_skip=page.locator("[data-act=coachChangeConfirm]")
        async def seed_skip(mode="ordinary"):
            await page.evaluate("""async mode=>{
              const now=Date.now(), at=now-12000;
              const z=(id,done=false)=>({id,t:'n',done,w:done?'135':'140',r:'8',u:'lb',...(done?{at,feedback:{note:'Keep completed set',effort:'right'}}:{})});
              const curl={uid:'current',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:2,reps:'8',rest:120},
                sets:[z('curl-done',true),z('curl-next')]};
              const bench={uid:'named',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:3,reps:'8',rest:120},
                sets:[z('bench-done',true),z('bench-second'),...(mode==='sole'?[]:[z('bench-third')])]};
              const duplicate={...bench,uid:'repeated',sets:[z('dupe-one'),z('dupe-two'),z('dupe-three')]};
              await RWDB.put('kv','active',{id:'exact-skip-'+mode,name:'Exact named skip fixture',start:now-90000,swaps:[],programId:'cp',
                ...(mode==='rest'?{restEnd:now+180000,restFor:curl.name,restSource:{exercise:curl.uid,set:'curl-done',at}}:{}),
                exercises:[curl,bench,...(mode==='duplicate'?[duplicate]:[])]});
            }""",mode)
            await page.reload()
            await page.locator("#coachIn").wait_for()
            return await read_skip()
        for mode,request in [("sole",skip_named),("duplicate",skip_named),("rest",skip_named),
            ("ordinary","Skip set 2 of Barbell bench press in future workouts"),("ordinary","Skip set 2 of Incline barbell bench press")]:
            before_skip=await seed_skip(mode)
            reply_text=await say(request)
            check(await confirm_skip.count()==0 and await read_skip()==before_skip and len(ai)==skip_calls,
                  f"{mode}: unsupported or ambiguous skip never trims the default lift or calls a provider: {reply_text}")

        before_skip=await seed_skip()
        skip_preview=await say(skip_named)
        check("Barbell bench press" in skip_preview and "set 2" in skip_preview.lower() and await confirm_skip.count()==1,skip_preview)
        check(await read_skip()==before_skip and len(ai)==skip_calls,"skip preview writes no workout data")
        await page.evaluate("""async()=>{
          const latest=await RWDB.get('kv','active');
          const target=latest.exercises[1].sets[1]; target.done=true;target.at=Date.now();target.w='145';
          await RWDB.put('kv','active',latest);
        }""")
        winning=await read_skip()
        prior_undo=await page.locator("[data-act=coachChangeUndo]").count()
        await tap("coachChangeConfirm")
        check(await read_skip()==winning and await page.locator("[data-act=coachChangeUndo]").count()==prior_undo,
              "a set completed after review cannot be removed or given Undo")

        for request,removed in [(skip_named,1),("Skip the final set of Barbell bench press",2)]:
            before_skip=await seed_skip()
            skip_preview=await say(request)
            check("Barbell bench press" in skip_preview and f"set {removed+1}" in skip_preview.lower() and await confirm_skip.count()==1,skip_preview)
            await say("yes")
            check(await read_skip()==before_skip and await confirm_skip.count()==1,"a bare yes never applies exact removal")
            await tap("coachChangeConfirm")
            after_skip=await read_skip()
            original_bench=before_skip[0]["exercises"][1]
            expected_bench={**original_bench,"sets":[row for i,row in enumerate(original_bench["sets"]) if i!=removed],
                "target":{**original_bench["target"],"sets":2}}
            expected_workout={**before_skip[0],"exercises":[before_skip[0]["exercises"][0],expected_bench]}
            check(after_skip==[expected_workout,*before_skip[1:]],
                  "only the exact named open row is removed; completed rows, other lift, timers, History and plan are intact")
            await tap("coachChangeUndo")
            check(await read_skip()==before_skip and len(ai)==skip_calls,"Undo restores the exact row and order without a provider call")

        await seed_skip()
        await page.goto(BASE+"/#train")
        await page.get_by_role("button",name="Guided Coach",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).uncheck()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        before_guided=await read_skip()
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill(skip_named)
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("Open Coach for the on-screen review")
        check(await read_skip()==before_guided and len(ai)==skip_calls,"Guided opens a local written review without skipping or asking AI")
        await page.goto(BASE+"/#coach")
        await expect(confirm_skip).to_have_count(1)
        check("Barbell bench press" in await page.locator("#chat .msg.a").last.inner_text(),"the correct named lift keeps its own pending card")
        await tap("coachChangeConfirm")
        after_guided=await read_skip()
        check([z["id"] for z in after_guided[0]["exercises"][1]["sets"]]==["bench-done","bench-third"] and
              after_guided[0]["exercises"][0]==before_guided[0]["exercises"][0] and len(ai)==skip_calls,
              "the Coach review skips the named row, not the next exercise")
        await tap("coachChangeUndo")
        check(await read_skip()==before_guided,"the exact guided-request skip can be undone")
        print("Correct one exact older completed set")
        # The saved chat keeps the latest 200 messages, so start a new chat here: an Undo trimmed off the top would change the count below.
        await page.locator("[data-act=clearChat]").click()
        await expect(page.locator("#chat .msg.a")).to_have_count(0)
        named_correction="Correct set 1 of Barbell bench press to 8 reps at 135 pounds"
        correction_calls=len(ai)
        read_correction=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
        exact_approval=page.locator('[data-act=coachChangeConfirm]')
        async def seed_correction(mode):
            await page.evaluate("""async mode=>{
              const now=Date.now(), state=await RWDB.get('kv','state');
              Object.assign(state.settings,{units:'lb',guideAutoStart:false});
              await RWDB.put('kv','state',state);
              const older={id:'bench-old',t:'n',done:true,r:'7',w:'125',u:'lb',at:now-30000,rpe:'8',rir:0,
                feedback:{note:'Exact old set note to keep private',effort:'hard',stoppedEarly:false}};
              const bench={uid:'bench-real',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
                target:{sets:2,reps:'8',rest:120},sets:[older,{...older,id:'bench-newer',r:'6',w:'145',at:now-22000}]};
              const curl={uid:'curl-current',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',
                target:{sets:2,reps:'8',rest:120},sets:[
                  {id:'curl-last',t:'n',done:true,r:'5',w:'35',u:'lb',at:now-8000},
                  {id:'curl-next',t:'n',done:false,r:'',w:'',u:'lb'}]};
              const duplicate={...bench,uid:'bench-repeat',sets:[{...older,id:'bench-other',w:'455'}]};
              const running=mode==='saved';
              const row={id:'review-numbered-'+mode,name:'Correct exact older set fixture',programId:'cp',start:now-120000,
                workoutNote:'Preserve original workout metadata',swaps:[],
                ...(running?{restEnd:now+180000,restFor:curl.name,restSource:{exercise:curl.uid,set:'curl-last',at:curl.sets[0].at}}:{}),
                exercises:[curl,bench,...(mode==='duplicate'?[duplicate]:[])]};
              await RWDB.put('kv','active',row);
            }""",mode)
            await page.reload()
            await page.locator("#coachIn").wait_for()
            return await read_correction()
        initial=await seed_correction("duplicate")
        result=await say(named_correction)
        check("one exact lift" in result and await exact_approval.count()==0 and await read_correction()==initial and len(ai)==correction_calls,
              f"a latest record cannot break a duplicate name tie: {result}")
        for mode in ("stale","saved","guided"):
            initial=await seed_correction(mode)
            if mode=="guided":
                await page.goto(BASE+"/#train")
                await page.get_by_role("button",name="Guided Coach",exact=True).click()
                await page.get_by_label("Speak workout cues",exact=True).uncheck()
                await page.get_by_role("button",name="Start guided workout",exact=True).click()
                initial=await read_correction()
                await page.get_by_role("button",name="Type check-in",exact=True).click()
                await page.locator("#guideInput").fill(named_correction)
                await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
                await expect(page.locator("#guidedStatus")).to_contain_text("Open Coach for the on-screen review")
                await page.goto(BASE+"/#coach")
                await expect(exact_approval).to_have_count(1)
                preview=await page.locator("#chat .msg.a").last.inner_text()
            else:
                preview=await say(named_correction)
            check("Barbell bench press" in preview and "set 1" in preview.lower() and "135 lb" in preview and "125 lb" in preview and "7 reps" in preview,
                  f"review shows actual prior and corrected values of the older set: {preview}")
            check("Exact old set note to keep private" not in preview,"written preview does not echo the saved note")
            check(await exact_approval.count()==1 and await read_correction()==initial and len(ai)==correction_calls,
                  "review alone never edits the confirmed row or calls a provider")
            if mode=="stale":
                await page.evaluate("""async()=>{
                  const w=await RWDB.get('kv','active');
                  w.exercises[1].sets[0].w='132';await RWDB.put('kv','active',w);
                }""")
                winning=await read_correction()
                existing_undo=await page.locator('[data-act=coachChangeUndo]').count()
                result=await tap("coachChangeConfirm")
                check("Nothing was saved" in result and await read_correction()==winning and
                      await page.locator('[data-act=coachChangeUndo]').count()==existing_undo and await exact_approval.count()==0,
                      "concurrent set edit stays intact; stale card never reoffers an ordinal automatically and offers no Undo")
                continue
            result=await say("yes")
            check("Use Make this change" in result and await read_correction()==initial and len(ai)==correction_calls and await exact_approval.count()==1,
                  f"bare yes cannot edit the saved set: {result}")
            await tap("coachChangeConfirm")
            changed=await read_correction()
            old=initial[0]["exercises"][1]
            corrected={**old["sets"][0],"r":"8","w":"135","u":"lb"}
            check(changed==[{**initial[0],"exercises":[initial[0]["exercises"][0],{**old,"sets":[corrected,old["sets"][1]]}]},*initial[1:]],
                  "actual reps/load of only the named older set changed; rest, private note, effort, RIR and other records stay exact")
            await tap("coachChangeUndo")
            check(await read_correction()==initial and len(ai)==correction_calls,"Undo restores exact active workout without a provider call")
        check(not errors, f"no page errors {errors}")
        await never_planned_library_swap(browser)
        await exact_feedback_reserve_hold(browser)
        await stale_gym_switch(browser)
        await exact_same_gym_refresh(browser)
        for mode in ("saved","decline","stale","profile","program","other-topic"):
            await exact_delegated_substitute(browser,mode)
        for timer_words in (None, "Stop the rest timer", "Cancel the rest timer"):
            await exact_single_next_set_refusal(browser,timer_words)
        for mode in ("typed","multi","gear-revise","gear-none","gear-stale","gear-initial","clarify","back","planned-gear-only","profile-gear-only","stale","voice","guided","guided-rest-next","guided-rest-next-gear","guided-rest-next-paused","guided-rest-next-stale","guided-open-lift-next","guided-open-lift-blocked","guided-music","guided-cardio","guided-cardio-stale"):
            await grounded_swap(browser,mode)
        await grounded_swap(browser,"guided",request_override="Can you swap out the bench press in this workout?")
        await grounded_swap(browser,"guided",request_override="Can you swap out the bench press?")
        for mode in ("guided-swap-current-finished","guided-swap-current-open","guided-swap-current-ready",
                     "guided-swap-current-paused","guided-swap-current-stale"):
            await grounded_swap(browser,mode)
        for mode in ("guided-rest-next-steady","guided-rest-next-steady-stale"):
            await grounded_swap(browser,mode)
        for mode in ("guided-cardio-later-steady","guided-cardio-later-stale","guided-cardio-later-unsupported","guided-cardio-later-next"):
            await grounded_swap(browser,mode)
        await exact_named_swap_with_rest(browser)
        await exact_cardio_split_source_duration(browser)
        await browser.close()
    print("coach_change_accept: PASS")

try: asyncio.run(main())
except Fail as e: print("FAIL", e); sys.exit(1)
