"""Every Coach feature end to end through typed chat (owner, 2026-12-21: "every feature works by itself and with Coach").
A mocked AI answers each request with the tool call a real provider would make (the beyondrep-tools block ai-provider.js
builds from native calls). For each case the app must show a review card when one is needed (confirmed here), save
the change, and the saved data must read back as asked. Each case starts from the same seeded account.
MATRIX_ONLY=name1,name2 runs some cases; MATRIX_OBSERVE=1 prints Coach's replies."""
import asyncio, json, os, sys
from datetime import datetime, timezone
from playwright.async_api import async_playwright

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
src = open(os.path.join(os.path.dirname(__file__), "control_audit_accept.py")).read()
SEED = src.split('SEED = r"""')[1].split('"""')[0]
SNAPSHOT = src.split('SNAPSHOT = """')[1].split('"""')[0]
RESTORE = src.split('RESTORE = """')[1].split('"""')[0]
ACTIVE = r"""async()=>{const now=Date.now();const set=(id,done,w,r)=>({id,t:'n',w,u:'lb',r,rpe:'',min:'',dist:'',done,...(done?{at:now-60e3}:{})});
 await RWDB.put('kv','active',{id:'w1',name:'Upper',programId:'audit',wk:1,dow:2,start:now-900e3,swaps:[],exercises:[
  {uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',role:'main',target:{sets:3,reps:'5',rest:120},sets:[set('b1',true,'185','5'),set('b2',false,'185',''),set('b3',false,'185','')]},
  {uid:'r',exId:'seated-cable-row',name:'Seated cable row',kind:'strength',target:{sets:3,reps:'10',rest:90},sets:[set('r1',false,'120',''),set('r2',false,'120',''),set('r3',false,'120','')]},
  {uid:'c',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:3,reps:'12',rest:60},sets:[set('c1',false,'30',''),set('c2',false,'30',''),set('c3',false,'30','')]}]});}"""

