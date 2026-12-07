/* Trusted only after validation, device-local, no provider or workout writes. */
(function(root){
  "use strict";
  const LIMIT=12;
  const idOk=id=>typeof id==="string"&&/^[A-Za-z0-9_-]{1,96}$/.test(id);
  const labelOf=value=>typeof value==="string"?value.trim().replace(/\s+/gu," "):"";
  function fields(input,known){
    const label=labelOf(input?.label),id=input?.id;
    if(!idOk(id)||!label||label.length>40||/[\p{Cc}\p{Cf}]/u.test(label))throw Error("Enter a gym name of up to 40 characters.");
    if(!Array.isArray(input.equipment)||input.equipment.length>80)throw Error("Invalid equipment selection.");
    const valid=new Set(known.filter(k=>k!=="bw"));
    if(input.equipment.some(k=>!valid.has(k)))throw Error("This preset has equipment the app does not recognize.");
    return {id,label,equipment:[...new Set(input.equipment)].sort()};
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
    const rows=normalize(value,known),record=fields(draft,known),index=rows.findIndex(x=>x.id===record.id);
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
  const api={normalize,save,remove,mergeBackup};
  if(typeof module==="object"&&module.exports)module.exports=api;else root.RWNamedGyms=api;
})(typeof window==="undefined"?globalThis:window);
