/* Review-only equipment IDs from a provider. Treat output as untrusted data. */
(function(root){
  'use strict';
  function parse(data,known){
    if(!data||!Array.isArray(data.visible)||data.visible.length>100||!Array.isArray(known))throw Error("Couldn’t read a list of equipment from the photo.");
    const allowed=new Set(known.filter(x=>typeof x==="string"&&x!=="bw")),unique=new Set();
    for(const id of data.visible){if(typeof id==="string"&&allowed.has(id))unique.add(id);}
    return [...unique].sort();
  }
  const api={parse};
  if(typeof module==="object"&&module.exports)module.exports=api;else root.RWGymEquipmentIdeas=api;
})(typeof window==="undefined"?globalThis:window);