YDAY = "const y=new Date(Date.now()-864e5);const yk=`${y.getFullYear()}-${String(y.getMonth()+1).padStart(2,'0')}-${String(y.getDate()).padStart(2,'0')}`;"
SETUPS = {
  "macro-targets": "async()=>{const s=await RWDB.get('kv','state');s.profile={...s.profile,foodPreferences:{...(s.profile.foodPreferences||{}),calories:2300,carbs:250,fat:70}};await RWDB.put('kv','state',s);}",
  "paused": "async()=>{const a=await RWDB.get('kv','active');a.pausedAt=Date.now()-60e3;await RWDB.put('kv','active',a);}",
  "resting": "async()=>{const a=await RWDB.get('kv','active');a.restEnd=Date.now()+90e3;a.restFor='b';await RWDB.put('kv','active',a);}",
  "water": "async()=>{const d=new Date();const k=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;await RWDB.put('kv','hydration',{days:{[k]:[{id:'wseed',ml:500,at:Date.now()-60e3}]}});}",
  "memory": "async()=>{const s=await RWDB.get('kv','state');s.coachMemory=[{id:'m1',text:'Hates burpees',category:'preference',at:Date.now()}];await RWDB.put('kv','state',s);}",
  "yesterday-food": "async()=>{" + YDAY + "await RWDB.put('meals',yk,[{id:'y1',name:'Eggs',cal:150,protein:12,carbs:1,fat:10}]);}",
}
# name, needs an active workout, tool call, check (async JS returning true when the saved data is right)
CASES = [
  # Workout in progress
  ("workout pause", True, {"tool":"workout", "action":"pause"}, "async()=>!!(await RWDB.get('kv','active'))?.pausedAt"),
  ("timer start rest", True, {"tool":"timer", "action":"start_rest", "seconds":90}, "async()=>((await RWDB.get('kv','active'))?.restEnd||0)>Date.now()"),
  ("set log", True, {"tool":"set", "action":"log", "exercise":"Barbell bench press", "reps":5, "weight":190, "unit":"lb"},
     "async()=>{const a=await RWDB.get('kv','active'),s=a.exercises[0].sets[1];return s.done&&s.w=='190'&&s.r=='5'&&a.restEnd>Date.now()&&a.restSource?.set===s.id;}"),
  ("set correct last", True, {"tool":"set", "action":"correct", "exercise":"Barbell bench press", "reps":6, "weight":185, "unit":"lb"},
     "async()=>{const s=(await RWDB.get('kv','active')).exercises[0].sets[0];return s.r=='6';}"),
  ("workout skip exercise", True, {"tool":"workout", "action":"skip_exercise"}, "async()=>(await RWDB.get('kv','active')).exercises.some(e=>e.skipped)"),
  ("workout finish", True, {"tool":"workout", "action":"complete"}, "async()=>!(await RWDB.get('kv','active'))&&(await RWDB.all('sessions')).some(([k,s])=>s.id==='w1'||s.name==='Upper'&&s.start>Date.now()-3600e3)"),
  ("today add exercise", True, {"tool":"workout_edit", "scope":"today", "operations":[{"op":"add", "exercise":"Hammer curl", "sets":3, "reps":"12"}]},
     "async()=>(await RWDB.get('kv','active')).exercises.some(e=>e.exId==='hammer-curl')"),
  ("today swap exercise", True, {"tool":"workout_edit", "scope":"today", "operations":[{"op":"replace", "from":"Dumbbell curl", "to":"Hammer curl"}]},
     "async()=>{const a=await RWDB.get('kv','active');return a.exercises.some(e=>e.exId==='hammer-curl')&&!a.exercises.some(e=>e.exId==='dumbbell-curl'&&!e.skipped);}"),
  # Plan
  ("schedule move day (week)", False, {"tool":"schedule", "action":"move_day", "fromDay":"thursday", "toDay":"friday", "scope":"week"},
     "async()=>{const p=await RWDB.get('programs','audit');const wk=p.blocks.find(b=>b.days.some(d=>d.dow===5&&d.name==='Full'));const rest=p.blocks.filter(b=>b!==wk);return !!wk&&rest.length>0&&rest.every(b=>b.days.some(d=>d.dow===4));}"),
  ("schedule swap days", False, {"tool":"schedule", "action":"swap_days", "fromDay":"monday", "toDay":"tuesday", "scope":"program"},
     "async()=>{const p=await RWDB.get('programs','audit');const later=p.blocks.filter(b=>!b.weeks.includes(1));return later.length>0&&later.every(b=>b.days.find(d=>d.dow===1)?.name==='Upper'&&b.days.find(d=>d.dow===2)?.name==='Lower');}"),
  ("schedule rename day", False, {"tool":"schedule", "action":"rename_day", "fromDay":"thursday", "name":"Full body", "scope":"program"},
     "async()=>(await RWDB.get('programs','audit')).blocks.every(b=>b.days.find(d=>d.dow===4)?.name==='Full body')"),
  ("schedule skip day (week)", False, {"tool":"schedule", "action":"skip_day", "fromDay":"saturday", "scope":"week"},
     "async()=>{const p=await RWDB.get('programs','audit');return p.blocks.some(b=>!b.days.some(d=>d.dow===6&&d.items.some(i=>i.kind!=='warmup')))&&p.blocks.some(b=>b.days.some(d=>d.dow===6));}"),
  ("schedule add cardio day", False, {"tool":"schedule", "action":"add_day", "toDay":"sunday", "scope":"program", "workoutType":"cardio", "exercises":[{"exercise":"Rowing machine — steady", "minutes":25}]},
     "async()=>(await RWDB.get('programs','audit')).blocks.every(b=>b.days.some(d=>d.dow===0&&d.items.some(i=>i.exId==='rowing-machine-steady')))"),
  ("plan edit append", False, {"tool":"plan_edit", "scope":"program", "days":[{"day":"monday", "mode":"append", "items":[{"exercise":"Dumbbell curl", "sets":3, "reps":"12"}]}]},
     "async()=>(await RWDB.get('programs','audit')).blocks.every(b=>b.days.find(d=>d.dow===1).items.some(i=>i.exId==='dumbbell-curl'))"),
  ("plan bulk weight", False, {"tool":"workout_edit", "scope":"program", "operations":[{"op":"bulk_load", "delta":5, "unit":"lb"}]},
     "async()=>(await RWDB.get('programs','audit')).blocks.every(b=>b.days.find(d=>d.dow===1).items[0].load==='230 lb')"),
  ("plan create", False, {"tool":"plan_create", "name":"Matrix plan", "weeks":4, "start":"later", "days":[{"day":"monday", "items":[{"exercise":"Back squat", "sets":5, "reps":"5"}]}]},
     "async()=>(await RWDB.all('programs')).some(([k,p])=>p.name==='Matrix plan')"),
  ("program build opens builder", False, {"tool":"program_build", "name":"Generated", "goal":"strength", "weeks":8, "daysPerWeek":3, "sessionMinutes":45, "experience":"intermediate", "equipment":["bb","db"]},
     "async()=>!!document.querySelector('#sheet')||location.hash.startsWith('#build')"),
  # Nutrition
  ("nutrition log entry", False, {"tool":"nutrition", "action":"log_entry", "foodName":"Banana", "meal":"snack", "calories":105, "protein":1, "carbs":27, "fat":0, "date":"today"},
     "async()=>{const d=new Date();const k=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;return (await RWDB.get('meals',k)||[]).some(e=>/banana/i.test(e.name));}"),
  ("nutrition remove entry", False, {"tool":"nutrition", "action":"remove", "foodName":"Oatmeal", "date":"today"},
     "async()=>{const d=new Date();const k=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;return !(await RWDB.get('meals',k)||[]).some(e=>e.name==='Oatmeal');}"),
  ("nutrition servings", False, {"tool":"nutrition", "action":"edit", "foodName":"Oatmeal", "quantity":2, "date":"today"},
     "async()=>{const d=new Date();const k=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;return (await RWDB.get('meals',k)||[]).find(e=>e.name==='Oatmeal')?.cal==600;}"),
  ("nutrition targets", False, {"tool":"nutrition", "action":"set_targets", "calGoal":2400, "proteinGoal":180},
     "async()=>{const f=(await RWDB.get('kv','state')).profile.foodPreferences||{};return f.calories===2400&&f.protein===180;}"),
  ("nutrition carb and fat targets", False, {"tool":"nutrition", "action":"set_targets", "carbsGoal":250, "fatGoal":70},
     "async()=>{const f=(await RWDB.get('kv','state')).profile.foodPreferences||{};return f.carbs===250&&f.fat===70;}"),
  ("food entry edit", False, {"tool":"food_edit", "op":"update", "date":"today", "food":"Chicken bowl", "set":{"cal":700}},
     "async()=>{const d=new Date();const k=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;return (await RWDB.get('meals',k)||[]).find(e=>e.name==='Chicken bowl')?.cal===700;}"),
  # Body, water, reminders, profile, memory, settings, gym, navigation
  ("body log weight", False, {"tool":"body", "action":"log", "metric":"weight", "value":198, "unit":"lb"},
     "async()=>{const s=await RWDB.get('kv','state');return (s.body||[]).some(r=>Math.round(r.weight)===198);}"),
  ("body edit waist", False, {"tool":"body", "action":"edit", "metric":"waist", "value":35, "unit":"in", "date":"yesterday"},
     "async()=>{const s=await RWDB.get('kv','state');return (s.body||[]).some(r=>r.waist===35);}"),
  ("hydration log", False, {"tool":"hydration", "action":"log", "amount":16, "unit":"oz"},
     "async()=>{const w=await RWDB.get('kv','hydration');return !!w&&Object.values(w.days||{}).some(list=>list.some(e=>e.ml>=470&&e.ml<=475));}"),
  ("reminders enable", False, {"tool":"reminders", "action":"enable", "start":"07:00", "end":"20:00"},
     "async()=>{const r=await RWDB.get('kv','workoutReminders');return r?.settings?.enabled===true;}"),
  ("autonomy", False, {"tool":"autonomy", "action":"set", "level":"advanced"}, "async()=>(await RWDB.get('kv','state')).settings.coachAutonomy==='advanced'"),
  ("profile days per week", False, {"tool":"profile", "daysPerWeek":5}, "async()=>(await RWDB.get('kv','state')).profile.daysPerWeek===5"),
  ("profile avoid exercise", False, {"tool":"profile", "avoidAdd":"lunges"}, "async()=>JSON.stringify((await RWDB.get('kv','state')).avoidExercises||[]).toLowerCase().includes('lunge')||JSON.stringify((await RWDB.get('kv','state')).profile).toLowerCase().includes('lunge')"),
  ("memory remember", False, {"tool":"memory", "action":"remember", "text":"Hates burpees", "category":"preference"},
     "async()=>JSON.stringify((await RWDB.get('kv','state')).coachMemory||[]).includes('burpees')"),
  ("settings several", False, {"tool":"settings", "changes":[{"key":"textSize", "value":"larger"}, {"key":"restDefault", "value":120}]},
     "async()=>{const s=(await RWDB.get('kv','state')).settings;return s.textSize==='larger'&&s.restDefault===120;}"),
  ("history fix", False, {"tool":"history_edit", "workout":{"date":"__H1__"}, "operations":[{"op":"note", "note":"Matrix note"}]},
     "async()=>(await RWDB.get('sessions','h1')).workoutNote==='Matrix note'"),
  ("open progress photos", False, {"tool":"navigate", "screen":"photos"},
     "async()=>location.hash==='#photos'&&!!document.querySelector('.photo-journal h1')&&(await RWDB.all('progressPhotos')).length===0"),
  ("open saved workouts", False, {"tool":"navigate", "screen":"workouts"},
     "async()=>location.hash==='#workouts'&&!!document.querySelector('h1')"),
  ("open gym scanner without camera",False,{"tool":"navigate","screen":"scan"},
     "async()=>location.hash==='#scan'&&!!document.querySelector('#scanGym')&&!document.querySelector('video[src]')"),
  ("navigate", False, {"tool":"navigate", "screen":"fuel"}, "async()=>location.hash.startsWith('#fuel')"),
  ("batch", False, {"tool":"batch", "calls":[{"tool":"beyondrep_autonomy", "action":"set", "level":"recommend"}, {"tool":"beyondrep_hydration", "action":"log", "amount":250, "unit":"ml"}]},
      "async()=>(await RWDB.get('kv','state')).settings.coachAutonomy==='recommend'"),
  # More workout controls
  ("workout resume", "paused", {"tool":"workout", "action":"resume"}, "async()=>!(await RWDB.get('kv','active'))?.pausedAt"),
  ("timer extend", "resting", {"tool":"timer", "action":"extend", "seconds":30}, "async()=>((await RWDB.get('kv','active'))?.restEnd||0)>Date.now()+100e3"),
  ("timer pause", "resting", {"tool":"timer", "action":"pause"}, "async()=>((await RWDB.get('kv','active'))?.restPausedMs||0)>0"),
  ("timer reset", "resting", {"tool":"timer", "action":"reset"}, "async()=>{const a=await RWDB.get('kv','active');return !(a.restEnd>Date.now())&&!a.restPausedMs;}"),
  ("set correct by date", False, {"tool":"set", "action":"correct_history", "date":"__H1__", "exercise":"Back squat", "setIndex":2, "reps":6, "weight":230, "unit":"lb"},
     "async()=>{const z=(await RWDB.get('sessions','h1')).exercises[0].sets[1];return z.w=='230'&&z.r=='6';}"),
  # More plan changes
  ("schedule training days", False, {"tool":"schedule", "action":"training_days", "days":["monday", "wednesday", "friday", "saturday"]},
     "async()=>{const p=await RWDB.get('programs','audit');const b=p.blocks.find(b=>!b.weeks.includes(1))||p.blocks.at(-1);return JSON.stringify(b.days.filter(d=>d.items.some(i=>i.kind!=='warmup')).map(d=>d.dow).sort())==='[1,3,5,6]';}"),
  ("schedule deload next week", False, {"tool":"schedule", "action":"deload", "week":"next"},
     "async()=>JSON.stringify(await RWDB.get('programs','audit')).match(/deload/i)!==null"),
  ("plan reorder", False, {"tool":"workout_edit", "scope":"program", "operations":[{"op":"reorder", "exercise":"Romanian deadlift (barbell)", "where":"first", "day":"monday"}]},
     "async()=>(await RWDB.get('programs','audit')).blocks.filter(b=>!b.weeks.includes(1)).every(b=>b.days.find(d=>d.dow===1).items[0].exId==='romanian-deadlift-barbell')"),
  ("plan superset", False, {"tool":"workout_edit", "scope":"program", "operations":[{"op":"superset", "exercise":"Barbell bench press", "other":"Seated cable row", "action":"pair", "day":"tuesday"}]},
     "async()=>/group|superset/.test(JSON.stringify((await RWDB.get('programs','audit')).blocks.at(-1).days.find(d=>d.dow===2)))"),
  ("plan replace day", False, {"tool":"plan_edit", "scope":"program", "days":[{"day":"saturday", "mode":"replace", "name":"Bike", "items":[{"exercise":"Spin bike — steady", "minutes":40}]}]},
     "async()=>(await RWDB.get('programs','audit')).blocks.every(b=>b.days.find(d=>d.dow===6)?.items[0]?.exId==='spin-bike-steady')"),
  ("plan create and start", False, {"tool":"plan_create", "name":"Started plan", "weeks":6, "start":"now", "phases":[{"name":"Base", "weeks":4}, {"name":"Peak", "weeks":2}],
     "days":[{"day":"monday", "items":[{"exercise":"Back squat", "sets":5, "reps":"5"}]}, {"day":"thursday", "items":[{"exercise":"Barbell bench press", "sets":5, "reps":"5"}]}]},
     "async()=>{const s=await RWDB.get('kv','state');const p=await RWDB.get('programs',s.activeProgramId);return p?.name==='Started plan'&&p.blocks.length===2;}"),
  # More nutrition
  ("nutrition move to meal", False, {"tool":"nutrition", "action":"move", "foodName":"Chicken bowl", "meal":"dinner", "date":"today"},
     "async()=>JSON.stringify(await RWDB.get('kv','foodMeals')||{}).includes('dinner')"),
  ("nutrition clear day", False, {"tool":"nutrition", "action":"clear_day", "date":"today"},
     "async()=>{const d=new Date();const k=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;return (await RWDB.get('meals',k)||[]).length===0;}"),
  ("nutrition copy yesterday", False, {"tool":"nutrition", "action":"copy_day", "date":"today"},
     "async()=>{const d=new Date();const k=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;return (await RWDB.get('meals',k)||[]).length>2;}", "yesterday-food"),
  ("food entry delete", False, {"tool":"food_edit", "op":"delete", "date":"today", "food":"Oatmeal"},
     "async()=>{const d=new Date();const k=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;return !(await RWDB.get('meals',k)||[]).some(e=>e.name==='Oatmeal');}"),
  # More body, water, reminders, gym, memory, profile, settings, History
  ("body delete", False, {"tool":"body", "action":"delete", "metric":"waist", "date":"__BODY7__"},
     "async()=>!((await RWDB.get('kv','state')).body||[]).some(r=>r.waist===36)"),
  ("hydration undo", "water", {"tool":"hydration", "action":"undo"}, "async()=>{const w=await RWDB.get('kv','hydration');return !Object.values(w?.days||{}).some(l=>l.some(e=>e.id==='wseed'));}"),
  ("reminders window", False, {"tool":"reminders", "action":"set_window", "start":"06:00", "end":"09:00"},
     "async()=>/06:00|\"360\"|:360/.test(JSON.stringify(await RWDB.get('kv','workoutReminders')||{}))"),
  ("reminders days", False, {"tool":"reminders", "action":"set_days", "days":["monday", "wednesday", "friday"]},
     "async()=>/\\[1,3,5\\]|monday/i.test(JSON.stringify(await RWDB.get('kv','workoutReminders')||{}))"),
  ("gym equipment limit", True, {"tool":"gym", "action":"equipment_limit", "exercise":"Dumbbell curl", "limit":25, "unit":"lb", "scope":"workout"},
     "async()=>{const a=await RWDB.get('kv','active');const e=a.exercises.find(x=>x.uid==='c');return e.sets.filter(z=>!z.done).every(z=>Number(z.w)<=25);}"),
  ("memory forget", "memory", {"tool":"memory", "action":"forget", "text":"Hates burpees"}, "async()=>!JSON.stringify((await RWDB.get('kv','state')).coachMemory||[]).includes('burpees')"),
  ("memory temporary", False, {"tool":"memory", "action":"temporary", "text":"Traveling this week", "until":"2030-12-28"},
     "async()=>JSON.stringify((await RWDB.get('kv','state')).coachMemory||[]).includes('Traveling')"),
  ("profile goal", False, {"tool":"profile", "goal":"fat loss"}, "async()=>/fat|lose|loss/i.test(JSON.stringify((await RWDB.get('kv','state')).profile.goals))"),
  ("settings appearance", False, {"tool":"settings", "changes":[{"key":"appearance", "value":"light"}, {"key":"accentColor", "value":"emerald"}]},
     "async()=>{const s=(await RWDB.get('kv','state')).settings;return s.appearance==='light'&&s.accentColor==='emerald'&&document.documentElement.dataset.accent==='emerald';}"),
  ("history add exercise", False, {"tool":"history_edit", "workout":{"date":"__H1__"}, "operations":[{"op":"add_exercise", "exercise":"Dumbbell curl", "sets":2, "reps":12, "weight":30}]},
     "async()=>(await RWDB.get('sessions','h1')).exercises.some(e=>e.exId==='dumbbell-curl'&&e.sets.length===2)"),
  ("history delete", False, {"tool":"history_edit", "workout":{"date":"__H1__"}, "operations":[{"op":"delete_workout"}]}, "async()=>!(await RWDB.get('sessions','h1'))"),
  # Reads: the app answers a read call with its own data in the follow-up request to the AI.
  ("read history", False, {"tool":"read", "kind":"history"}, "READ:Barbell bench press"),
  ("read plan", False, {"tool":"read", "kind":"plan"}, "READ:Romanian deadlift"),
  ("read nutrition", False, {"tool":"read", "kind":"nutrition"}, "READ:Chicken bowl"),
  ("read nutrition targets", False, {"tool":"read", "kind":"nutrition"}, "READ:\\\"dailyTargets\\\":{\\\"calories\\\":2300,\\\"carbs\\\":250,\\\"fat\\\":70}", "macro-targets"),
  ("read body", False, {"tool":"read", "kind":"body"}, "READ:202"),
  ("read settings", False, {"tool":"read", "kind":"settings"}, "READ:restDefault"),
  ("history log missed", False, {"tool":"history_edit", "operations":[{"op":"log_workout", "name":"Missed rows", "date":"__H1__", "exercises":[{"exercise":"Seated cable row", "sets":[{"weight":120, "reps":10}]}]}]},
     "async()=>(await RWDB.all('sessions')).some(([k,s])=>s.name==='Missed rows')"),
]

