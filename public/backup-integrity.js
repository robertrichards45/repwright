/* A local corruption check, not an authentic signature or encryption. */
(function(root){
  "use strict";
  const scheme="SHA-256", revision=1;
  const hex=x=>/^[a-f0-9]{64}$/.test(x);
  function wire(value){
    return JSON.stringify(value,(_key,nested)=>
      nested&&typeof nested==="object"&&!Array.isArray(nested)
        ?Object.fromEntries(Object.keys(nested).sort().map(key=>[key,nested[key]]))
        :nested);
  }
  async function browserDigest(data){
    if(!root.crypto?.subtle?.digest||typeof TextEncoder!=="function")throw Error("Backup verification is not available on this device.");
    const result=await root.crypto.subtle.digest(scheme,new TextEncoder().encode(data));
    return Array.from(new Uint8Array(result),v=>v.toString(16).padStart(2,"0")).join("");
  }
  function payloadOf(record){
    if(!record||typeof record!=="object"||Array.isArray(record))throw Error("This file is not a BeyondRep backup.");
    const {integrity,...payload}=record;
    return {integrity,payload};
  }
  async function add(record,digest=browserDigest){
    // Use a fixed JSON snapshot: logging or navigation during hashing cannot change the exported payload.
    const {payload}=payloadOf(JSON.parse(JSON.stringify(record)));
    const value=await digest(wire(payload));
    if(typeof value!=="string"||!hex(value))throw Error("Couldn’t create a backup checksum.");
    return {...payload,integrity:{schema:revision,algorithm:scheme,value}};
  }
  function requireUniqueIds(records,label){
    if(!Array.isArray(records))return;
    const ids=new Set();
    for(const record of records){
      if(typeof record?.id!=="string")continue;
      if(ids.has(record.id))throw Error(`Backup contains duplicate ${label} records. No records changed.`);
      ids.add(record.id);
    }
  }
  const recordRow=row=>!!row&&typeof row==="object"&&!Array.isArray(row);
  function hasUnreadablePlanRows(plan){
    return Array.isArray(plan?.blocks)&&plan.blocks.some(phase=>
      !recordRow(phase)||!Array.isArray(phase.weeks)||!Array.isArray(phase.days)||
      phase.days.some(day=>!recordRow(day)||!Array.isArray(day.items)||
        day.items.some(item=>!recordRow(item))));
  }
  function hasUnreadableWorkoutRows(workout){
    return Array.isArray(workout?.exercises)&&workout.exercises.some(exercise=>
      !recordRow(exercise)||(exercise.sets!=null&&
        (!Array.isArray(exercise.sets)||exercise.sets.some(set=>!recordRow(set)))));
  }
  function hasRepeatedIdentity(rows,key){
    if(!Array.isArray(rows))return false;
    const seen=new Set();
    return rows.some(row=>{
      const value=row?.[key];
      if(typeof value!=="string"||!value)return false;
      if(seen.has(value))return true;
      seen.add(value);
      return false;
    });
  }
  function verifyRestoreRecords(payload){
    // Restore uses IDs as database keys. Reject ambiguity before preview or writes.
    requireUniqueIds(payload.programs,"plan");
    requireUniqueIds(payload.sessions,"workout");
    // Time values can be finite numbers yet lie outside the Date range.
    // The restore screen already handles missing/non-numeric start values.
    if(Array.isArray(payload.sessions)&&payload.sessions.some(row=>
      Number.isFinite(row?.start)&&Math.abs(row.start)>8640000000000000))
      throw Error("Backup contains an invalid workout timestamp. No records changed.");
    // A date-only log with an explicitly supplied invalid date must not
    // fall back to its placeholder timestamp. Older undated rows still can.
    if(Array.isArray(payload.sessions)&&payload.sessions.some(row=>{
      if(row?.dateOnly!==true||row.recordedDate==null)return false;
      const day=row.recordedDate;
      if(typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day))return true;
      const date=new Date(day+"T00:00:00.000Z");
      return !Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==day;
    }))throw Error("Backup contains an invalid recorded workout date. No records changed.");
    // Restore registers custom exercise names in the picker after the
    // transaction. Refuse unreadable or ambiguous rows before preview so
    // an imported workout cannot be saved with a broken exercise library.
    const customEx=payload.state?.customEx;
    if(customEx!=null&&(!Array.isArray(customEx)||customEx.some(row=>
      !recordRow(row)||typeof row.id!=="string"||!row.id.trim()||
      typeof row.n!=="string"||!row.n.trim())||hasRepeatedIdentity(customEx,"id")))
      throw Error("Backup contains invalid custom exercises. No records changed.");
    // Plan, Today and Progress traverse these rows directly. A damaged
    // phase must not be written alongside otherwise valid records.
    if(Array.isArray(payload.programs)&&payload.programs.some(hasUnreadablePlanRows))
      throw Error("Backup contains invalid plan entries. No records changed.");
    // Do not import sparse or damaged workout rows that Train or History
    // cannot render. Keep optional sets and unfamiliar older fields intact.
    if(hasUnreadableWorkoutRows(payload.active)||
       Array.isArray(payload.sessions)&&payload.sessions.some(hasUnreadableWorkoutRows))
      throw Error("Backup contains invalid workout entries. No records changed.");
    // Active timer and set controls must have an unambiguous saved owner.
    const active=payload.active?.exercises;
    if(hasRepeatedIdentity(active,"uid")||
       Array.isArray(active)&&active.some(row=>hasRepeatedIdentity(row.sets,"id")))
      throw Error("Backup contains ambiguous active workout entries. No records changed.");
    // Water logs store only civil-day keys. An impossible date can
    // crash the journal if copied wholesale onto a previously empty device.
    const waterDays=payload.hydration?.days;
    if(recordRow(waterDays)&&Object.keys(waterDays).some(day=>{
      const date=new Date(day+"T00:00:00.000Z");
      return !/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(date.getTime())||
        date.toISOString().slice(0,10)!==day;
    })) throw Error("Backup contains an invalid water log date. No records changed.");
    // A dated meal bucket must be a real calendar day and an unambiguous
    // list. Legacy entries without IDs and non-day metadata stay supported.
    for(const [day,rows] of Object.entries(payload.meals||{})){
      if(!/^\d{4}-\d{2}-\d{2}$/.test(day))continue;
      const date=new Date(day+"T00:00:00.000Z");
      if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==day||
         !Array.isArray(rows)||rows.some(row=>!recordRow(row))||hasRepeatedIdentity(rows,"id"))
        throw Error("Backup contains invalid meal log entries. No records changed.");
    }
  }
  async function verify(record,digest=browserDigest){
    const {integrity,payload}=payloadOf(record);
    if(!Object.hasOwn(record,"integrity")){
      verifyRestoreRecords(payload);
      return "legacy";
    }
    if(integrity?.schema!==revision||integrity.algorithm!==scheme||typeof integrity.value!=="string"||!hex(integrity.value))
      throw Error("This backup uses an unsupported checksum.");
    if(await digest(wire(payload))!==integrity.value)
      throw Error("Backup checksum did not match. No records changed. Try a different copy of the file.");
    verifyRestoreRecords(payload);
    return "checked";
  }
  function mergeMealDay(local,incoming){
    const identities=rows=>{
      if(!Array.isArray(rows)||rows.some(row=>!recordRow(row)||typeof row.id!=="string"||!row.id.trim()))return null;
      const ids=new Set(rows.map(row=>row.id));
      return ids.size===rows.length?ids:null;
    };
    const existing=identities(local);
    if(!existing||!identities(incoming))return null;
    const added=incoming.filter(row=>!existing.has(row.id));
    return added.length?{expected:JSON.stringify(local),next:[...local,...added],added:added.length}:null;
  }
  const api={add,verify,mergeMealDay};
  if(typeof module==="object"&&module.exports)module.exports=api;
  else root.RWBackupIntegrity=api;
})(typeof window==="undefined"?globalThis:window);
