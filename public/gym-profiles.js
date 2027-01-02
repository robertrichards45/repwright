/* Trusted only after validation, device-local, no provider or workout writes. */
(function(root){
  "use strict";
  const LIMIT=12;
  const idOk=id=>typeof id==="string"&&/^[A-Za-z0-9_-]{1,96}$/.test(id);
  const labelOf=value=>typeof value==="string"?value.trim().replace(/\s+/gu," "):"";
  function normalizeLimits(value){
    if(value===undefined)return [];
    if(!Array.isArray(value)||value.length>64)throw Error("Saved equipment limits could not be read.");
    const rowKeys=new Set();
    return value.map(limit=>{
      if(!idOk(limit?.exerciseId)||!["","each","total"].includes(limit.basis)||
        !Number.isFinite(limit.weight)||limit.weight<=0||limit.weight>2000||!["lb","kg"].includes(limit.unit))
        throw Error("Enter a valid equipment maximum and unit.");
      const {exerciseId,basis,weight,unit}=limit,key=exerciseId+":"+basis;
      if(rowKeys.has(key))throw Error("This gym has repeated limits for one exercise.");
      rowKeys.add(key);return {exerciseId,basis,weight,unit};
    });
  }
  // Heaviest equipment at this gym (dumbbell and kettlebell per piece, barbell fully loaded).
  const MAX_LOADS={db:300,kb:200,bb:1500};
  function normalizeMaxLoads(value){
    if(value===undefined||value===null)return null;
    if(typeof value!=="object"||Array.isArray(value)||!["lb","kg"].includes(value.unit))throw Error("Enter valid maximum weights for this gym.");
    const out={};
    for(const [key,max] of Object.entries(MAX_LOADS)){
      if(value[key]===undefined)continue;
      const n=value[key];
      if(!Number.isFinite(n)||n<=0||n>max)throw Error("Enter valid maximum weights for this gym.");
      out[key]=Math.round(n*100)/100;
    }
    return Object.keys(out).length?{...out,unit:value.unit}:null;
  }
  // The gym maximum that applies to an exercise, from its equipment code (e.g. "db+bn|kb").
  // Only the first equipment option counts, and only when it uses exactly one of the three loaded tools.
  function maxLoad(row,equipment,basis){
    const caps=row?.maxLoads;
    if(!caps||typeof equipment!=="string")return null;
    const tools=equipment.split("|")[0].split("+").filter(tool=>Object.hasOwn(MAX_LOADS,tool));
    if(tools.length!==1||!caps[tools[0]])return null;
    const tool=tools[0],pieces=tool!=="bb"&&basis==="total"?2:1;
    return {tool,weight:caps[tool]*pieces,unit:caps.unit,basis:basis||""};
  }
  function fields(input,known){
    const label=labelOf(input?.label),id=input?.id;
    if(!idOk(id)||!label||label.length>40||/[\p{Cc}\p{Cf}]/u.test(label))throw Error("Enter a gym name of up to 40 characters.");
    if(!Array.isArray(input.equipment)||input.equipment.length>80)throw Error("Invalid equipment selection.");
    const valid=new Set(known.filter(k=>k!=="bw"));
    if(input.equipment.some(k=>!valid.has(k)))throw Error("This preset has equipment the app does not recognize.");
    const loadLimits=normalizeLimits(input.loadLimits),maxLoads=normalizeMaxLoads(input.maxLoads);
    return {id,label,equipment:[...new Set(input.equipment)].sort(),...(loadLimits.length?{loadLimits}:{}),...(maxLoads?{maxLoads}:{})};
  }
  function normalize(value,known){
    if(value===null||value===undefined)return [];
    if(!Array.isArray(value)||value.length>LIMIT)throw Error("Saved gym presets could not be read.");
    const data=value.map(entry=>fields(entry,known));
    if(new Set(data.map(x=>x.id)).size!==data.length||new Set(data.map(x=>x.label.toLowerCase())).size!==data.length)
      throw Error("Saved gym presets could not be read.");
    return data;
  }
  function save(value,draft,known){
    const rows=normalize(value,known),index=rows.findIndex(x=>x.id===draft?.id);
    const record=fields({...draft,loadLimits:draft?.loadLimits??rows[index]?.loadLimits,
      maxLoads:draft&&Object.hasOwn(draft,"maxLoads")?draft.maxLoads:rows[index]?.maxLoads},known);
    if(rows.some(x=>x.id!==record.id&&x.label.toLowerCase()===record.label.toLowerCase()))
      throw Error("Choose a different name or update the matching gym.");
    if(index<0){
      if(rows.length>=LIMIT)throw Error("You can save up to 12 gym presets. Remove one before adding another.");
      rows.push(record);
    }else rows[index]=record;
    return rows;
  }
  function remove(value,id,known){
    if(!idOk(id))throw Error("Choose a saved gym first.");
    const rows=normalize(value,known);
    if(!rows.some(x=>x.id===id))throw Error("Choose a saved gym first.");
    return rows.filter(x=>x.id!==id);
  }
  function mergeBackup(local,incoming,known){
    const next=normalize(local,known), fresh=normalize(incoming,known);
    let added=0,kept=0,full=0;
    for(const entry of fresh){
      if(next.some(row=>row.id===entry.id||row.label.toLowerCase()===entry.label.toLowerCase())){kept++;continue;}
      if(next.length>=LIMIT){full++;continue;}
      next.push(entry);added++;
    }
    return {next,added,kept,full};
  }
  function loadLimit(row,exerciseId,basis){
    return row?.loadLimits?.find(entry=>entry.exerciseId===exerciseId&&entry.basis===basis)||null;
  }
  function rememberLoadLimit(value,id,entry,known){
    const rows=normalize(value,known),gym=rows.find(row=>row.id===id);
    if(!gym)throw Error("Choose a saved gym first.");
    const [limit]=normalizeLimits([entry]);
    const loadLimits=(gym.loadLimits||[]).filter(old=>old.exerciseId!==limit.exerciseId||old.basis!==limit.basis);
    loadLimits.push(limit);
    return save(rows,{...gym,loadLimits},known);
  }
  function forgetLoadLimit(value,id,exerciseId,basis,known){
    const rows=normalize(value,known),gym=rows.find(row=>row.id===id);
    if(!loadLimit(gym,exerciseId,basis))throw Error("That saved equipment limit no longer exists.");
    return save(rows,{...gym,loadLimits:gym.loadLimits.filter(row=>row.exerciseId!==exerciseId||row.basis!==basis)},known);
  }
  // Profile and Coach share the same equipment snapshot and readback contract.
  async function selectGym(db,state,raw,next,gym){
    const settings=state.settings||{}, previousId=settings.activeGymId||"default";
    const original=settings.defaultGymEquipment ?? state.profile?.equipment ?? null;
    const selection={
      previousId,previousEquipment:JSON.stringify(state.profile?.equipment),
      id:gym.id,activeGymLabel:gym.label,
      defaultGymEquipment:gym.label ? original : undefined,
      equipment:gym.label ? [...gym.equipment] : original ?? undefined,time:Date.now()
    };
    if(!await db.compareAndPutGymProfiles(JSON.stringify(raw),next,selection))
      throw Error("Gym or equipment changed. Refresh your profile and try again.");
    const [stored,rows]=await Promise.all([db.get("kv","state"),db.get("kv","gymProfiles")]);
    if(stored?.settings?.activeGymId!==selection.id || !stored.profile ||
        stored.settings.activeGymLabel!==selection.activeGymLabel ||
        JSON.stringify(stored.settings.defaultGymEquipment)!==JSON.stringify(selection.defaultGymEquipment) ||
        JSON.stringify(stored.profile.equipment)!==JSON.stringify(selection.equipment) ||
        JSON.stringify(rows)!==JSON.stringify(next))
      throw Error("Couldn’t confirm the gym and equipment. Reload your profile before starting a workout.");
    state.settings={...state.settings,activeGymId:selection.id};
    for(const key of ["activeGymLabel","defaultGymEquipment"]){
      if(selection[key]===undefined)delete state.settings[key];
      else state.settings[key]=selection[key];
    }
    state.profile={...state.profile,equipment:selection.equipment,profileUpdatedAt:selection.time};
  }
  const api={selectGym,normalize,save,remove,mergeBackup,loadLimit,rememberLoadLimit,forgetLoadLimit,maxLoad};
  if(typeof module==="object"&&module.exports)module.exports=api;else root.RWNamedGyms=api;
})(typeof window==="undefined"?globalThis:window);