SAID = {
  "set log": "bench press, 5 reps at 190 pounds",
  "set correct last": "my last bench press set was actually 6 at 185 pounds",
}

async def main():
    only = set(filter(None, (os.environ.get("MATRIX_ONLY") or "").split(",")))
    failed, passed = [], []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", timezone_id="UTC")
        reply = {"call":None}
        seen = []   # every coach request body, so a read case can check the app sent its data back to the AI
        async def route(r):
            u = r.request.url
            if not u.startswith(BASE + "/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if "/api/ai" in u:
                body = r.request.post_data_json or {}
                if body.get("task") == "coach": seen.append(json.dumps(body))
                if body.get("task") != "coach" or not reply["call"]: return await r.fulfill(json={"text":"Fixture."})
                call, reply["call"] = reply["call"], None
                return await r.fulfill(json={"text":"On it.\n```beyondrep-tools\n" + json.dumps([call]) + "\n```", "nativeTools":True})
            if r.request.method != "GET": return await r.fulfill(json={"ok":False}, status=400)
            return await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        page.on("console", lambda m: errors.append("console: " + m.text[:200]) if "Coach tool step failed" in m.text else None)
        page.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
        # A fixed Wednesday, so "this week", "yesterday" and the seeded history always mean the same days.
        await page.clock.install(time=datetime(2026, 12, 23, 17, tzinfo=timezone.utc))
        await page.goto(BASE + "/#coach"); await page.wait_for_timeout(800)
        await page.evaluate(SEED)
        await page.evaluate("async()=>{const s=await RWDB.get('kv','state');Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',coachAutoApply:false,coachAutonomy:'recommend'});await RWDB.put('kv','state',s);}")
        h1day = await page.evaluate("async()=>{const s=await RWDB.get('sessions','h1');const d=new Date(s.start);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}")
        body7 = await page.evaluate("async()=>(await RWDB.get('kv','state')).body.find(r=>r.waist===36).date")
        snap = await page.evaluate(SNAPSHOT)
        for case in CASES:
            name, active, call0, check = case[:4]
            extra = case[4] if len(case) > 4 else None
            if only and name not in only: continue
            call = json.loads(json.dumps(call0).replace("__H1__", h1day).replace("__BODY7__", body7))
            await page.evaluate(RESTORE, snap)
            if active: await page.evaluate(ACTIVE)
            if active in SETUPS: await page.evaluate(SETUPS[active])
            if extra in SETUPS: await page.evaluate(SETUPS[extra])
            await page.goto(BASE + "/#coach"); await page.reload(); await page.wait_for_timeout(700)
            e0 = len(errors)
            n_msgs = await page.locator("#chat .msg.a").count(); n_seen = len(seen)
            reply["call"] = call
            # A set is only saved with numbers the person said (spoken-numbers.js), so these cases say them.
            await page.locator("#coachIn").fill(SAID.get(case[0], f"[matrix case {CASES.index(case)}]")); await page.locator("#coachIn").press("Enter")
            ok = False
            for _ in range(24):
                await page.wait_for_timeout(500)
                confirm = page.locator("[data-act=coachChangeConfirm]")
                if await confirm.count():
                    try: await confirm.last.click(timeout=2000)
                    except Exception: pass
                    await page.wait_for_timeout(600)
                if check.startswith("READ:"):
                    # Only the follow-up request counts: the first one already carries general context.
                    if any(check[5:] in x and "APP DATA" in x for x in seen[n_seen + 1:]): ok = True; break
                elif await page.evaluate(check): ok = True; break
            said = " // ".join([await page.locator("#chat .msg.a").nth(i).inner_text() for i in range(n_msgs, await page.locator("#chat .msg.a").count())])[-400:]
            if os.environ.get("MATRIX_OBSERVE") == "1": print("  ", name, "→", said.replace("\n", " "), "\n   requests:", [x[-300:] for x in seen[n_seen:]])
            if ok and len(errors) == e0: passed.append(name); print(f"  ok {name}", flush=True)
            else: failed.append((name, said.replace("\n", " "), errors[e0:])); print(f"  FAIL {name}: {said.replace(chr(10), ' ')[-300:]} {errors[e0:]}", flush=True)
        await browser.close()
    print(f"{len(passed)} passed, {len(failed)} failed")
    if failed: sys.exit(1)

asyncio.run(main())
