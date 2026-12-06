/* Repwright local database (IndexedDB). Every write is awaited so a set is on disk the moment it's entered. */
window.RWDB = (() => {
  const NAME = "repwright", VER = 1;
  const STORES = ["kv", "programs", "sessions", "meals", "clips"];
  let dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(NAME, VER);
      r.onupgradeneeded = () => { const d = r.result; for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode); const s = t.objectStore(store); let out;
      Promise.resolve(fn(s)).then(v => { out = v; });
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  }
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return {
    get: (store, key) => tx(store, "readonly", s => req(s.get(key))),
    put: (store, key, val) => tx(store, "readwrite", s => { s.put(val, key); }),
    del: (store, key) => tx(store, "readwrite", s => { s.delete(key); }),
    all: (store) => tx(store, "readonly", async s => { const keys = await req(s.getAllKeys()); const vals = await req(s.getAll()); return keys.map((k, i) => [k, vals[i]]); }),
    clear: (store) => tx(store, "readwrite", s => { s.clear(); }),
    wipe: async () => { for (const s of STORES) await tx(s, "readwrite", st => { st.clear(); }); }
  };
})();
