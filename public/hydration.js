/* BeyondRep hydration: water logged per journal day, kept on this device (kv "hydration"), in millilitres.
   Pure functions only; app.js stores the result in one IndexedDB transaction. Targets are the person's choice:
   a default is offered and labelled as one, never presented as a personal requirement. */
(function (root) {
  "use strict";
  const ML_PER_FLOZ = 29.5735, MAX_ENTRY_ML = 3000, MAX_DAY_ML = 20000, KEEP_DAYS = 400;
  const DEFAULT_TARGET_ML = 2000;                         // shown as "default"; the person can change it
  const DEFAULT_BOTTLES_ML = [237, 500, 710];             // 8 fl oz cup, 500 ml bottle, 24 fl oz bottle
  const isDay = d => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(d + "T00:00:00Z").toISOString().slice(0, 10) === d;
  const okMl = (ml, max) => Number.isFinite(ml) && ml > 0 && ml <= max;

  function clean(state) {
    const s = state && typeof state === "object" && state.v === 1 ? state : {};
    const days = {};
    for (const [d, list] of Object.entries(s.days || {})) {
      if (!isDay(d) || !Array.isArray(list)) continue;
      const rows = list.filter(r => r && typeof r.id === "string" && okMl(r.ml, MAX_ENTRY_ML) && Number.isFinite(r.at));
      if (rows.length) days[d] = rows;
    }
    const target = okMl(s.targetMl, 10000) ? Math.round(s.targetMl) : null;
    const bottles = Array.isArray(s.bottles) ? s.bottles.filter(ml => okMl(ml, MAX_ENTRY_ML)).map(Math.round).slice(0, 4) : null;
    return {v:1, targetMl:target, bottles:bottles && bottles.length ? bottles : null, days};
  }
  const total = (state, day) => (clean(state).days[day] || []).reduce((sum, r) => sum + r.ml, 0);
  const targetOf = state => clean(state).targetMl || DEFAULT_TARGET_ML;
  const bottlesOf = state => clean(state).bottles || DEFAULT_BOTTLES_ML;

  function add(state, day, ml, id, at) {
    if (!isDay(day)) throw Error("Choose a valid day.");
    const amount = Math.round(ml);
    if (!okMl(amount, MAX_ENTRY_ML)) throw Error("Enter an amount up to 3 litres (about 100 fl oz).");
    const s = clean(state);
    if (total(s, day) + amount > MAX_DAY_ML) throw Error("That would be more than 20 litres in one day. Check the amount.");
    const list = (s.days[day] || []).filter(r => r.id !== id);
    s.days = {...s.days, [day]:[...list, {id:String(id), ml:amount, at}]};
    return prune(s, day);
  }
  function undoLast(state, day) {
    const s = clean(state), list = s.days[day] || [];
    if (!list.length) return {state:s, removed:null};
    const removed = list[list.length - 1];
    const days = {...s.days};
    if (list.length === 1) delete days[day]; else days[day] = list.slice(0, -1);
    return {state:{...s, days}, removed};
  }
  // Correct the amount of the day's newest entry, keeping its id and time. Same limits as add.
  function changeLast(state, day, ml) {
    const s = clean(state), list = s.days[day] || [];
    if (!list.length) return {state:s, before:null};
    const amount = Math.round(ml);
    if (!okMl(amount, MAX_ENTRY_ML)) throw Error("Enter an amount up to 3 litres (about 100 fl oz).");
    const before = list[list.length - 1];
    if (total(s, day) - before.ml + amount > MAX_DAY_ML) throw Error("That would be more than 20 litres in one day. Check the amount.");
    return {state:{...s, days:{...s.days, [day]:[...list.slice(0, -1), {...before, ml:amount}]}}, before};
  }
  function setTarget(state, ml) {
    const s = clean(state);
    if (ml == null) return {...s, targetMl:null};
    if (!okMl(ml, 10000) || ml < 250) throw Error("Choose a daily target between 250 ml and 10 litres.");
    return {...s, targetMl:Math.round(ml)};
  }
  function setBottles(state, list) {
    const s = clean(state);
    const bottles = (list || []).map(Number).filter(ml => okMl(ml, MAX_ENTRY_ML)).map(Math.round);
    return {...s, bottles:bottles.length ? [...new Set(bottles)].slice(0, 4) : null};
  }
  function prune(s, today) {
    const oldest = new Date(Date.parse(today + "T00:00:00Z") - KEEP_DAYS * 86400e3).toISOString().slice(0, 10);
    const days = {};
    for (const [d, list] of Object.entries(s.days)) if (d >= oldest) days[d] = list;
    return {...s, days};
  }
  // The last n days ending today, oldest first, for a small history chart.
  function history(state, today, n = 7) {
    const s = clean(state), out = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(Date.parse(today + "T00:00:00Z") - i * 86400e3).toISOString().slice(0, 10);
      out.push({day:d, ml:total(s, d)});
    }
    return out;
  }
  // Display in the person's units: fl oz for pounds, ml for kilograms.
  function fmt(ml, metric) {
    if (metric) return ml >= 1000 ? `${(Math.round(ml / 100) / 10).toLocaleString()} L` : `${Math.round(ml)} ml`;
    return `${Math.round(ml / ML_PER_FLOZ)} fl oz`;
  }
  const toMl = (value, metric) => metric ? value : value * ML_PER_FLOZ;
  // Merge a backup into this device: entries by id, the device's own target and bottles stay if set.
  function merge(local, backup) {
    const a = clean(local), b = clean(backup), days = {...a.days};
    for (const [d, list] of Object.entries(b.days)) {
      const ids = new Set((days[d] || []).map(r => r.id));
      const extra = list.filter(r => !ids.has(r.id));
      if (extra.length) days[d] = [...(days[d] || []), ...extra].sort((x, y) => x.at - y.at);
    }
    return {v:1, targetMl:a.targetMl ?? b.targetMl, bottles:a.bottles ?? b.bottles, days};
  }

  const api = {clean, total, targetOf, bottlesOf, add, undoLast, changeLast, setTarget, setBottles, history, fmt, toMl, merge,
    ML_PER_FLOZ, DEFAULT_TARGET_ML, DEFAULT_BOTTLES_ML};
  if (typeof module === "object" && module.exports) module.exports = api; else root.RWHydration = api;
})(typeof window === "undefined" ? globalThis : window);
