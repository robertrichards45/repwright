/* Review-only equipment IDs from a provider. Treat output as untrusted data. */
(function(root){
  'use strict';
  const ENVIRONMENTS = new Set(["home", "commercial", "garage", "hotel", "apartment", "military", "workplace", "rehab", "outdoor"]);
  function parse(data,known){
    if(!data||!Array.isArray(data.visible)||data.visible.length>100||!Array.isArray(known))throw Error("Couldn’t read a list of equipment from the photo.");
    const allowed=new Set(known.filter(x=>typeof x==="string"&&x!=="bw")),unique=new Set();
    for(const id of data.visible){if(typeof id==="string"&&allowed.has(id))unique.add(id);}
    return [...unique].sort();
  }
  function parseWithDetails(data, known) {
    const visible = parse(data, known);
    const environment = typeof data.environment === "string" && ENVIRONMENTS.has(data.environment.toLowerCase()) ? data.environment.toLowerCase() : null;
    const rawCaps = data.capacities && typeof data.capacities === "object" ? data.capacities : {};
    const capacities = {};
    for (const [k, maxAllowed] of [["dbMax", 300], ["kbMax", 200], ["bbMax", 1500], ["lpMax", 2000]]) {
      const n = Number(rawCaps[k]);
      if (Number.isFinite(n) && n > 0 && n <= maxAllowed) capacities[k] = Math.round(n);
    }
    if (rawCaps.unit === "lb" || rawCaps.unit === "kg") capacities.unit = rawCaps.unit;
    return {
      visible,
      environment,
      capacities,
      followUps: followUpQuestions(visible, capacities),
    };
  }
  function followUpQuestions(visible = [], capacities = {}) {
    const qs = [];
    const set = new Set(visible);
    if (set.has("db") && !capacities.dbMax) qs.push({ key: "dbMax", equip: "db", question: "What’s the heaviest dumbbell available here?" });
    if (set.has("kb") && !capacities.kbMax) qs.push({ key: "kbMax", equip: "kb", question: "What’s the heaviest kettlebell available here?" });
    if (set.has("bb") && !capacities.bbMax) qs.push({ key: "bbMax", equip: "bb", question: "What’s the heaviest barbell weight you can load?" });
    return qs;
  }
  const api={parse, parseWithDetails, followUpQuestions};
  if(typeof module==="object"&&module.exports)module.exports=api;else root.RWGymEquipmentIdeas=api;
})(typeof window==="undefined"?globalThis:window);
