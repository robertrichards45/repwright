/* Repwright local database (IndexedDB). Every write is awaited so a set is on disk the moment it's entered. */
window.RWDB = (() => {
  const NAME = "repwright", VER = 2;
  const STORES = ["kv", "programs", "sessions", "meals", "clips", "progressPhotos"];
  let dbp = null;
  // The open connection is reused, but never past its life: iOS drops IndexedDB connections when the app is
  // suspended ("Connection to Indexed Database server lost"), and a failed open must not be cached either.
  // Before this, one lost connection made every later save fail until the app was restarted (save.failed).
  function open() {
    if (dbp) return dbp.then(db => {
      // A connection iOS has closed throws as soon as a transaction is requested; find out before the save does.
      try { db.transaction("kv", "readonly"); return db; }
      catch (e) { if (!connectionLost(e)) throw e; dropConnection(db); return open(); }
    });
    const p = new Promise((res, rej) => {
      let r;
      try { r = indexedDB.open(NAME, VER); } catch (e) { rej(e); return; }
      r.onupgradeneeded = () => { const d = r.result; for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); };
      r.onsuccess = () => {
        const db = r.result;
        const forget = () => { if (dbp === p) dbp = null; };
        db.onversionchange = () => { db.close(); forget(); };
        db.onclose = forget;
        res(db);
      };
      r.onerror = () => rej(r.error);
      r.onblocked = () => {};
    });
    dbp = p;
    p.catch(() => { if (dbp === p) dbp = null; });
    return p;
  }
  // Failures that mean the connection (not the data) is the problem. The transaction never committed, so it's
  // safe to run it once more on a fresh connection.
  function connectionLost(e) {
    return !!e && (e.name === "InvalidStateError" || e.name === "UnknownError" ||
      e.name === "TransactionInactiveError" || /connection|database server|closing|closed/i.test(String(e.message || "")));
  }
  function dropConnection(d) {
    try { d?.close(); } catch {}
    dbp = null;
  }
  // RW-16.03/RW-42.03: tell this app's other open windows that stored data changed, so a stale window
  // reloads before it can overwrite newer work. BroadcastChannel never delivers to the sender.
  let channel = null;
  try { channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("beyondrep-data") : null; } catch {}
  const reviewedMealOutlineSnapshot=state=>({
    outline:JSON.stringify([state?.mealOutline??null,state?.mealOutlineTimes??null,state?.mealPortionPlan??null]),
    preferences:JSON.stringify(state?.profile?.foodPreferences??{})
  });
  const adaptiveNutritionSnapshot=(state,food,dates)=>JSON.stringify({
    age:state?.profile?.age??null,heightIn:state?.profile?.heightIn??null,goals:state?.profile?.goals??[],
    preferences:state?.profile?.foodPreferences??{},body:state?.body??[],
    bodyOn:state?.settings?.bodyOn!==false,nutritionOn:state?.settings?.nutritionOn!==false,
    coachTargets:state?.nutritionTargets??null,review:state?.adaptiveNutritionReview??null,lastChange:state?.adaptiveNutritionLastChange??null,
    food:dates.map(date=>[date,food[date]??[]])
  });
  const adaptiveTargetState=state=>({
    calories:state?.profile?.foodPreferences?.calories??null,coachCalories:state?.nutritionTargets?.cal??null,
    coachTargetsPresent:!!state?.nutritionTargets,lastChange:state?.adaptiveNutritionLastChange??null
  });
  const foodExportAmount=value=>{
    if(typeof value==="number")return Number.isFinite(value)&&value>=0?value:null;
    if(typeof value!=="string"||!/^(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))return null;
    const n=Number(value);
    return Number.isFinite(n)?n:null;
  };
  function announce(store) { try { channel?.postMessage({store, at:Date.now()}); } catch {} }
  // Local diagnostic bookkeeping holds no workout or settings state. Broadcasting it
  // as a workout write can revoke a microphone, readback, or timer in another tab.
  const localDiagnosticKeys = new Set(["diagQueue","diagTester","crashTimes","ownerKey"]);
  const shouldAnnounceWrite = (store,key) => store !== "kv" || !localDiagnosticKeys.has(key);
  async function tx(store, mode, fn, alongside, notify = true, retried = false) {
    let d;
    try { d = await open(); }
    catch (e) { if (!retried) return tx(store, mode, fn, alongside, notify, true); throw e; }
    let started = false, ownError = false;
    try {
      return await new Promise((res, rej) => {
        const t = d.transaction(alongside ? [store, alongside] : store, mode); started = true;
        const s = t.objectStore(store); let out;
        const fail = e => { ownError = true; rej(e); };
        try { Promise.resolve(fn(s, alongside ? t.objectStore(alongside) : undefined)).then(v => { out = v; }, fail); } catch (e) { fail(e); }
        t.oncomplete = () => { res(out); if (mode === "readwrite" && notify) announce(store); };
        t.onerror = () => rej(t.error || Object.assign(new Error("The save was interrupted."), {name:"UnknownError"}));
        t.onabort = () => rej(t.error || Object.assign(new Error("The database connection closed before the save finished."), {name:"UnknownError"}));
      });
    } catch (e) {
      // Retry once on a fresh connection when the connection itself failed: either before the transaction began,
      // or the transaction was aborted with a connection error (never committed). Errors from the work itself
      // (bad data, a failed check) are returned as they are.
      if (!retried && !ownError && connectionLost(e) && (!started || e.name !== "ConstraintError")) {
        dropConnection(d);
        return tx(store, mode, fn, alongside, notify, true);
      }
      throw e;
    }
  }
  const allowsRestFeedbackShortcut=state=>{
    const settings=state?.settings;
    return settings?.guideEffort===true&&settings.guideSpoken===true&&settings.guideConfirmationMic===true&&
      settings.deviceRoutineReadback===true&&settings.deviceVoiceFallback!==false&&!settings.coachMicMuted&&!settings.guideQuiet;
  };
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const isArchivedPlan = plan => Number.isFinite(plan?.archivedAt) && plan.archivedAt > 0;
  const planSelectionFields = ["activeProgramId","programDates","programPauses","programSchedules","dayOverrides","missedDismissed","startDate","pause"];

  const savedPlanLocks=program=>Array.isArray(program?.planLocks)?program.planLocks:[];
  const movementKey=item=>String(item?.exId||item?.ex||"").trim().toLowerCase();
  function plannedWorkout(program,week,dow){
    const blocks=(Array.isArray(program?.blocks)?program.blocks:[]).filter(block=>Array.isArray(block?.weeks)&&block.weeks.includes(week));
    return blocks?.length===1&&Array.isArray(blocks[0].days)?blocks[0].days.find(day=>day?.dow===dow):null;
  }
  function workoutLockTarget(day,lock){
    if(!lock.exercise)return day;
    return (Array.isArray(day?.items)?day.items:[]).filter(item=>movementKey(item)===lock.exercise)[lock.occurrence];
  }
  function lockForWorkout(program,week,dow,index=null){
    if(!Number.isInteger(week)||week<1||week>program?.weeksTotal||!Number.isInteger(dow)||dow<0||dow>6)return null;
    const day=plannedWorkout(program,week,dow);
    if(!day)return null;
    if(index===null)return {week,dow};
    const item=Array.isArray(day.items)&&day.items[index];
    const exercise=movementKey(item);
    if(!Number.isInteger(index)||index<0||!exercise||item.kind==="warmup")return null;
    const occurrence=day.items.slice(0,index).filter(other=>movementKey(other)===exercise).length;
    return {week,dow,exercise,occurrence};
  }
  const sameLock=(a,b)=>a?.week===b.week&&a?.dow===b.dow&&a?.exercise===b.exercise&&a?.occurrence===b.occurrence;
  function programLockConflict(current,next){
    if(!current)return "";
    const locks=savedPlanLocks(current);
    if(JSON.stringify(locks)!==JSON.stringify(savedPlanLocks(next)))return "Change plan locks in the Plan screen.";
    for(const lock of locks){
      if(!lock||!Number.isInteger(lock.week)||!Number.isInteger(lock.dow))return "This plan has an unreadable lock.";
      const before=plannedWorkout(current,lock.week,lock.dow);
      const after=plannedWorkout(next,lock.week,lock.dow);
      const target=workoutLockTarget(before,lock);
      if(target&&JSON.stringify(target)===JSON.stringify(workoutLockTarget(after,lock)))continue;
      const label=lock.exercise?target?.ex||lock.exercise:before?.name||"Workout";
      return `${label} is locked in Week ${lock.week}. Unlock it in Plan before changing it.`;
    }
    return "";
  }

  function planSelection(state,id,startDate,defaultStartDate){
    const same = state.activeProgramId === id;
    const programDates = {...state.programDates};
    const programPauses = {...state.programPauses};
    const programSchedules = {...state.programSchedules};
    if (!same && state.activeProgramId) {
      programDates[state.activeProgramId]=state.startDate;
      programPauses[state.activeProgramId]=state.pause||null;
      programSchedules[state.activeProgramId]={dayOverrides:state.dayOverrides||{},missedDismissed:state.missedDismissed||{}};
    }
    return {
      activeProgramId:id,programDates,programPauses,programSchedules,
      dayOverrides:(same?state.dayOverrides:programSchedules[id]?.dayOverrides)||{},
      missedDismissed:(same?state.missedDismissed:programSchedules[id]?.missedDismissed)||{},
      startDate:startDate||(same?state.startDate:programDates[id])||defaultStartDate,
      pause:(same?state.pause:programPauses[id])||null,
    };
  }
  // Private whole-workout reflections are not reviewed or sent to the provider.
  // Ignore just this field when comparing evidence, retaining it in every write.
  const workoutReviewSignature=session=>{
    if(!session||!Object.hasOwn(session,"overallFeedback"))return JSON.stringify(session);
    const {overallFeedback,...reviewed}=session;
    return JSON.stringify(reviewed);
  };
  const manualFoodAmounts={cal:20000,protein:2500,carbs:2500,fat:2500,fiber:500,sugar:500,sodium:20000,potassium:20000,satFat:300,
    cholesterol:10000,calcium:20000,iron:500,magnesium:10000,zinc:500,vitaminC:10000,vitaminD:2500};
  const manualFoodLimit=key=>Object.hasOwn(manualFoodAmounts,key)?manualFoodAmounts[key]:window.RWNutrition?.customNutrientOf?.(key)?.max;
  const canCorrectManualFoodEntry=entry=>!!entry&&typeof entry.id==="string"&&!!entry.id.trim()&&
    entry.src==="manual"&&!["coachIntake","brand","brandName","barcode","estimate","estimated","isEstimate","savedPortion","savedMeal"]
      .some(key=>entry[key]!=null);
  function previewManualFoodCorrection(original,changes){
    if(!canCorrectManualFoodEntry(original)||!changes||typeof changes!=="object"||Array.isArray(changes))return null;
    const delta=Object.entries(changes);
    if(!delta.length||delta.some(([key,value])=>key==="name"?
      typeof value!=="string"||!value.trim()||value!==value.trim()||value.length>120:
      manualFoodLimit(key)==null||
        (value!==null&&(typeof value!=="number"||!Number.isFinite(value)||value<0||value>manualFoodLimit(key)))))
      return null;
    if(original.calFromMacros===true&&Object.hasOwn(changes,"cal"))return null;
    const entry={...original};
    for(const [key,value] of delta){
      if(value===null)delete entry[key];else entry[key]=value;
    }
    if(original.calFromMacros===true&&delta.some(([key])=>["protein","carbs","fat"].includes(key))){
      const grams=["protein","carbs","fat"].map(key=>entry[key]==null||String(entry[key]).trim()===""?null:Number(entry[key]));
      if(grams.some(value=>value!==null&&(!Number.isFinite(value)||value<0||value>2500)))return null;
      if(grams.every(value=>value===null))delete entry.cal;
      else {
        entry.cal=Math.round(4*(grams[0]??0)+4*(grams[1]??0)+9*(grams[2]??0));
        if(entry.cal>manualFoodAmounts.cal)return null;
      }
    }
    return entry;
  }
  function foodCorrectionDay(day){
    if(typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;
    const date=new Date(day+"T12:00:00Z");
    return Number.isFinite(+date)&&date.toISOString().slice(0,10)===day;
  }
  // A training day is a local civil day with a user-selected rollover.
  // Calendar timestamps remain unchanged; Date's local constructors preserve
  // civil dates across DST and use the first occurrence of a repeated hour.
  const workoutDayStart=state=>{
    const value=state?.settings?.workoutDayStart;
    return typeof value==="string"&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)?value:"00:00";
  };
  function workoutBoundary(day,state,offset=0){
    const [hours,minutes]=workoutDayStart(state).split(":").map(Number);
    return new Date(day.getFullYear(),day.getMonth(),day.getDate()+offset,hours,minutes,0,0);
  }
  function workoutDate(now,state){
    const day=new Date(now.getFullYear(),now.getMonth(),now.getDate());
    if(+now<+workoutBoundary(day,state))day.setDate(day.getDate()-1);
    return day;
  }

  const scheduleStamp=state=>JSON.stringify({program:state?.activeProgramId??null,start:state?.startDate??null,
    pause:!!state?.pause,overrides:state?.dayOverrides||{},dismissed:state?.missedDismissed||{},workoutDayStart:workoutDayStart(state)});
  function applyingIntervalClock(current,next,transition,now){
    if(!["pause","resume"].includes(transition)||!current?.interval||!next?.interval||
       current.phaseTimer!=null||current.outdoorRun!=null||current.restPausedMs!=null||
       (current.restEnd!=null&&current.restEnd!==0))return false;
    const {interval:clock,...workout}=current, {interval:draft,...nextWorkout}=next;
    const {end,pausedMs,...schedule}=clock, {end:nextEnd,pausedMs:_unused,...nextSchedule}=draft;
    if(nextEnd!==0||Object.hasOwn(draft,"pausedMs")||(clock.steady!=null&&clock.steady!==false)||
       !["work","recovery"].includes(clock.phase)||![clock.work,clock.recovery].every(sec=>
         Number.isSafeInteger(sec)&&sec>0&&Number.isSafeInteger(sec*1000))||
       typeof clock.exercise!=="string"||!clock.exercise||typeof clock.exId!=="string"||!clock.exId||
       !Array.isArray(clock.sets)||!clock.sets.length||clock.sets.some(id=>typeof id!=="string"||!id)||
       new Set(clock.sets).size!==clock.sets.length||
       !Number.isSafeInteger(clock.index)||clock.index<0||clock.index>=clock.sets.length||
       JSON.stringify(workout)!==JSON.stringify(nextWorkout)||JSON.stringify(schedule)!==JSON.stringify(nextSchedule))return false;
    const exercises=current.exercises?.filter?.(item=>item?.uid===clock.exercise);
    if(exercises?.length!==1||exercises[0].kind!=="cardio"||exercises[0].skipped||exercises[0].exId!==clock.exId)return false;
    const rows=exercises[0].sets?.filter?.(row=>row?.id===clock.sets[clock.index]);
    if(rows?.length!==1||rows[0].done===true)return false;
    const max=clock[clock.phase]*1000;
    const left=transition==="pause"?end-now:pausedMs;
    if(!Number.isSafeInteger(left)||left<1||left>max)return false;
    if(transition==="pause"){
      if(!Number.isSafeInteger(end)||end<=now||Object.hasOwn(clock,"pausedMs"))return false;
      draft.pausedMs=left;
      draft.hrSpanInterrupted=true;
    }else{
      if(end!==0||!Number.isSafeInteger(now+left))return false;
      draft.end=now+left;
    }
    return true;
  }
  // Operations that open their own multi-store transactions don't retry (part of the work may have committed), but a
  // connection failure still drops the dead connection so the very next save opens a fresh one.
  const resetOnConnectionLoss = api => {
    for (const [name, value] of Object.entries(api)) {
      if (typeof value !== "function") continue;
      api[name] = function (...args) {
        let out;
        try { out = value.apply(this, args); } catch (e) { if (connectionLost(e)) dbp = null; throw e; }
        return out && typeof out.then === "function" ? out.catch(e => { if (connectionLost(e)) dbp = null; throw e; }) : out;
      };
    }
    return api;
  };
  return resetOnConnectionLoss({
    // Messages from other windows only: a BroadcastChannel never delivers to the instance that posted.
    onOtherWindowWrite: fn => { if (channel) channel.onmessage = event => fn(event.data); },
    scheduleStamp,workoutDayStart,workoutDate,workoutBoundary,
    compareAndStartScheduledWorkout: async (guard,draft,stillCurrent) => {
      const no=reason=>({saved:false,reason});
      const {programId,programExpected,scheduleExpected,localDay,validUntil,wk,dow,dayStart="00:00",expectedGymProfiles}=guard||{};
      if(typeof programId!=="string"||!programId||typeof programExpected!=="string"||!programExpected||
        typeof scheduleExpected!=="string"||!scheduleExpected||typeof localDay!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(localDay)||
        !Number.isFinite(validUntil)||!Number.isSafeInteger(wk)||wk<1||!Number.isInteger(dow)||dow<0||dow>6||
        !draft||typeof draft.id!=="string"||!draft.id||draft.programId!==programId||draft.wk!==wk||draft.dow!==dow||
        !Array.isArray(draft.exercises)||typeof stillCurrent!=="function"||
        (expectedGymProfiles!==undefined&&typeof expectedGymProfiles!=="string"))return no("invalid");
      let workout;
      try{workout=structuredClone(draft);}catch{return no("invalid");}
      const currentTime=()=>{
        const now=Date.now(), date=workoutDate(new Date(now),{settings:{workoutDayStart:dayStart}});
        const today=[date.getFullYear(),date.getMonth()+1,date.getDate()].map((part,i)=>String(part).padStart(i?2:4,"0")).join("-");
        return now<validUntil&&today===localDay;
      };
      if(!currentTime())return no("expired");
      const db=await open();
      return new Promise((resolve,reject)=>{
        // One read-write transaction serializes against manual starts, schedule edits and saved history.
        const transaction=db.transaction(["kv","programs","sessions"],"readwrite");
        const kv=transaction.objectStore("kv");
        const active=kv.get("active"), settings=kv.get("state"), program=transaction.objectStore("programs").get(programId);
        const gyms=expectedGymProfiles===undefined?null:kv.get("gymProfiles");
        const history=transaction.objectStore("sessions").getAll();
        let result=no("changed");
        transaction.oncomplete=()=>{if(result.saved)announce("kv");resolve(result);};
        transaction.onerror=transaction.onabort=()=>reject(transaction.error||Error("Scheduled workout start was cancelled."));
        history.onsuccess=()=>{
          try{
            if(active.result!=null){result=no("active");return;}
            if(gyms&&JSON.stringify(gyms.result??null)!==expectedGymProfiles){result=no("equipment");return;}
            const state=settings.result, plan=program.result;
            if(!state||state.activeProgramId!==programId||state.pause||scheduleStamp(state)!==scheduleExpected||workoutDayStart(state)!==dayStart||
               plan?.id!==programId||JSON.stringify(plan)!==programExpected)return;
            // nextPlanned treats any saved row for this occurrence as resolved, including skipped workouts.
            if(history.result.some(session=>session?.programId===programId&&session.wk===wk&&session.dow===dow)){
              result=no("completed");return;
            }
            if(!currentTime()){result=no("expired");return;}
            let held=false;
            try{held=stillCurrent()===true;}catch{}
            if(!held)return;
            if(!currentTime()){result=no("expired");return;}
            kv.put(workout,"active").onsuccess=()=>{result={saved:true};};
          }catch(error){reject(error);transaction.abort();}
        };
      });
    },
    compareAndPutSchedule: async (expected,next,programGuard=null,moveOccurrence=null) => {
      const undo=moveOccurrence?.undo===true, dismiss=moveOccurrence?.dismiss===true;
      if(moveOccurrence&&(!programGuard?.id||!Number.isInteger(moveOccurrence.wk)||moveOccurrence.wk<1||
        !Number.isInteger(moveOccurrence.dow)||moveOccurrence.dow<0||moveOccurrence.dow>6||
        !undo&&(typeof moveOccurrence.source!=="string"||(!dismiss&&typeof moveOccurrence.target!=="string"))))return false;
      const db=await open();
      return new Promise((resolve,reject)=>{
        const tx=db.transaction(moveOccurrence?["kv","programs","sessions"]:programGuard?["kv","programs"]:["kv"],"readwrite"),store=tx.objectStore("kv");
        let saved=false;
        tx.oncomplete=()=>{resolve(saved);if(saved)announce("kv");};
        tx.onerror=tx.onabort=()=>reject(tx.error);
        const checkState=()=>{
          const read=store.get("state");
          read.onerror=()=>reject(read.error);
          read.onsuccess=()=>{
            if(!read.result||scheduleStamp(read.result)!==expected)return;
            const write=()=>{
              store.put({...read.result,dayOverrides:next.dayOverrides,missedDismissed:next.missedDismissed},"state");
              saved=true;
            };
            if(!moveOccurrence){write();return;}
            // A review sheet defers cross-window refresh. Check durable
            // workout ownership in the same transaction as the override.
            const active=store.get("active"), history=tx.objectStore("sessions").getAll();
            history.onsuccess=()=>{
              const exact=entry=>entry?.programId===programGuard.id&&entry.wk===moveOccurrence.wk&&entry.dow===moveOccurrence.dow;
              if(history.result.some(exact))return;
              if(undo){
                // Undo reverses only this link; another workout's active
                // row or the elapsed workout-day boundary is not a conflict.
                if(!exact(active.result))write();
                return;
              }
              const dayKey=instant=>{
                const day=workoutDate(new Date(instant),read.result);
                return [day.getFullYear(),day.getMonth()+1,day.getDate()].map((part,i)=>String(part).padStart(i?2:4,"0")).join("-");
              };
              if (dismiss) {
                if (!read.result.pause && read.result.activeProgramId===programGuard.id &&
                    dayKey(Date.now())===moveOccurrence.source && active.result==null) write();
                return;
              }
              if(dayKey(Date.now())!==moveOccurrence.source||active.result!=null||
                history.result.some(session=>session&&!session.completionOnly&&dayKey(session.start)===moveOccurrence.target))return;
              write();
            };
          };
        };
        if(!programGuard){checkState();return;}
        const read=tx.objectStore("programs").get(programGuard.id);
        read.onerror=()=>reject(read.error);
        read.onsuccess=()=>{if(JSON.stringify(read.result)===programGuard.value)checkState();};
      });
    },
    // Deliberately excluded from backup, sync, incidents and peer workout events. Full
    // transcript rows are encrypted locally before they enter IndexedDB. The key is
    // device-local and never leaves the app; if WebCrypto is unavailable, the trace
    // refuses to enable rather than silently downgrading its privacy promise.
    coachTroubleshooting: async (action,entry,scope=globalThis.RWMemoryClient?.chatKey?.()||"chat") => {
      const keyName="repwright-coach-trace-key";
      const b64=bytes=>{let s="";for(const b of bytes)s+=String.fromCharCode(b);return globalThis.btoa(s);};
      const fromB64=s=>Uint8Array.from(globalThis.atob(s),c=>c.charCodeAt(0));
      const vaultKey=async()=>{
        if(!globalThis.crypto?.subtle||!globalThis.crypto?.getRandomValues||!globalThis.localStorage)throw Error("Encrypted trace storage unavailable.");
        let raw=localStorage.getItem(keyName);
        if(!raw){const bytes=new Uint8Array(32);globalThis.crypto.getRandomValues(bytes);raw=b64(bytes);localStorage.setItem(keyName,raw);}
        return globalThis.crypto.subtle.importKey("raw",fromB64(raw),{name:"AES-GCM"},false,["encrypt","decrypt"]);
      };
      const seal=async value=>{const iv=new Uint8Array(12);globalThis.crypto.getRandomValues(iv);const key=await vaultKey();const data=await globalThis.crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(JSON.stringify(value)));return {v:1,iv:Array.from(iv),data:Array.from(new Uint8Array(data))};};
      const open=async row=>{
        if(row?.plain)return row.plain;
        if(row?.path)return {path:row.path,status:row.status,heard:row.heard,reply:row.reply};
        if(!row?.sealed)return null;
        try{const key=await vaultKey();const data=await globalThis.crypto.subtle.decrypt({name:"AES-GCM",iv:Uint8Array.from(row.sealed.iv)},key,Uint8Array.from(row.sealed.data));return JSON.parse(new TextDecoder().decode(data));}catch{return null;}
      };
      let sealed=null;
      if(action==="append")sealed=await seal({path:entry?.path,status:entry?.status,heard:entry?.heard,reply:entry?.reply});
      const result=await tx("kv","readwrite",async store=>{
      const current=()=>scope!=="chat:locked"&&scope===(globalThis.RWMemoryClient?.chatKey?.()||"chat")&&
        (scope==="chat"||/^chat:acct:[A-Za-z0-9_-]{1,100}$/.test(scope));
      if(!current())return null;
      const key=scope==="chat"?"coachTroubleshooting":"coachTroubleshooting:"+scope;
      const raw=await req(store.get(key)),epoch=raw?.epoch??0,enabled=raw?.enabled===true,full=enabled&&raw?.full===true;
      if(!current())return null;
      const rows=(Array.isArray(raw?.rows)?raw.rows:[]).filter(row=>row?.at>=Date.now()-7*86400000).slice(-40);
      if(action==="read"){
        if(raw&&rows.length!==raw.rows?.length)await req(store.put({enabled,full,epoch,rows},key));
        return {enabled,full,epoch,rows,scope};
      }
      if(["enable","enableFull"].includes(action))await vaultKey();
      if(["enable","enableFull","disable","clear"].includes(action)){
        const next={enabled:action==="enable"||action==="enableFull"||action==="clear"&&enabled,
          full:action==="enableFull"||action==="clear"&&full,epoch:epoch+1,rows:[]};
        await req(store.put(next,key));return {...next,scope};
      }
      const legacy=["local voice edit","Coach review"].includes(entry?.path);
      const transcript=["Recognized speech","Coach spoken transcript","Typed Coach request","Coach displayed reply","Coach tool"].includes(entry?.path);
      if(action!=="append"||!enabled||entry?.epoch!==epoch||(!legacy&&(!full||!transcript))||
         !["heard","reply","review offered","saved and verified","not saved","result unverified"].includes(entry.status))return false;
      const safe=text=>typeof text==="string"&&text.length<=(legacy?640:1200)&&!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)&&
        globalThis.RWReport?.hasCredentialLikeText?.(text)===false&&!/https?:\/\//i.test(text);
      if(!safe(entry.heard)||!safe(entry.reply)||!entry.heard&&!entry.reply)return false;
      if(!current())return null;
       await req(store.put({enabled,full,epoch,rows:[...rows,{at:Date.now(),sealed}].slice(-40)},key));
      return true;
      },undefined,false);
      if(action==="read"&&result)result.rows=(await Promise.all((result.rows||[]).map(async row=>{const value=await open(row);return value?{at:row.at,...value}:null;}))).filter(Boolean);
      return result;
    },
    get: (store, key) => tx(store, "readonly", s => req(s.get(key))),
    put: (store,key,value,{reviewProgram}={}) => tx(store,"readwrite",async(records,kv)=>{
      if(store==="programs"){
        const [current,saved]=await Promise.all([req(records.get(key)),reviewProgram?req(kv.get("state")):null]);
        const conflict=programLockConflict(current,value);
        if(conflict)throw Error(conflict);
        if(reviewProgram)reviewProgram(saved);
      }
      await req(records.put(value,key));
    },store==="programs"&&reviewProgram?"kv":undefined,shouldAnnounceWrite(store,key)),
    isArchivedPlan,
    createSavedPlan: plan => tx("programs","readwrite",store=>req(store.add(plan,plan.id))),
    programLockConflict,
    isProgramOccurrenceLocked: (program,week,dow,index=null) => {
      const target=lockForWorkout(program,week,dow,index);
      return !!target&&savedPlanLocks(program).some(lock=>sameLock(lock,target));
    },
    setProgramOccurrenceLock: (id,expected,week,dow,index,locked) => tx("programs","readwrite",async programs=>{
      const program=await req(programs.get(id));
      if(!program||JSON.stringify(program)!==expected||isArchivedPlan(program))return null;
      const target=lockForWorkout(program,week,dow,index);
      if(!target)return null;
      const locks=savedPlanLocks(program).filter(lock=>!sameLock(lock,target));
      if(locked)locks.push(target);
      if(locks.length)program.planLocks=locks;
      else delete program.planLocks;
      await req(programs.put(program,id));
      return program;
    }),
    activateSavedPlan: (id,startDate,defaultStartDate,fallback) => tx("kv","readwrite",async(store,programs)=>{
      const [program,stored]=await Promise.all([req(programs.get(id)),req(store.get("state"))]);
      if(!program)return {status:"missing"};
      if(isArchivedPlan(program))return {status:"archived"};
      const latest={...fallback,...stored};
      const changes=planSelection(latest,id,startDate,defaultStartDate);
      await req(store.put({...latest,...changes},"state"));
      return {status:"activated",program,changes};
    },"programs"),
    setSavedPlanArchived: (id,archive,{clearActive=false}={}) => tx("programs","readwrite",async(programs,kv)=>{
      const [program,state,active]=await Promise.all([req(programs.get(id)),req(kv.get("state")),req(kv.get("active"))]);
      if(!program)return {status:"missing"};
      const isSelected=archive&&state?.activeProgramId===id;
      if(archive&&active?.programId===id)return {status:"running"};
      if(isSelected&&!clearActive)return {status:"active"};
      const changed=archive!==isArchivedPlan(program);
      if(changed){
        if(archive)program.archivedAt=Date.now();
        else delete program.archivedAt;
      }
      const changes=isSelected?planSelection(state,null,null,state.startDate):null;
      // Queue both writes before yielding. They commit or abort together.
      const saves=[];
      if(changed)saves.push(req(programs.put(program,id)));
      if(changes)saves.push(req(kv.put({...state,...changes},"state")));
      await Promise.all(saves);
      return {status:archive?"archived":"restored",program,changes};
    },"kv"),
    duplicateSavedPlan: (id,newId) => tx("programs","readwrite",async programs=>{
      const program=await req(programs.get(id));
      if(!program)return null;
      const {archivedAt,planLocks,...next}=program;
      next.id=newId;
      next.name=program.name+" (copy)";
      next.revisions=[];
      next.original=structuredClone(program.blocks);
      await req(programs.add(next,newId));
      return next;
    }),
    putStatePreservingBody: (next, {profileWeightEdited=false}={}) => tx("kv","readwrite",store=>new Promise((resolve,reject)=>{
      const read=store.get("state");
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        try {
          const latest=read.result, updated={...next};
          // A settings save from a stale window must not undo a newer plan selection.
          if(Object.hasOwn(latest||{},"activeProgramId")&&latest.activeProgramId!==next.activeProgramId){
            for(const key of planSelectionFields){
              if(Object.hasOwn(latest,key))updated[key]=latest[key];
              else delete updated[key];
            }
          }
          if (latest && Array.isArray(latest.body)) {
            const stale=JSON.stringify(next.body||[])!==JSON.stringify(latest.body);
            updated.body=latest.body;
            updated.settings={...next.settings};
            for(const key of ["bodyWeightUnit","bodyLengthUnit"]) if(Object.hasOwn(latest.settings||{},key)) updated.settings[key]=latest.settings[key];
            if(stale&&!profileWeightEdited&&Object.hasOwn(latest.profile||{},"weightLb")) updated.profile={...next.profile,weightLb:latest.profile.weightLb};
          }
          // Ordinary saves cannot undo a newer explicit workout-day or wake setting.
          // Backup restore and the narrow settings methods have their own write paths.
          if(latest) updated.settings={...updated.settings,workoutDayStart:workoutDayStart(latest),
            coachWakeEnabled:latest.settings?.coachWakeEnabled===true};
          const write=store.put(updated,"state");
          write.onerror=()=>reject(write.error);write.onsuccess=()=>resolve(updated);
        } catch(error){reject(error);store.transaction.abort();}
      };
    })),
    compareAndPutBody: (expected, next, options, fallback) => tx("kv", "readwrite", store => new Promise((resolve, reject) => {
      const read = store.get("state");
      read.onerror = () => reject(read.error);
      read.onsuccess = () => {
        try {
          const latest = read.result || fallback;
          if (JSON.stringify(latest.body || []) !== expected) return resolve({saved:false});
          const updated = {...latest,body:next};
          if (options.settings) updated.settings = {...latest.settings,...options.settings};
          const weightChanged = Object.hasOwn(options,"weight") && (!Object.hasOwn(options,"expectedWeight") || latest.profile?.weightLb === options.expectedWeight);
          if (weightChanged) updated.profile = {...latest.profile,weightLb:options.weight};
          const write = store.put(updated,"state");
          write.onerror = () => reject(write.error);
          write.onsuccess = () => resolve({saved:true,weightChanged,weight:updated.profile?.weightLb});
        } catch (error) { reject(error); store.transaction.abort(); }
      };
    })),
    // Explicit wake toggles only. No whole-state snapshot may overwrite this intent.
    putCoachWakeIntent: (value,fallback,stillCurrent,expected) => tx("kv","readwrite",store=>new Promise((resolve,reject)=>{
      const read=store.get("state");
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        try{
          const latest=read.result||fallback, current=latest?.settings?.coachWakeEnabled===true;
          if(!stillCurrent()||(typeof expected==="boolean"&&expected!==current))
            return resolve({saved:false,current});
          const write=store.put({...latest,settings:{...latest?.settings,coachWakeEnabled:value}},"state");
          write.onerror=()=>reject(write.error);
          write.onsuccess=()=>resolve({saved:true,current:value});
        }catch(error){reject(error);store.transaction.abort();}
      };
    })),
    // Update only the reviewed setting, never a stale copy of the entire state.
    grantLiveVoiceConsent: () => tx("kv","readwrite",store=>new Promise((resolve,reject)=>{
      const read=store.get("state");
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        const current=read.result, settings=current?.settings;
        if(!settings||settings.coachMicMuted||settings.aiConsent!==true||settings.aiConsentProvider!=="openai")
          return resolve(false);
        if(settings.liveVoiceConsent===true)return resolve(true);
        const write=store.put({...current,settings:{...settings,liveVoiceConsent:true}},"state");
        write.onerror=()=>reject(write.error);
        write.onsuccess=()=>resolve(true);
      };
    })),
    readPhaseGuideOwner: async programId => {
      const db=await open();
      return new Promise((resolve,reject)=>{
        const operation=db.transaction(["kv","programs"],"readonly"), store=operation.objectStore("kv");
        const active=store.get("active"), state=store.get("state");
        const program=programId?operation.objectStore("programs").get(programId):null;
        operation.oncomplete=()=>resolve({active:active.result,state:state.result,program:program?.result??null});
        operation.onerror=()=>reject(operation.error);
        operation.onabort=()=>reject(operation.error);
      });
    },
    // Keep missing separate from either preference, especially for
    // verifying that a completed write actually committed explicit On.
    readTimerChimeSetting: async () => {
      const db=await open();
      return new Promise((resolve,reject)=>{
        const tx=db.transaction("kv","readonly"), request=tx.objectStore("kv").get("state");
        let finished=false,value;
        request.onsuccess=()=>{
          finished=true;
          const stored=request.result?.settings?.sound;
          value=typeof stored==="boolean"?stored:undefined;
        };
        tx.oncomplete=()=>finished?resolve(value):reject(new Error("Timer chime preference was not read"));
        tx.onerror=()=>reject(tx.error);
        tx.onabort=()=>reject(tx.error);
      });
    },
    compareAndPutCoachSetting: (key,expected,value,fallback) => tx("kv","readwrite",store=>new Promise((resolve,reject)=>{
      const valid=key==="workoutDayStart"?v=>typeof v==="string"&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v):
        ["sound","intervalCountdown","announceRecords","showRpe","vibrate","voiceCues","coachAutoApply","nutritionOn","bodyOn"].includes(key)?v=>typeof v==="boolean":
        key==="units"?v=>v==="lb"||v==="kg":key==="restDefault"?v=>Number.isInteger(v)&&v>=15&&v<=600:null;
      if(!valid||!valid(expected)||!valid(value))return resolve({saved:false,reason:"invalid"});
      const read=store.get("state");
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        try{
          const latest=read.result||fallback;
          if(!latest||typeof latest!=="object")return resolve({saved:false,reason:"missing"});
          const current=key==="workoutDayStart"?workoutDayStart(latest):
            latest.settings?.[key]!==undefined&&latest.settings?.[key]!==null?latest.settings[key]:
            ({announceRecords:false,showRpe:false,units:"lb",restDefault:90})[key]??true;
          if(current!==expected)return resolve({saved:false,reason:"stale",current});
          const updated={...latest,settings:{...latest.settings,[key]:value}};
          const write=store.put(updated,"state");
          write.onerror=()=>reject(write.error);write.onsuccess=()=>resolve({saved:true,value});
        }catch(error){reject(error);store.transaction.abort();}
      };
    })),
    // Several preferences in one guarded write: each key must still hold the value the review showed (compared as
    // JSON), or nothing is written. Keys are validated by the caller's schema; this only refuses unexpected shapes.
    compareAndPutSettings: (changes,fallback) => tx("kv","readwrite",store=>new Promise((resolve,reject)=>{
      if(!Array.isArray(changes)||!changes.length||changes.some(c=>!c||typeof c.key!=="string"||!/^[a-zA-Z]{2,40}$/.test(c.key)||typeof c.expected!=="string"||c.value===undefined))
        return resolve({saved:false,reason:"invalid"});
      const read=store.get("state");
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        try{
          const latest=read.result||fallback;
          if(!latest||typeof latest!=="object")return resolve({saved:false,reason:"missing"});
          const at=c=>c.top?latest[c.key]:latest.settings?.[c.key];
          const stale=changes.find(c=>JSON.stringify(at(c)??null)!==c.expected);
          if(stale)return resolve({saved:false,reason:"stale",key:stale.key});
          const updated={...latest,settings:{...latest.settings}};
          for(const c of changes){if(c.top)updated[c.key]=c.value;else updated.settings[c.key]=c.value;}
          const write=store.put(updated,"state");
          write.onerror=()=>reject(write.error);write.onsuccess=()=>resolve({saved:true});
        }catch(error){reject(error);store.transaction.abort();}
      };
    })),
    // Per-exercise machine setup: compare against persisted state atomically and preserve unrelated exercise setups.
    compareAndPutExerciseSetup: (exId, expectedJson, nextSetup, fallback) => tx("kv", "readwrite", store => new Promise((resolve, reject) => {
      if (typeof exId !== "string" || !exId || typeof expectedJson !== "string") return resolve({ saved: false, reason: "invalid" });
      const norm = x => {
        if (!x || typeof x !== "object") return null;
        const o = { seat: x.seat || "", grip: x.grip || "", attachment: x.attachment || "", note: x.note || "" };
        if (x.step > 0) { o.step = x.step; o.stepUnit = x.stepUnit || "lb"; }
        return Object.values(o).some(Boolean) ? o : null;
      };
      const read = store.get("state");
      read.onerror = () => reject(read.error);
      read.onsuccess = () => {
        try {
          const latest = read.result || fallback;
          if (!latest || typeof latest !== "object") return resolve({ saved: false, reason: "missing" });
          const current = norm((latest.exSetup || {})[exId]);
          if (JSON.stringify(current) !== expectedJson) return resolve({ saved: false, reason: "stale", current });
          const nextAll = { ...(latest.exSetup || {}) };
          const cleanNext = norm(nextSetup);
          if (cleanNext) nextAll[exId] = cleanNext; else delete nextAll[exId];
          const updated = { ...latest, exSetup: nextAll };
          const write = store.put(updated, "state");
          write.onerror = () => reject(write.error);
          write.onsuccess = () => resolve({ saved: true, exSetup: nextAll, item: cleanNext });
        } catch (error) { reject(error); store.transaction.abort(); }
      };
    })),
    compareAndPutGymProfiles: (expected,next,selection=null) => tx("kv","readwrite",store=>new Promise((resolve,reject)=>{
      const read=store.get("gymProfiles");
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        if(JSON.stringify(read.result??null)!==expected)return resolve(false);
        const write=()=>{
          const put=store.put(next,"gymProfiles");
          put.onerror=()=>reject(put.error);put.onsuccess=()=>resolve(true);
        };
        if(!selection)return write();
        // Change the gym and the matching profile in one transaction. Preserve
        // unrelated edits, including a newer weight or active program.
        const state=store.get("state");
        state.onerror=()=>reject(state.error);
        state.onsuccess=()=>{
          try {
            const row=state.result, settings=row?.settings||{};
            if(!row || (settings.activeGymId||"default")!==selection.previousId ||
                JSON.stringify(row.profile?.equipment)!==selection.previousEquipment)return resolve(false);
            row.settings={...settings,activeGymId:selection.id};
            for(const key of ["activeGymLabel","defaultGymEquipment"]){
              if(selection[key]===undefined)delete row.settings[key];
              else row.settings[key]=selection[key];
            }
            row.profile={...row.profile,equipment:selection.equipment,profileUpdatedAt:selection.time};
            store.put(row,"state");
            write();
          } catch(error){reject(error);store.transaction.abort();}
        };
      };
    })),
    compareAndPutWorkoutTargets: (expected,next) => tx("kv","readwrite",store=>new Promise((resolve,reject)=>{
      const read=store.get("workoutTargets");
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        if(JSON.stringify(read.result??null)!==expected)return resolve(false);
        const write=store.put(next,"workoutTargets");
        write.onerror=()=>reject(write.error);write.onsuccess=()=>resolve(true);
      };
    })),
    compareAndPutWorkoutReminderPresets: (expected,next) => tx("kv","readwrite",store=>new Promise((resolve,reject)=>{
      const read=store.get("workoutReminderPresets");
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        if(JSON.stringify(read.result??null)!==expected)return resolve(false);
        const write=store.put(next,"workoutReminderPresets");
        write.onerror=()=>reject(write.error);write.onsuccess=()=>resolve(true);
      };
    })),
    compareAndPutWorkoutReminders: (expected,next) => tx("kv","readwrite",store=>new Promise((resolve,reject)=>{
      const read=store.get("workoutReminders");
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        if(JSON.stringify(read.result??null)!==expected)return resolve(false);
        const write=store.put(next,"workoutReminders");
        write.onerror=()=>reject(write.error);write.onsuccess=()=>resolve(true);
      };
    })),
    compareAndPutBodyReminder: (expected,next) => tx("kv","readwrite",store=>new Promise((resolve,reject)=>{
      const read=store.get("bodyReminder");
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        if(JSON.stringify(read.result??null)!==expected)return resolve(false);
        const write=store.put(next,"bodyReminder");
        write.onerror=()=>reject(write.error);write.onsuccess=()=>resolve(true);
      };
    })),
    compareAndPutFitnessTests: (expected,next) => tx("kv","readwrite",store=>new Promise((resolve,reject)=>{
      const read=store.get("fitnessTests");
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        if(JSON.stringify(read.result)!==expected)return resolve(false);
        const write=store.put(next,"fitnessTests");
        write.onerror=()=>reject(write.error);write.onsuccess=()=>resolve(true);
      };
    })),
    // Water log: read, change and write in one transaction so two windows can't lose each other's entries.
    updateHydration: change => tx("kv","readwrite",async store=>{
      const current=await req(store.get("hydration"));
      const next=change(current??null);
      await req(store.put(next,"hydration"));
      return next;
    }),
    updateFoodFavorites: change => tx("kv","readwrite",async store=>{
      const next=change((await req(store.get("foodFavorites")))??null);
      await req(store.put(next,"foodFavorites"));
      return next;
    }),
    // Workouts the person built themselves (My workouts); one transaction per change.
    updateMyWorkouts: change => tx("kv","readwrite",async store=>{
      const next=change((await req(store.get("myWorkouts")))??null);
      await req(store.put(next,"myWorkouts"));
      return next;
    }),
    // Breakfast/lunch/dinner/snack slots for food entries, kept apart from the entries; one transaction per change.
    updateFoodMeals: change => tx("kv","readwrite",async store=>{
      const next=change((await req(store.get("foodMeals")))??null);
      await req(store.put(next,"foodMeals"));
      return next;
    }),
    updateFasting: change => tx("kv","readwrite",async store=>{
      const next=change((await req(store.get("fasting")))??null);
      await req(store.put(next,"fasting"));
      return next;
    }),
    addImportedPlan: (next) => tx("programs","readwrite",store=>new Promise((resolve,reject)=>{
      const id=next?.id;
      if(typeof id!=="string"||!/^pasted-plan-[0-9a-f]{64}$/.test(id))return reject(new Error("Invalid imported plan"));
      const read=store.getKey(id);
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        if(read.result!==undefined)return resolve(false);
        const write=store.add(next,id);
        write.onerror=()=>reject(write.error);write.onsuccess=()=>resolve(true);
      };
    })),
    compareAndPutProgram: (id, expected, next) => tx("programs","readwrite",store=>new Promise((resolve,reject)=>{
      const read=store.get(id);
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        if(!read.result||JSON.stringify(read.result)!==expected||next?.id!==id||
           programLockConflict(read.result,next))return resolve(false);
        const write=store.put(next,id);
        write.onerror=()=>reject(write.error);write.onsuccess=()=>resolve(true);
      };
    })),
    readActiveProgramReview: async ()=>{
      const db=await open();
      return new Promise((resolve,reject)=>{
        const transaction=db.transaction(["kv","programs"],"readonly");
        const state=transaction.objectStore("kv").get("state");
        let program=null;
        state.onsuccess=()=>{
          if(typeof state.result?.activeProgramId!=="string")return;
          const saved=transaction.objectStore("programs").get(state.result.activeProgramId);
          saved.onsuccess=()=>{program=saved.result||null;};
        };
        transaction.oncomplete=()=>resolve({state:state.result,program});
        transaction.onerror=transaction.onabort=()=>reject(transaction.error||Error("The active program could not be read."));
      });
    },
    readCoachProgressionEvidence: async ()=>{
      const db=await open();
      const transaction=db.transaction(["kv","sessions"],"readonly"), kv=transaction.objectStore("kv");
      const [state,active,gyms,sessions]=await Promise.all([
        req(kv.get("state")),req(kv.get("active")),req(kv.get("gymProfiles")),req(transaction.objectStore("sessions").getAll())
      ]);
      return {state,active,gyms,sessions,key:JSON.stringify([state,active,gyms,sessions])};
    },
    compareAndPutFeedbackProgram: async (id,expected,next,{key,validUntil})=>{
      const db=await open();
      return new Promise((resolve,reject)=>{
        const transaction=db.transaction(["kv","programs","sessions"],"readwrite"), kv=transaction.objectStore("kv");
        const programs=transaction.objectStore("programs"), state=kv.get("state"), active=kv.get("active"), gyms=kv.get("gymProfiles");
        const plan=programs.get(id), history=transaction.objectStore("sessions").getAll();
        let saved=false;
        transaction.oncomplete=()=>{if(saved)announce("programs");resolve(saved);};
        transaction.onerror=transaction.onabort=()=>reject(transaction.error||Error("Coach progression update cancelled."));
        history.onsuccess=()=>{
          try{
            if(typeof key!=="string"||!Number.isFinite(validUntil)||Date.now()>=validUntil||!state.result||
               state.result.activeProgramId!==id||state.result.pause||next?.id!==id||
               JSON.stringify(plan.result)!==expected||programLockConflict(plan.result,next)||
               JSON.stringify([state.result,active.result,gyms.result,history.result])!==key)return;
            programs.put(next,id).onsuccess=()=>{saved=true;};
          }catch(error){reject(error);transaction.abort();}
        };
      });
    },
    compareAndPutScheduledProgram: async (id,expected,next,{startDate,validFrom=0,validUntil,dayOverridesKey,matchesOccurrence,dayStart,lease})=>{
      const db=await open();
      return new Promise((resolve,reject)=>{
        const exact=typeof matchesOccurrence==="function";
        const transaction=db.transaction(exact?["kv","programs","sessions"]:["kv","programs"],"readwrite");
        const state=transaction.objectStore("kv"),programs=transaction.objectStore("programs");
        let saved=false;
        transaction.oncomplete=()=>{if(saved)announce("programs");resolve(saved);};
        transaction.onerror=()=>reject(transaction.error);
        transaction.onabort=()=>reject(transaction.error||Error("Scheduled plan update cancelled."));
        const settings=state.get("state");
        settings.onsuccess=()=>{
          const s=settings.result;
          const inWindow=()=>{const now=Date.now();return now>=validFrom&&now<validUntil;};
          if(!s||s.activeProgramId!==id||s.startDate!==startDate||s.pause||!inWindow()||(dayStart!==undefined&&workoutDayStart(s)!==dayStart)||
             (dayOverridesKey!==undefined&&JSON.stringify(s.dayOverrides??null)!==dayOverridesKey))return;
          const program=programs.get(id);
          program.onsuccess=()=>{
            if(JSON.stringify(program.result)!==expected||next?.id!==id||!inWindow()||programLockConflict(program.result,next))return;
            const write=()=>{if(inWindow()&&(lease===undefined||typeof lease==="function"&&lease()===true))programs.put(next,id).onsuccess=()=>{saved=true;};};
            if(!exact){write();return;}
            const active=state.get("active"),history=transaction.objectStore("sessions").getAll();
            history.onsuccess=()=>{
              try{if(matchesOccurrence(program.result,s,history.result,active.result))write();}
              catch(error){reject(error);transaction.abort();}
            };
          };
        };
      });
    },
    compareAndPutCoachChat: (expected, next, key="chat") => tx("kv","readwrite",store=>new Promise((resolve,reject)=>{
      const read=store.get(key);
      read.onerror=()=>reject(read.error);
      read.onsuccess=()=>{
        const current=Array.isArray(read.result)?read.result:[];
        if(JSON.stringify(current)!==expected)return resolve({saved:false,current});
        const write=store.put(next,key);
        write.onerror=()=>reject(write.error);write.onsuccess=()=>resolve({saved:true});
      };
    })),
    importFoodDays: (byDay,{exactExport=false}={}) => tx("meals","readwrite",async store=>{
      const days=[];
      let added=0;
      // Identity includes the source, so re-importing the app’s own export is a
      // no-op instead of a second copy of every row. Any row already on that day
      // with the same name, calories and source is the same entry.
      const amount=value=>{const n=Number(value);return Number.isFinite(n)?Math.round(n*10)/10:0;};
      const key=entry=>exactExport?
        JSON.stringify([entry.name,...["cal","protein","carbs","fat"].map(n=>foodExportAmount(entry[n])),typeof entry.src==="string"?entry.src.trim():""]):
        JSON.stringify([entry.name,amount(entry.cal),typeof entry.src==="string"?entry.src.trim().toLowerCase():"import"]);
      try {
        for(const [day,entries] of byDay) {
          const current=await req(store.get(day));
          const list=Array.isArray(current)?current:[];
          let additions;
          if(exactExport){
            const available=new Map();
            for(const entry of list){
              if(!entry||typeof entry!=="object"||Array.isArray(entry))continue;
              const signature=key(entry);
              available.set(signature,(available.get(signature)||0)+1);
            }
            additions=entries.filter(entry=>{
              const signature=key(entry),matches=available.get(signature)||0;
              if(!matches)return true;
              available.set(signature,matches-1);
              return false;
            });
          }else{
            const seen=new Set(list.filter(entry=>entry&&typeof entry==="object").map(key));
            additions=entries.filter(entry=>{
              const signature=key(entry);
              if(seen.has(signature))return false;
              seen.add(signature);return true;
            });
          }
          if(!additions.length){days.push([day,list]);continue;}
          const next=[...list,...additions];
          await req(store.put(next,day));
          added+=additions.length;
          days.push([day,next]);
        }
        return {days,added};
      }catch(error){
        try{store.transaction.abort();}catch{}
        throw error;
      }
    }),
    foodExportAmount,
    importExactFoodExport: byDay => window.RWDB.importFoodDays(byDay,{exactExport:true}),
    appendFoodEntries: (day, entries) => tx("meals","readwrite",async store=>{
      const current=await req(store.get(day));
      const list=Array.isArray(current)?current:[];
      const ids=new Set(list.map(entry=>entry.id));
      const adding=entries.filter(entry=>{if(ids.has(entry.id))return false;ids.add(entry.id);return true;});
      if(!adding.length)return list;
      const next=[...list,...adding];
      await req(store.put(next,day));return next;
    }),
    appendFoodEntry: (day, item) => tx("meals","readwrite",async store=>{
      const current=await req(store.get(day));
      const list=Array.isArray(current)?current:[];
      if(list.some(entry=>entry.id===item.id))return list;
      const next=[...list,item];
      await req(store.put(next,day));return next;
    }),
    // A reviewed local diary append must not depend on the entire day staying
    // unchanged. Compare the exact source and append to the live target list
    // together in one transaction, keeping all neighboring entries.
    async appendReviewedFoodEntry({sourceDay,sourceId,sourceExpected,day,item,itemExpected,localDay,validUntil,workoutOwner}={}){
      const fail=reason=>({saved:false,reason});
      const owned=workoutOwner!==undefined, {id,start,stillCurrent,expected,deadline}=workoutOwner||{};
      const exactRest=expected!==undefined||deadline!==undefined;
      if(exactRest&&(typeof expected!=="string"||!Number.isFinite(deadline)||deadline<=Date.now()))return fail("workout-changed");
      if(owned&&(typeof id!=="string"||!id||!Number.isFinite(start)||start<=0||typeof stillCurrent!=="function"))return fail("workout-changed");
      const leaseCurrent=()=>{
        if(!owned)return true;
        try{return (!exactRest||Date.now()<deadline)&&stillCurrent()===true;}catch{return false;}
      };
      const stamp=date=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
      const validDay=value=>{
        if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
        const [y,m,d]=value.split("-").map(Number);
        return stamp(new Date(y,m-1,d))===value;
      };
      if(![sourceDay,day,localDay].every(validDay)||sourceDay>localDay)return fail("invalid-day");
      let reviewed;
      try{
        if(typeof sourceId!=="string"||!sourceId||typeof sourceExpected!=="string"||
           JSON.parse(sourceExpected)?.id!==sourceId||typeof itemExpected!=="string"||JSON.stringify(item)!==itemExpected)
          return fail("invalid");
        reviewed=JSON.parse(itemExpected);
        if(!reviewed||Array.isArray(reviewed)||typeof reviewed.id!=="string"||!reviewed.id||
           reviewed.id===sourceId||!Number.isFinite(validUntil))return fail("invalid");
      }catch{return fail("invalid");}
      const openedAt=Date.now(), midnight=new Date(openedAt);
      midnight.setHours(0,0,0,0);
      const tomorrow=new Date(midnight);
      tomorrow.setDate(tomorrow.getDate()+1);
      const validFrom=+midnight, cutoff=Math.min(+tomorrow,validUntil);
      const inWindow=()=>{
        const now=Date.now();
        return now>=validFrom&&now<cutoff&&stamp(new Date(now))===localDay;
      };
      if(!inWindow())return fail("expired");
      const yesterday=new Date(midnight);
      yesterday.setDate(yesterday.getDate()-1);
      if(day!==localDay&&day!==stamp(yesterday))return fail("invalid-day");
      return tx("meals","readwrite",async (store,kv)=>{
        // Train and Guided reviews share the active-workout lock with the
        // diary append. The id/start pair survives ordinary rest/set edits.
        if(owned){
          const active=await req(kv.get("active"));
          if(active?.id!==id||active?.start!==start||!leaseCurrent()||
             exactRest&&(active.restEnd!==deadline||JSON.stringify(active)!==expected))return fail("workout-changed");
        }
        const target=await req(store.get(day));
        if(target!==undefined&&!Array.isArray(target))return fail("invalid-day");
        const meals=target||[], duplicates=meals.filter(entry=>entry?.id===reviewed.id);
        if(!inWindow())return fail("expired");
        if(!leaseCurrent())return fail("workout-changed");
        if(duplicates.length){
          // Only the exact already-stored entry is an idempotent success. It
          // remains verifiable even if the historical source later changed.
          if(duplicates.length===1&&JSON.stringify(duplicates[0])===itemExpected)
            return {saved:true,duplicate:true,meals};
          return fail("id-conflict");
        }
        const origin=sourceDay===day?meals:await req(store.get(sourceDay));
        const candidates=Array.isArray(origin)?origin.filter(entry=>entry?.id===sourceId):[];
        if(!inWindow())return fail("expired");
        if(candidates.length!==1||JSON.stringify(candidates[0])!==sourceExpected)return fail("source-changed");
        if(!leaseCurrent())return fail("workout-changed");
        const next=[...meals,reviewed];
        await req(store.put(next,day));
        return {saved:true,duplicate:false,meals:next};
      },owned?"kv":undefined);
    },
    async appendReviewedMealPreset({day,id,expected,entries,stillCurrent}={}){
      const fail=reason=>({saved:false,reason});
      if(!foodCorrectionDay(day)||typeof id!=="string"||!id||typeof expected!=="string"||
         typeof stillCurrent!=="function"||!Array.isArray(entries)||!entries.length||
         entries.some(x=>!x||typeof x.id!=="string"||!x.id.trim())||
         new Set(entries.map(x=>x.id)).size!==entries.length)return fail("invalid");
      const result=await tx("meals","readwrite",async (store,kv)=>{
        const state=await req(kv.get("state"));
        const prior=await req(store.get(day));
        if(!stillCurrent()||state?.settings?.nutritionOn===false)return fail("scope");
        const matches=(Array.isArray(state?.savedMeals)?state.savedMeals:[]).filter(row=>row?.id===id);
        if(matches.length!==1||JSON.stringify(matches[0])!==expected)return fail("preset");
        if(prior!==undefined&&!Array.isArray(prior))return fail("diary");
        const meals=prior||[],ids=new Set(meals.map(row=>row?.id));
        if(entries.some(entry=>ids.has(entry.id)))return fail("duplicate");
        if(!stillCurrent())return fail("scope");
        const next=[...meals,...entries];
        await req(store.put(next,day));
        return {saved:true,meals:next};
      },"kv",false);
      if(result.saved)announce("meals");
      return result;
    },
    async saveReviewedMealPreset({day,expectedDiary,expectedPresets,id,name,indexes,stillCurrent}={}){
      const fail=reason=>({saved:false,reason});
      if(!foodCorrectionDay(day)||typeof expectedDiary!=="string"||typeof expectedPresets!=="string"||
         typeof id!=="string"||!id||typeof name!=="string"||!name.trim()||name.trim().length>60||
         !Array.isArray(indexes)||!indexes.length||new Set(indexes).size!==indexes.length||
         indexes.some(i=>!Number.isSafeInteger(i)||i<0)||typeof stillCurrent!=="function")return fail("invalid");
      const result=await tx("kv","readwrite",async (store,meals)=>{
        const latest=await req(store.get("state"));
        const rows=await req(meals.get(day));
        if(!stillCurrent()||latest?.settings?.nutritionOn===false)return fail("scope");
        if(!Array.isArray(rows)||JSON.stringify(rows)!==expectedDiary)return fail("diary");
        const presets=latest?.savedMeals??[];
        if((latest!=null&&(typeof latest!=="object"||Array.isArray(latest)))||!Array.isArray(presets)||JSON.stringify(presets)!==expectedPresets||
           presets.length>=100||presets.some(p=>p?.id===id))return fail("presets");
        const items=[];
        for(const i of indexes){
          const row=rows[i];
          if(!row||typeof row!=="object"||Array.isArray(row))return fail("invalid");
          const {id:sourceId,...item}=row;
          items.push(item);
        }
        if(!stillCurrent())return fail("scope");
        const savedMeals=[...presets,{id,name:name.trim(),items}];
        await req(store.put({...latest,savedMeals},"state"));
        return {saved:true,savedMeals};
      },"meals",false);
      if(result.saved)announce("kv");
      return result;
    },
    reviewedMealOutlineSnapshot,
    adaptiveNutritionSnapshot,
    async saveAdaptiveNutritionReview({expected,receipt,target=null,changedOn,stillCurrent}={}){
      const fail=reason=>({saved:false,reason});
      const A=window.RWAdaptive, dates=receipt?.dates;
      const validDate=date=>typeof date==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date;
      if(!A||typeof expected!=="string"||typeof stillCurrent!=="function"||!validDate(receipt?.today)||!validDate(changedOn)||
        receipt.today>changedOn||receipt.eligible!==true||![21,28].includes(receipt.windowDays)||!["bulk","cut","maintenance","recomp","performance","general"].includes(receipt.goal)||
        !/^[a-f0-9]{64}$/.test(receipt.fingerprint||"")||!Array.isArray(dates)||!dates.length||dates.length>receipt.windowDays||new Set(dates).size!==dates.length||
        dates.some(date=>!validDate(date)||date>=receipt.today||Date.parse(receipt.today)-Date.parse(date)>receipt.windowDays*86400000)||
        Date.parse(changedOn)-Date.parse(receipt.today)>7*86400000)return fail("invalid");
      const result=await tx("kv","readwrite",async(store,meals)=>{
        const state=await req(store.get("state"));
        if(!state||!stillCurrent()||state.settings?.nutritionOn===false||state.settings?.bodyOn===false)return fail("scope");
        const food={};
        for(const day of dates)food[day]=await req(meals.get(day))??[];
        if(adaptiveNutritionSnapshot(state,food,dates)!==expected)return fail("stale");
        const age=Number(state.profile?.age), est=A.estimate(food,state.body,receipt.today,receipt.windowDays,dates);
        if(!est.ok||!Number.isInteger(age)||age<18||age>120)return fail("evidence");
        const next={...state,adaptiveNutritionReview:receipt};
        let undo=null;
        if(target!==null){
          const proposal=A.suggest(est,{goals:[receipt.goal],current:state.profile?.foodPreferences?.calories,age,eligible:true,
            heightIn:state.profile?.heightIn,today:changedOn,lastChangeDate:state.adaptiveNutritionLastChange?.date});
          if(proposal.none||proposal.target!==target)return fail("target");
          next.profile={...state.profile,foodPreferences:{...state.profile.foodPreferences,calories:target},profileUpdatedAt:Date.now()};
          next.nutritionTargets={...(state.nutritionTargets||{}),cal:target};
          next.adaptiveNutritionLastChange={date:changedOn,target};
          undo={before:adaptiveTargetState(state),after:adaptiveTargetState(next)};
        }
        if(!stillCurrent())return fail("scope");
        await req(store.put(next,"state"));
        return {saved:true,review:receipt,undo};
      },"meals",false);
      if(result.saved)announce("kv");
      return result;
    },
    async undoAdaptiveNutritionTarget({before,after}={}){
      if(!before||!after)return {saved:false};
      const result=await tx("kv","readwrite",async store=>{
        const state=await req(store.get("state"));
        if(!state||JSON.stringify(adaptiveTargetState(state))!==JSON.stringify(after))return {saved:false};
        const preferences={...state.profile.foodPreferences}, coachTargets={...state.nutritionTargets};
        if(before.calories===null)delete preferences.calories;else preferences.calories=before.calories;
        if(before.coachCalories===null)delete coachTargets.cal;else coachTargets.cal=before.coachCalories;
        const next={...state,profile:{...state.profile,foodPreferences:preferences,profileUpdatedAt:Date.now()},
          adaptiveNutritionLastChange:before.lastChange??undefined};
        if(!before.coachTargetsPresent&&!Object.keys(coachTargets).length)delete next.nutritionTargets;else next.nutritionTargets=coachTargets;
        await req(store.put(next,"state"));
        return {saved:true};
      },undefined,false);
      if(result.saved)announce("kv");
      return result;
    },
    async saveReviewedMealOutline({expected,schedule,times,portions=null,stillCurrent}={}){
      const fail=reason=>({saved:false,reason});
      const count=schedule?.[0]?.length;
      if(typeof expected?.outline!=="string"||typeof expected?.preferences!=="string"||
         typeof stillCurrent!=="function"||!Array.isArray(schedule)||![1,2,3,5,7,14].includes(schedule.length)||
         ![2,3,4,5,6].includes(count)||!schedule.every(day=>Array.isArray(day)&&day.length===count&&
           new Set(day).size===count&&day.every(id=>typeof id==="string"&&/^[a-z0-9-]{1,80}$/.test(id)))||
         !Array.isArray(times)||times.length!==count||!times.every(time=>time===""||
           typeof time==="string"&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)))return fail("invalid");
      const mealOutline=schedule.map(day=>day.slice());
      const mealOutlineTimes={outlineKey:JSON.stringify(mealOutline),slots:times.slice()};
      if (portions!==null) {
        const table=new Map((window.RWNutrition?.table||[]).map(f=>[f.n,f]));
        if(!window.RWMealPlan?.validPortionDays(portions,schedule.length,count,n=>table.get(n),{}))return fail("invalid");
      }
      const mealPortionPlan=portions===null?null:{outlineKey:mealOutlineTimes.outlineKey,days:JSON.parse(JSON.stringify(portions))};
      const result=await tx("kv","readwrite",async store=>{
        const state=await req(store.get("state"));
        if(!stillCurrent()||state?.settings?.nutritionOn===false)return fail("scope");
        if(state!=null&&(typeof state!=="object"||Array.isArray(state)))return fail("invalid");
        const snapshot=reviewedMealOutlineSnapshot(state);
        if(snapshot.preferences!==expected.preferences)return fail("preferences");
        if(snapshot.outline!==expected.outline)return fail("outline");
        await req(store.put({...state,mealOutline,mealOutlineTimes,mealPortionPlan},"state"));
        return {saved:true,mealOutline,mealOutlineTimes,mealPortionPlan};
      },undefined,false);
      if(result.saved)announce("kv");
      return result;
    },
    async updateReviewedMealPreset({id,expected,operation,name,stillCurrent}={}){
      const fail=reason=>({saved:false,reason});
      if(typeof id!=="string"||!id||typeof expected!=="string"||typeof stillCurrent!=="function"||
         !["rename","remove"].includes(operation)||
         (operation==="rename"&&(typeof name!=="string"||!name.trim()||name.trim().length>60)))return fail("invalid");
      const result=await tx("kv","readwrite",async store=>{
        const latest=await req(store.get("state"));
        if(!stillCurrent()||latest?.settings?.nutritionOn===false)return fail("scope");
        const presets=latest?.savedMeals;
        if(!Array.isArray(presets))return fail("preset");
        const indexes=presets.flatMap((row,i)=>row?.id===id?[i]:[]);
        const index=indexes[0], original=presets[index];
        if(indexes.length!==1||JSON.stringify(original)!==expected)return fail("preset");
        const savedMeals=presets.slice();
        if(operation==="remove")savedMeals.splice(index,1);
        else savedMeals[index]={...original,name:name.trim()};
        if(!stillCurrent())return fail("scope");
        await req(store.put({...latest,savedMeals},"state"));
        return {saved:true,savedMeals};
      },undefined,false);
      if(result.saved)announce("kv");
      return result;
    },
    canCorrectManualFoodEntry, previewManualFoodCorrection,
    async correctManualFoodEntry({day,id,expected,changes}={}){
      if(!foodCorrectionDay(day)||typeof id!=="string"||!id.trim()||typeof expected!=="string")
        return {saved:false,reason:"invalid"};
      return tx("meals","readwrite",async store=>{
        const list=await req(store.get(day));
        if(!Array.isArray(list))return {saved:false,reason:"changed"};
        const matches=list.flatMap((entry,index)=>entry?.id===id?[index]:[]);
        const index=matches[0], original=list[index];
        if(matches.length!==1||!canCorrectManualFoodEntry(original)||JSON.stringify(original)!==expected)
          return {saved:false,reason:"changed",meals:list};
        const entry=previewManualFoodCorrection(original,changes);
        if(!entry)return {saved:false,reason:"invalid"};
        if(JSON.stringify(entry)===expected)return {saved:false,reason:"unchanged",meals:list};
        const meals=list.slice();
        meals[index]=entry;
        await req(store.put(meals,day));
        return {saved:true,entry,meals};
      });
    },
    removeFoodEntry: (day, expected) => tx("meals","readwrite",async store=>{
      const current=await req(store.get(day));
      const list=Array.isArray(current)?current:[];
      const signature=JSON.stringify(expected);
      const matches=list.flatMap((entry,i)=>JSON.stringify(entry)===signature?[i]:[]);
      if(matches.length!==1)return {meals:list,removed:null};
      const at=matches[0], next=list.slice(), [removed]=next.splice(at,1);
      const neighbors={at,before:list[at-1]?.id,after:list[at+1]?.id};
      await req(store.put(next,day));
      return {meals:next,removed,neighbors};
    }),
    restoreFoodEntry: (day, entry, neighbors) => tx("meals","readwrite",async store=>{
      const current=await req(store.get(day));
      const list=Array.isArray(current)?current:[];
      if(list.some(meal=>meal?.id===entry.id))return list;
      const after=neighbors.after?list.findIndex(meal=>meal?.id===neighbors.after):-1;
      const before=neighbors.before?list.findIndex(meal=>meal?.id===neighbors.before):-1;
      const at=after>=0?after:before>=0?before+1:Math.min(neighbors.at,list.length);
      const next=list.slice();
      next.splice(at,0,entry);
      await req(store.put(next,day));return next;
    }),
    // Coach diary edits: compare the exact entry before replacing or moving it, so a change made meanwhile is never overwritten.
    replaceFoodEntry: (day, id, expected, next) => tx("meals","readwrite",async store=>{
      const current=await req(store.get(day));
      if(!foodCorrectionDay(day)||!Array.isArray(current)||!next||next.id!==id)return {saved:false,meals:Array.isArray(current)?current:[]};
      const at=current.flatMap((entry,i)=>entry?.id===id?[i]:[]);
      if(at.length!==1||JSON.stringify(current[at[0]])!==expected)return {saved:false,meals:current};
      const meals=current.slice();
      meals[at[0]]=next;
      await req(store.put(meals,day));
      return {saved:true,meals};
    }),
    // "Copy yesterday's food to today": the copies are added only while the day they come from is exactly what was reviewed.
    copyFoodDay: (fromDay, fromExpected, toDay, items) => tx("meals","readwrite",async store=>{
      if(!foodCorrectionDay(fromDay)||!foodCorrectionDay(toDay)||fromDay===toDay||!Array.isArray(items)||!items.length)return {saved:false};
      const from=await req(store.get(fromDay)), to=await req(store.get(toDay));
      if(!Array.isArray(from)||JSON.stringify(from)!==fromExpected||to!==undefined&&!Array.isArray(to))return {saved:false,stale:true};
      const ids=new Set([...from,...(to||[])].map(entry=>entry?.id));
      if(items.some(item=>!item||typeof item.id!=="string"||ids.has(item.id))||new Set(items.map(item=>item.id)).size!==items.length)return {saved:false};
      const meals=[...(to||[]),...items];
      await req(store.put(meals,toDay));
      return {saved:true,meals};
    }),
    // Undo of a day copy: every copy is removed only while all of them are still exactly as added.
    removeFoodEntries: (day, entries) => tx("meals","readwrite",async store=>{
      const current=await req(store.get(day));
      const list=Array.isArray(current)?current:[];
      const signatures=new Set(entries.map(entry=>JSON.stringify(entry)));
      const keep=list.filter(entry=>!signatures.has(JSON.stringify(entry)));
      if(list.length-keep.length!==entries.length||signatures.size!==entries.length)return {meals:list,removed:false};
      await req(store.put(keep,day));
      return {meals:keep,removed:true};
    }),
    // "Clear today's food diary": every entry goes only while the day is exactly what was reviewed.
    clearFoodDay: (day, expected) => tx("meals","readwrite",async store=>{
      if(!foodCorrectionDay(day))return {saved:false};
      const current=await req(store.get(day));
      if(!Array.isArray(current)||!current.length||JSON.stringify(current)!==expected)return {saved:false,stale:true};
      await req(store.put([],day));
      return {saved:true,meals:[],removed:current};
    }),
    // Undo of a cleared day: the entries come back ahead of anything logged since, unless one of them is already there.
    restoreFoodDay: (day, entries) => tx("meals","readwrite",async store=>{
      const current=await req(store.get(day));
      const list=Array.isArray(current)?current:[];
      const ids=new Set(list.map(entry=>entry?.id));
      if(!Array.isArray(entries)||!entries.length||entries.some(entry=>!entry||ids.has(entry.id)))return {meals:list,restored:false};
      const meals=[...entries,...list];
      await req(store.put(meals,day));
      return {meals,restored:true};
    }),
    moveFoodEntry: (fromDay, toDay, id, expected) => tx("meals","readwrite",async store=>{
      if(!foodCorrectionDay(fromDay)||!foodCorrectionDay(toDay)||fromDay===toDay)return {saved:false};
      const from=await req(store.get(fromDay)), to=await req(store.get(toDay));
      if(!Array.isArray(from)||to!==undefined&&!Array.isArray(to))return {saved:false};
      const at=from.flatMap((entry,i)=>entry?.id===id?[i]:[]);
      if(at.length!==1||JSON.stringify(from[at[0]])!==expected||(to||[]).some(entry=>entry?.id===id))return {saved:false};
      const entry=from[at[0]], left=from.slice();
      left.splice(at[0],1);
      const right=[...(to||[]),entry];
      await req(store.put(left,fromDay));
      await req(store.put(right,toDay));
      return {saved:true,from:left,to:right,entry};
    }),
    correctCompletedSet: (id, expected, rebuild) => tx("sessions","readwrite",async store=>{
      const current=await req(store.getAll()), match=current.find(entry=>entry.id===id);
      if(!match||JSON.stringify(match)!==expected)return {saved:false};
      const next=rebuild(current);
      if(!Array.isArray(next)||!next.some(entry=>entry.id===id))return {saved:false};
      const prior=new Map(current.map(entry=>[entry.id,JSON.stringify(entry)]));
      if(next.some(entry=>!prior.has(entry.id))||new Set(next.map(entry=>entry.id)).size!==next.length)
        return {saved:false};
      await Promise.all(next.map(entry=>req(store.put(entry,entry.id))));
      return {saved:true,changes:next.map(entry=>({entry,expected:prior.get(entry.id)}))};
    }),
    compareAndPutCardioSession: (id, expected, next, {emptyActiveLease}={}) => tx("sessions","readwrite",async (store,kv)=>{
      const current=await req(store.get(id));
      if(JSON.stringify(current)!==expected)return false;
      if(emptyActiveLease!==undefined){
        if(typeof emptyActiveLease!=="function"||await req(kv.get("active"))!=null||!emptyActiveLease())return false;
      }
      await req(store.put(next,id));return true;
    },emptyActiveLease!==undefined?"kv":undefined),
    changeEmptyExerciseLoadBasis: (expected,exerciseId,initialState,lease) => tx("kv","readwrite",async store=>{
      const [active,persisted]=await Promise.all([req(store.get("active")),req(store.get("state"))]);
      const state=persisted??initialState;
      if(!active||!state||JSON.stringify(active)!==expected||
         typeof exerciseId!=="string"||!exerciseId||typeof lease!=="function"||!lease())
        return {ok:false,reason:"changed"};
      const exercises=Array.isArray(active.exercises)?active.exercises.filter(e=>e.uid===exerciseId):[];
      const row=exercises.length===1?exercises[0]:null;
      if(!row||typeof row.exId!=="string"||!row.exId||!["each","total"].includes(row.loadBasis)||
         !Array.isArray(row.sets))return {ok:false,reason:"changed"};
      // A workout-level basis applies to every row, including draft, warm-up
      // and completed sets. Never relabel any of those by changing this switch.
      if(row.sets.some(set=>!set||set.w!=null&&String(set.w).trim()!==""))
        return {ok:false,reason:"weight"};
      if(row.workoutLoadLimit)return {ok:false,reason:"limit"};
      const basis=row.loadBasis==="each"?"total":"each";
      row.loadBasis=basis;
      const loadBasis={...state.loadBasis,[row.exId]:basis};
      await Promise.all([req(store.put(active,"active")),req(store.put({...state,loadBasis},"state"))]);
      return {ok:true,basis,loadBasis};
    }),
    // This version checks the foreground lease inside the write transaction.
    guardsActiveWriteLease: true,
    guardsSpokenActiveRemovalPolicy:true,
    guardsDeviceSpokenWorkoutApproval:true,
    guardsRestFeedbackShortcutPolicy: true,
    guardsCompletedDistanceMicPolicy: true,
    guardsInterruptedRecoveryBpmPolicy: true,
    restFeedbackShortcutAllowed: () => tx("kv", "readonly", async store=>allowsRestFeedbackShortcut(await req(store.get("state")))),
    compareAndPutActive: (expected, next, {restDeadline,expectedGymProfiles,restTransition,expectedWarmupState,intervalTransition,lease,expectedRankedSwapContext,requireRestFeedbackShortcutPolicy,requireCompletedDistanceMicPolicy,requireInterruptedRecoveryBpmPolicy,requireSpokenActiveRemovalPolicy,requireDeviceSpokenWorkoutApproval}={}) => tx("kv", "readwrite", (store,programs) => new Promise((resolve, reject) => {
      if(expectedGymProfiles!==undefined&&typeof expectedGymProfiles!=="string")return resolve(false);
      if(expectedWarmupState!==undefined&&typeof expectedWarmupState!=="string")return resolve(false);
      if(intervalTransition!==undefined&&(restTransition!==undefined||restDeadline!==undefined))return resolve(false);
      if(expectedRankedSwapContext!==undefined&&(!expectedRankedSwapContext||
         typeof expectedRankedSwapContext.profile!=="string"||typeof expectedRankedSwapContext.preferences!=="string"||
         expectedRankedSwapContext.programId!==null&&(typeof expectedRankedSwapContext.programId!=="string"||!expectedRankedSwapContext.programId)))return resolve(false);
      const read = store.get("active");
      read.onerror = () => reject(read.error);
      read.onsuccess = () => {
        if (JSON.stringify(read.result) !== expected) return resolve(false);
        const writeActive = () => {
          const now=Date.now();
          if (restDeadline!==undefined&&(!Number.isFinite(restDeadline)||read.result?.restEnd!==restDeadline||now>=restDeadline))return resolve(false);
          // Read the clock inside the same transaction that verifies the
          // exact workout. A queued pause must not add time back to rest.
          if(restTransition==="pause"){
            const left=restDeadline-now;
            if(!Number.isInteger(left)||left<1||left>900000||next.restEnd!==0)return resolve(false);
            next.restPausedMs=left;
          }else if(restTransition==="resume"){
            const left=read.result?.restPausedMs;
            if(read.result?.restEnd!==0||!Number.isInteger(left)||left<1||left>900000||Object.hasOwn(next,"restPausedMs"))return resolve(false);
            next.restEnd=now+left;
          }else if(restTransition!==undefined)return resolve(false);
          try {
            if(intervalTransition!==undefined&&!applyingIntervalClock(read.result,next,intervalTransition,now))return resolve(false);
            // A foreground review may close while this transaction is queued.
            if(lease!==undefined&&(typeof lease!=="function"||lease()!==true))return resolve(false);
            const write = store.put(next, "active");
            write.onerror = () => reject(write.error);
            write.onsuccess = () => resolve(true);
          } catch (error) { reject(error); }
        };
        const verifyShortcutPolicy=()=>{
          if(requireRestFeedbackShortcutPolicy===undefined&&requireCompletedDistanceMicPolicy===undefined&&
             requireInterruptedRecoveryBpmPolicy===undefined&&requireSpokenActiveRemovalPolicy===undefined&&
             requireDeviceSpokenWorkoutApproval===undefined)return writeActive();
          if(typeof lease!=="function"||requireRestFeedbackShortcutPolicy!==undefined&&requireRestFeedbackShortcutPolicy!==true||
             requireCompletedDistanceMicPolicy!==undefined&&requireCompletedDistanceMicPolicy!==true||
             requireInterruptedRecoveryBpmPolicy!==undefined&&requireInterruptedRecoveryBpmPolicy!==true||
             requireSpokenActiveRemovalPolicy!==undefined&&requireSpokenActiveRemovalPolicy!==true&&requireSpokenActiveRemovalPolicy!=="local-file"||
             requireDeviceSpokenWorkoutApproval!==undefined&&requireDeviceSpokenWorkoutApproval!==true)return resolve(false);
          const saved=store.get("state");
          saved.onerror=()=>reject(saved.error);
          saved.onsuccess=()=>{
            const settings=saved.result?.settings;
            if(requireRestFeedbackShortcutPolicy&&!allowsRestFeedbackShortcut(saved.result)||
               requireCompletedDistanceMicPolicy&&(!settings||settings.coachMicMuted||settings.guideQuiet)||
               requireInterruptedRecoveryBpmPolicy&&(settings?.guideHeartRate!==true||settings.guideSpoken!==true||
                 settings.coachMicMuted||settings.guideQuiet)||
               (requireSpokenActiveRemovalPolicy||requireDeviceSpokenWorkoutApproval)&&(settings?.guideSpoken!==true||settings.guideConfirmationMic!==true||
                 settings.deviceRoutineReadback!==true||settings.deviceVoiceFallback===false||settings.coachMicMuted||settings.guideQuiet||
                 (requireSpokenActiveRemovalPolicy==="local-file"||requireDeviceSpokenWorkoutApproval)&&saved.result?.voiceEngine!=="device"))return resolve(false);
            writeActive();
          };
        };
        const verifyRankedContext=()=>{
          if(expectedRankedSwapContext===undefined)return verifyShortcutPolicy();
          const {profile,programId,preferences}=expectedRankedSwapContext,state=store.get("state");
          state.onerror=()=>reject(state.error);
          state.onsuccess=()=>{
            const saved=state.result;
            if(JSON.stringify({profile:saved?.profile??null,programId:saved?.activeProgramId??null})!==profile||
               (read.result?.programId||saved?.activeProgramId||null)!==programId)return resolve(false);
            if(programId===null)return preferences==="null"?verifyShortcutPolicy():resolve(false);
            const plan=programs.get(programId);
            plan.onerror=()=>reject(plan.error);
            plan.onsuccess=()=>JSON.stringify(plan.result?.preferences??null)===preferences?verifyShortcutPolicy():resolve(false);
          };
        };
        const verifyWarmupState=()=>{
          if(expectedWarmupState===undefined)return verifyRankedContext();
          const state=store.get("state");
          state.onerror=()=>reject(state.error);
          state.onsuccess=()=>{
            if(JSON.stringify(state.result??null)!==expectedWarmupState)return resolve(false);
            verifyRankedContext();
          };
        };
        if(expectedGymProfiles===undefined)return verifyWarmupState();
        // Keep the reviewed workout and saved gym profiles in the same write transaction.
        const gyms=store.get("gymProfiles");
        gyms.onerror=()=>reject(gyms.error);
        gyms.onsuccess=()=>{
          if(JSON.stringify(gyms.result??null)!==expectedGymProfiles)return resolve(false);
          verifyWarmupState();
        };
      };
    }),expectedRankedSwapContext?.programId!=null?"programs":undefined),
    compareAndPutActiveAndGyms: async (expectedActive,nextActive,expectedGyms,nextGyms) => {
      if(typeof expectedActive!=="string"||typeof expectedGyms!=="string")return false;
      const db=await open();
      return new Promise((resolve,reject)=>{
        const transaction=db.transaction("kv","readwrite"),store=transaction.objectStore("kv");
        const active=store.get("active"),gyms=store.get("gymProfiles");
        let saved=false, failure=null;
        transaction.oncomplete=()=>{if(saved)announce("kv");resolve(saved);};
        transaction.onabort=()=>reject(failure||transaction.error||Error("Workout and gym update was cancelled."));
        // Requests are processed in order; a failed read/write aborts the
        // transaction by default. Never prevent that rollback.
        gyms.onsuccess=()=>{
          try{
            if(JSON.stringify(active.result)!==expectedActive||JSON.stringify(gyms.result??null)!==expectedGyms)return;
            store.put(nextActive,"active");
            if(nextGyms===null)store.delete("gymProfiles");
            else store.put(nextGyms,"gymProfiles");
            saved=true;
          }catch(error){
            failure=error;
            transaction.abort();
          }
        };
      });
    },
    compareAndPutFeedbackTarget: async (expected, next, acceptsHistory) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(["kv","sessions"],"readwrite");
        const state = transaction.objectStore("kv");
        let result = {saved:false};
        const active = state.get("active");
        active.onsuccess = () => {
          if (JSON.stringify(active.result) !== expected) return;
          // Keep the history read and workout write in the same transaction.
          const history = transaction.objectStore("sessions").getAll();
          history.onsuccess = () => {
            try {
              const sessions = history.result.sort((a,b) => b.start - a.start);
              if (!acceptsHistory(sessions)) { result = {saved:false,sessions}; return; }
              state.put(next,"active");
              result = {saved:true};
            } catch (error) { reject(error); transaction.abort(); }
          };
        };
        transaction.oncomplete = () => { resolve(result); announce("kv"); };
        transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error("Workout target could not be saved."));
      });
    },
    saveWeeklyReviewDecision: async (programId, decide) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(["kv","programs","sessions"],"readwrite");
        const kv = transaction.objectStore("kv");
        const state = kv.get("state");
        const active = kv.get("active");
        const gyms = kv.get("gymProfiles");
        const program = transaction.objectStore("programs").get(programId);
        const history = transaction.objectStore("sessions").getAll();
        let result;
        history.onsuccess = () => {
          try {
            const sessions = history.result.sort((a,b) => b.start - a.start);
            const changes = decide(state.result,program.result,sessions,active.result,gyms.result);
            if (changes) kv.put({...state.result,...changes},"state");
            result = {changes,sessions,state:state.result,program:program.result};
          } catch (error) { reject(error); transaction.abort(); }
        };
        transaction.oncomplete = () => { resolve(result); announce("kv"); };
        transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error("Weekly review could not be saved."));
      });
    },
    workoutReviewSignature,
    saveWorkoutReview: (id, expected, review, {provider,pass,lease}={}) => tx("sessions", "readwrite", async (store,kv) => {
      const [latest,state]=await Promise.all([req(store.get(id)),req(kv.get("state"))]);
      if (!latest || workoutReviewSignature(latest) !== expected ||
          !["openai","anthropic"].includes(provider) ||
          state?.settings?.aiConsent!==true || state?.settings?.aiConsentProvider!==provider ||
          (state?.settings?.aiPass||"")!==(pass||"") ||
          typeof lease!=="function" || lease()!==true)
        return {saved:false,latest};
      await req(store.put({...latest, coachReview:review},id));
      return {saved:true};
    },"kv"),
    commitFinishedWorkout: async (expected, session) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(["kv","sessions"],"readwrite");
        const state = transaction.objectStore("kv");
        const read = state.get("active");
        let written = false;
        read.onsuccess = () => {
          if (JSON.stringify(read.result) !== expected) return;
          try {
            transaction.objectStore("sessions").put(session,session.id);
            state.delete("active");
            written = true;
          } catch { transaction.abort(); }
        };
        transaction.oncomplete = () => { resolve(written); announce("sessions"); };
        transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error("Workout could not be saved."));
      });
    },
    savePastWorkouts: (sessions, isDuplicate) => tx("sessions", "readwrite", store => {
      // Check and write in one transaction so an open review in a second tab cannot add the same import.
      const read = store.getAll();
      return new Promise((resolve, reject) => {
        read.onerror = () => reject(read.error);
        read.onsuccess = () => {
          const known = read.result;
          const added = [], existing = [];
          try {
            for (const session of sessions) {
              const duplicate = known.find(other => isDuplicate(other,session));
              if (duplicate) { existing.push(duplicate); continue; }
              store.add(session,session.id);
              known.push(session);
              added.push(session);
            }
            resolve({added,existing});
          } catch (error) {
            reject(error);
            store.transaction.abort();
          }
        };
      });
    }),
    putMany: (store, entries) => tx(store, "readwrite", s => { for (const [key, value] of entries) s.put(value, key); }),
    readExactCompletedRecap: async id=>{
      if(typeof id!=="string"||!id)return null;
      const db=await open(), transaction=db.transaction(["kv","sessions"],"readonly"), kv=transaction.objectStore("kv");
      const [session,active,state]=await Promise.all([
        req(transaction.objectStore("sessions").get(id)),req(kv.get("active")),req(kv.get("state"))
      ]);
      return {session,active,settings:state?.settings};
    },
    readWorkoutForCoach: async (previous, now) => {
      const db = await open();
      return new Promise((resolve,reject)=>{
        const t=db.transaction(["kv","sessions"],"readonly");
        let workout=null, fromHistory=true;
        t.oncomplete=()=>resolve({workout,previous:fromHistory});
        t.onerror=t.onabort=()=>reject(t.error || new Error("Could not check workout storage."));
        const readHistory=()=>{
          const read=t.objectStore("sessions").openCursor();
          read.onsuccess=()=>{
            const cursor=read.result;
            if(!cursor)return;
            const saved=cursor.value;
            if(Number.isFinite(saved?.start)&&saved.start<=now&&(!saved.end||saved.end<=now)&&
               (!workout||saved.start>workout.start))workout=saved;
            cursor.continue();
          };
        };
        if(previous)readHistory();
        else {
          const active=t.objectStore("kv").get("active");
          active.onsuccess=()=>{
            if(active.result){workout=active.result;fromHistory=false;}
            else readHistory();
          };
        }
      });
    },
    readBackup: async () => {
      const db = await open();
      return new Promise((resolve, reject) => {
        // Finishing a workout moves it from kv to sessions atomically. Read both in the
        // same snapshot and never mix an old screen's copy with newer persisted records.
        const t = db.transaction(["kv","programs","sessions","meals"],"readonly");
        const kv = t.objectStore("kv"), meals = t.objectStore("meals");
        const fields = ["state","active","fitnessTests","gymProfiles","workoutTargets","workoutReminderPresets"];
        const saved = fields.map(key=>kv.get(key));
        const programs = t.objectStore("programs").getAll(), sessions = t.objectStore("sessions").getAll();
        const mealDays = meals.getAllKeys(), mealEntries = meals.getAll();
        t.oncomplete = () => resolve({programs:programs.result,sessions:sessions.result,
          meals:Object.fromEntries(mealDays.result.map((day,index)=>[day,mealEntries.result[index]])),
          ...Object.fromEntries(fields.map((key,index)=>[key,saved[index].result]))});
        t.onerror = t.onabort = () => reject(t.error || new Error("Could not read saved backup records."));
      });
    },
    markBackupCreated: summary => tx("kv","readwrite",async store=>{
      const state=await req(store.get("state"));
      if(state?.lastBackup?.at>summary.at)return state.lastBackup;
      await req(store.put({...state,lastBackup:summary},"state"));
      return summary;
    }),
    supportsBackupMealMerges: true,
    putBackup: async (changes,mergeBody,fitnessMerge=null,stateGuard=null,gymMerge=null,extraMerges=[],mealMerges=[]) => {
      const keys=new Set(["workoutTargets","workoutReminderPresets"]);
      if(!Array.isArray(extraMerges)||extraMerges.length>2||
          extraMerges.some(x=>!keys.has(x?.key))||new Set(extraMerges.map(x=>x.key)).size!==extraMerges.length)
        throw Error("Invalid local backup records.");
      if(!Array.isArray(mealMerges)||mealMerges.some(x=>!foodCorrectionDay(x?.day)||typeof x.expected!=="string"||!Array.isArray(x.next))||
          new Set(mealMerges.map(x=>x.day)).size!==mealMerges.length||
          (mealMerges.length&&![...(changes.meals||[])].every(([day])=>!mealMerges.some(x=>x.day===day))))
        throw Error("Invalid meal restore review.");

      const db = await open();
      return new Promise((resolve, reject) => {
        const importedActive = (changes.kv || []).find(([key])=>key==="active")?.[1];
        const selectedPlan = (changes.kv || []).find(([key])=>key==="state")?.[1]?.activeProgramId;
        const emptyDeviceSlots = ["chat","workoutReminders","bodyReminder"]
          .filter(key=>(changes.kv||[]).some(([incoming])=>incoming===key));
        const stores = new Set(Object.keys(changes));
        if(mealMerges.length)stores.add("meals");
        if(selectedPlan)stores.add("programs");
        if(importedActive)stores.add("sessions");
        const tx = db.transaction([...stores], "readwrite");
        let bodyResult, conflict;
        tx.oncomplete = ()=>{ resolve(bodyResult); announce("kv"); };
        tx.onerror = tx.onabort = () => reject(conflict||tx.error);
        const writeAll=()=>{
          if(fitnessMerge)tx.objectStore("kv").put(fitnessMerge.next,"fitnessTests");
          if(gymMerge)tx.objectStore("kv").put(gymMerge.next,"gymProfiles");
          for(const extra of extraMerges)tx.objectStore("kv").put(extra.next,extra.key);
          for(const merge of mealMerges)tx.objectStore("meals").put(merge.next,merge.day);
          for (const [store, entries] of Object.entries(changes)) {
            for (const [key, value] of entries) {
              const target=tx.objectStore(store);
              if(store==="kv"){target.put(key==="state"&&bodyResult?{...value,body:bodyResult.records}:value,key);continue;}
              // A locally created plan, workout or meal can arrive after preview. Never overwrite it.
              const insert=target.add(value,key);
              insert.onerror=()=>{if(insert.error?.name==="ConstraintError")conflict=Error("Backup records changed during restore");};
            }
          }
        };
        const writeWithPlanCheck=latest=>{
          if(!selectedPlan||latest?.activeProgramId===selectedPlan)return writeAll();
          // An archive in another window can change eligibility after the restore review.
          const read=tx.objectStore("programs").get(selectedPlan);
          read.onerror=()=>reject(read.error);
          read.onsuccess=()=>{
            const incoming=[...(changes.programs||[])].find(([id])=>id===selectedPlan)?.[1];
            const selected=read.result||incoming;
            if(!selected||isArchivedPlan(selected)){
              conflict=Error("Backup records changed during restore");
              tx.abort();
              return;
            }
            writeAll();
          };
        };
        const mergeAndWrite=()=>{
          if(typeof mergeBody==="function"||stateGuard||selectedPlan){
            const read=tx.objectStore("kv").get("state");
            read.onerror=()=>reject(read.error);
            read.onsuccess=()=>{try{
              if(stateGuard&&JSON.stringify(read.result)!==stateGuard.expected)throw Error("Backup records changed during restore");
              if(typeof mergeBody==="function")bodyResult=mergeBody(read.result?.body);
              writeWithPlanCheck(read.result);
            }catch(error){tx.abort();reject(error);}};
          } else writeAll();
        };
        const check=(key,guard,message,onMatch)=>{
          if(!guard)return onMatch();
          const read=tx.objectStore("kv").get(key);
          read.onerror=()=>reject(read.error);
          read.onsuccess=()=>{try{
            const value=key==="gymProfiles"||keys.has(key)?read.result??null:read.result;
            if(JSON.stringify(value)!==guard.expected)throw Error(message);
            onMatch();
          }catch(error){tx.abort();reject(error);}};
        };
        const checkActive=()=>{
          if(!importedActive)return mergeAndWrite();
          // Guard the existing active slot and matching finished record inside the very
          // same restore transaction: another tab can finish or start after preview.
          const active=tx.objectStore("kv").get("active");
          const completed=tx.objectStore("sessions").get(importedActive.id);
          completed.onsuccess=()=>{try{
            if(active.result!=null||completed.result!=null)throw Error("Backup records changed during restore");
            mergeAndWrite();
          }catch(error){conflict=error;tx.abort();}};
        };
        const checkEmptyDeviceSlots=index=>{
          if(index>=emptyDeviceSlots.length)return checkActive();
          // Recheck these fill-only slots in the restore transaction.
          const read=tx.objectStore("kv").get(emptyDeviceSlots[index]);
          read.onerror=()=>reject(read.error);
          read.onsuccess=()=>{
            const local=read.result;
            if(local!=null&&!(Array.isArray(local)&&!local.length)){
              conflict=Error("Backup records changed during restore");
              tx.abort();
              return;
            }
            checkEmptyDeviceSlots(index+1);
          };
        };
        const checkMealDays=index=>{
          if(index>=mealMerges.length)return checkEmptyDeviceSlots(0);
          const merge=mealMerges[index],read=tx.objectStore("meals").get(merge.day);
          read.onsuccess=()=>{
            if(JSON.stringify(read.result)!==merge.expected){
              conflict=Error("Backup records changed during restore");tx.abort();return;
            }
            checkMealDays(index+1);
          };
        };
        const checkExtras=index=>{
          if(index>=extraMerges.length)return checkMealDays(0);
          const extra=extraMerges[index];
          return check(extra.key,extra,"Backup records changed during restore",()=>checkExtras(index+1));
        };
        try{
          check("fitnessTests",fitnessMerge,"Fitness tests changed during backup restore",()=>
            check("gymProfiles",gymMerge,"Backup records changed during restore",()=>checkExtras(0)));
        }catch(error){tx.abort();reject(error);}
      });
    },
    del: (store, key) => tx(store, "readwrite", s => { s.delete(key); },undefined,shouldAnnounceWrite(store,key)),
    readActiveAndSessions: () => tx("kv","readonly",(kv,sessions)=>
      Promise.all([req(kv.get("active")),req(sessions.getAll())]),"sessions"),
    keys: (store) => tx(store, "readonly", s => req(s.getAllKeys())),
    all: (store) => tx(store, "readonly", async s => { const keys = await req(s.getAllKeys()); const vals = await req(s.getAll()); return keys.map((k, i) => [k, vals[i]]); }),
    clear: (store) => tx(store, "readwrite", s => { s.clear(); }),
    wipe: async () => { for (const s of STORES) await tx(s, "readwrite", st => { st.clear(); }); }
  });
})();
