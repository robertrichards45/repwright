// Cloud backup: private copies of the Settings backup in the person's own account. Off until they turn it on, on each
// device. It adds copies; it never changes or removes anything on this device. Restoring uses the same review as a file.
(function (root) {
  "use strict";
  const KEY = "cloudBackup", URL_BASE = "/api/cloud-backup", DAY = 864e5;
  let deps = null, timer = 0, busy = null;
  // Counts the person's own on, off and delete choices. Anything that started before the latest choice (a refresh that had
  // already read "on", an upload) must not put the old state back or send a copy after it.
  let choice = 0, removing = false;
  let state = {loaded:false, enabled:false, signedIn:false, scope:null, backups:[], on:false, at:0, sessions:0, print:"", error:""};
  const get = () => ({...state, backups:[...state.backups], busy:!!busy});
  const scopeNow = () => { const m = root.RWMemoryClient?.getState?.(); return m?.account && m.ownerScope?.startsWith("acct:") ? m.ownerScope : null; };
  const changed = () => { try { deps?.changed?.(); } catch {} };
  const deviceName = () => { const ua = root.navigator?.userAgent || ""; return /iPhone/i.test(ua) ? "iPhone" : /iPad/i.test(ua) ? "iPad" : /Android/i.test(ua) ? "Android" : /Windows/i.test(ua) ? "Windows PC" : /Mac/i.test(ua) ? "Mac" : "Browser"; };

  async function call(path = "", options = {}) {
    const scope = scopeNow();
    const r = await root.fetch(URL_BASE + path, {credentials:"same-origin", cache:"no-store", ...options,
      headers:{...(scope ? {"x-rw-memory-scope":scope} : {}), ...(options.body ? {"content-type":"application/json"} : {})},
      ...(root.AbortSignal?.timeout ? {signal:root.AbortSignal.timeout(60000)} : {})});
    const data = await r.json().catch(() => null);
    if (!r.ok || !data) throw Object.assign(new Error(data?.error || "Cloud backup didn’t answer. Try again later."), {status:r.status});
    return data;
  }
  // The choice belongs to one account on this device: signing in to another account starts off again.
  async function loadChoice() {
    const scope = scopeNow(), before = choice, saved = await root.RWDB.get("kv", "cloudBackup");
    if (before !== choice && state.scope === scope) return;
    const mine = scope && saved?.scope === scope ? saved : null;
    state = {...state, scope, on:mine?.on === true, at:mine?.at || 0, sessions:mine?.sessions || 0, print:mine?.print || ""};
  }
  const saveChoice = () => root.RWDB.put("kv", KEY, {scope:state.scope, on:state.on, at:state.at, sessions:state.sessions, print:state.print});

  // Asks only a server that already said it has accounts, so an accountless or offline app sends nothing extra.
  async function refresh() {
    await loadChoice();
    if (!root.RWMemoryClient?.getState?.().serverEnabled && !state.on) return get();
    const before = choice;
    try {
      const data = await call();
      if (before !== choice) return get();
      state = {...state, loaded:true, enabled:data.enabled === true, signedIn:data.signedIn === true && !!scopeNow(), backups:data.backups || [], error:""};
    } catch (e) { state = {...state, loaded:true, signedIn:!!scopeNow(), error:root.navigator?.onLine === false ? "You’re offline." : e.message}; }
    changed();
    return get();
  }
  // Content fingerprint without the export time, so an unchanged history isn't uploaded again.
  async function printOf(backup) {
    const {integrity, exported, ...rest} = backup;
    return (await root.RWBackupIntegrity.add(rest)).integrity.value;
  }
  async function run({force = false} = {}) {
    const scope = scopeNow(), before = choice;
    if (!scope || !state.on || removing || state.scope !== scope) return {ok:false, reason:"off"};
    try {
      const backup = await deps.build();
      if (!backup.integrity) throw new Error("This device can’t verify a backup. Save it to Files instead.");
      const print = await printOf(backup);
      if (!force && print === state.print) { state.error = ""; return {ok:true, unchanged:true}; }
      if (!backup.sessions.length && !backup.programs.length) { if (force) throw new Error("There’s nothing to back up yet."); return {ok:true, unchanged:true}; }
      if (scopeNow() !== scope) return {ok:false, reason:"account"};
      if (before !== choice || removing) return {ok:false, reason:"off"};
      const data = await call("", {method:"POST", body:JSON.stringify({backup, device:deviceName()})});
      if (scopeNow() !== scope) return {ok:false, reason:"account"};
      state = {...state, backups:data.backups || [], at:data.saved.at, sessions:data.saved.sessions, print, error:""};
      await saveChoice();
      return {ok:true};
    } catch (e) {
      state.error = root.navigator?.onLine === false ? "Waiting for a connection." : e.message;
      return {ok:false, error:state.error};
    }
  }
  function backupNow(options) {
    if (busy) return busy;
    busy = run(options).finally(() => { busy = null; changed(); });
    changed();
    return busy;
  }
  async function turnOn() { await loadChoice(); if (!state.scope) return {ok:false, error:"Sign in first."}; choice++; state.on = true; await saveChoice(); return backupNow({force:true}); }
  async function turnOff() { clearTimeout(timer); choice++; state.on = false; await saveChoice(); changed(); }
  async function removeAll() {
    removing = true;
    try {
      if (busy) await busy;
      clearTimeout(timer);
      await call("", {method:"DELETE"});
    } finally { removing = false; }
    choice++;
    state = {...state, on:false, backups:[], at:0, sessions:0, print:"", error:""};
    await saveChoice(); changed();
  }
  // Soon after a finished workout, and never while one is running: a backup must not compete with logging.
  function schedule(ms = 8000) {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        if (state.scope !== scopeNow() || !state.loaded) await loadChoice();
        if (!state.on || deps.workoutOpen()) return;
        await backupNow();
      } catch {}
    }, ms);
  }
  // Catches a workout finished offline and other changes: when the app returns or reconnects, at most once an hour.
  let checked = 0;
  function wake() { if (Date.now() - checked < DAY / 24 && !state.error) return; checked = Date.now(); schedule(5000); }

  const api = {
    get, refresh, backupNow, turnOn, turnOff, removeAll, schedule, wake,
    read:id => call("/" + encodeURIComponent(id)),
    install(options) {
      deps = options;
      root.addEventListener("online", wake);
      root.document?.addEventListener("visibilitychange", () => { if (!root.document.hidden) wake(); });
      root.addEventListener("rw-coach-memory-scope", () => { clearTimeout(timer); if (!scopeNow()) { state = {...state, signedIn:false, scope:null, backups:[], on:false, at:0, sessions:0, print:"", error:""}; changed(); return; }
        void refresh().then(() => { if (state.on) wake(); }).catch(() => {}); });
    },
  };
  root.RWCloudBackup = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof window === "undefined" ? globalThis : window);
