// BeyondRep Persistent Coach Memory Client (local IndexedDB + account-scoped server sync).
// Works seamlessly offline and across devices, tabs, app restarts, voice & typed Coach,
// and account login/logout boundaries.
(function (root) {
  "use strict";

  const KV_MEMORIES = "coachMemoryV2";
  const KV_CONVS = "coachConversationsV2";
  const KV_ACTIVE_ID = "coachActiveConvId";
  const KV_META = "coachMemoryMeta";
  const KV_LEGACY_QUEUE = "coachMemorySyncQueue";

  const Engine = () => root.RWMemoryEngine;
  const DB = () => root.RWDB;
  const hasFetch = () => typeof root.fetch === "function";

  let state = {
    initialized: false,
    ownerScope: "local", // "local" or "acct:<id>" or "device"
    account: null,
    authKind: "none",
    serverEnabled: false,
    memories: [],
    conversations: [],
    activeConversationId: null,
    lastSyncAt: 0,
    syncError: null,
    meta: { memoryRevision: 0, conversationRevision: 0 },
  };

  let bc = null;
  try {
    if (typeof BroadcastChannel === "function") {
      bc = new BroadcastChannel("beyondrep-coach-memory");
      bc.onmessage = () => { loadLocal().catch(() => {}); };
    }
  } catch {}
  const notifyTabs = () => { try { bc?.postMessage({ at: Date.now() }); } catch {} };

  const newConvId = () => "conv_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const newOpId = () => "op_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

  async function kvGet(k, fallback) {
    try {
      const db = DB();
      if (!db?.get) return fallback;
      const v = await db.get("kv", k);
      return v === undefined ? fallback : v;
    } catch {
      return fallback;
    }
  }

  async function kvPut(k, v) {
    try {
      const db = DB();
      if (!db?.put) return;
      await db.put("kv", k, v);
    } catch {}
  }

  async function loadLocal() {
    const [memories, conversations, activeId, meta] = await Promise.all([
      kvGet(KV_MEMORIES, []),
      kvGet(KV_CONVS, []),
      kvGet(KV_ACTIVE_ID, null),
      kvGet(KV_META, null),
    ]);
    state.memories = Engine()?.normalizeMemories ? Engine().normalizeMemories(memories) : (Array.isArray(memories) ? memories : []);
    state.conversations = Array.isArray(conversations) ? conversations.filter(c => c && !c.deleted) : [];
    state.activeConversationId = typeof activeId === "string" && activeId ? activeId : newConvId();
    if (meta && typeof meta === "object") {
      state.ownerScope = meta.ownerScope || state.ownerScope;
      state.account = meta.account || state.account;
      state.lastSyncAt = Number(meta.lastSyncAt) || 0;
      if (meta.meta) state.meta = meta.meta;
    }
    return state;
  }

  async function saveLocal() {
    await Promise.all([
      kvPut(KV_MEMORIES, state.memories),
      kvPut(KV_CONVS, state.conversations),
      kvPut(KV_ACTIVE_ID, state.activeConversationId),
      kvPut(KV_META, {
        ownerScope: state.ownerScope,
        account: state.account,
        lastSyncAt: state.lastSyncAt,
        meta: state.meta,
      }),
    ]);
    notifyTabs();
  }

  async function api(path, options = {}) {
    if (!hasFetch()) return { ok: false, offline: true };
    const headers = { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) };
    try {
      const res = await root.fetch(path, {
        method: options.method || "GET",
        headers,
        credentials: "same-origin",
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      });
      const json = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data: json };
    } catch {
      return { ok: false, offline: true };
    }
  }

  function mergeById(localList, remoteList, key = "id", timeField = "updated") {
    const map = new Map();
    for (const item of localList || []) {
      if (item && item[key]) map.set(item[key], item);
    }
    for (const item of remoteList || []) {
      if (!item || !item[key]) continue;
      if (item.deleted) {
        map.delete(item[key]);
        continue;
      }
      const prev = map.get(item[key]);
      if (!prev || (Number(item[timeField]) || 0) >= (Number(prev[timeField]) || 0)) {
        map.set(item[key], item);
      }
    }
    return [...map.values()].sort((a, b) => (Number(b[timeField]) || 0) - (Number(a[timeField]) || 0));
  }

  async function hydrate({ forceServer = false } = {}) {
    await loadLocal();
    state.initialized = true;
    if (!hasFetch()) return state;
    const sess = await api("/api/coach-memory/session");
    if (!sess.ok || !sess.data?.enabled) {
      state.serverEnabled = false;
      return state;
    }
    state.serverEnabled = true;
    state.authKind = sess.data.authKind || "none";
    const remoteOwner = sess.data.signedIn && sess.data.account?.id
      ? `acct:${sess.data.account.id}`
      : sess.data.authKind === "device"
        ? "device"
        : "local";

    // Strict account isolation: if the signed-in account changed, wipe the previous account's local cache!
    if (state.ownerScope !== "local" && remoteOwner !== "local" && state.ownerScope !== remoteOwner) {
      state.memories = [];
      state.conversations = [];
      state.activeConversationId = newConvId();
      await saveLocal();
    }
    state.ownerScope = remoteOwner;
    state.account = sess.data.account || null;

    if (remoteOwner !== "local" && (forceServer || state.memories.length === 0 || state.conversations.length === 0 || (sess.data.meta?.memoryRevision || 0) > (state.meta?.memoryRevision || 0) || (sess.data.meta?.conversationRevision || 0) > (state.meta?.conversationRevision || 0))) {
      await syncNow();
    } else {
      await saveLocal();
    }
    return state;
  }

  async function syncNow() {
    if (!hasFetch()) return { ok: false, offline: true };
    const snap = await api("/api/coach-memory/snapshot?includeSuperseded=1");
    if (!snap.ok) {
      state.syncError = snap.offline ? "Offline — saved on this device." : (snap.data?.error || "Sync unavailable.");
      return { ok: false, error: state.syncError };
    }
    state.syncError = null;
    state.serverEnabled = true;
    state.authKind = snap.data.authKind || state.authKind;
    state.account = snap.data.account || state.account;
    state.meta = snap.data.meta || state.meta;
    state.memories = Engine()?.normalizeMemories
      ? Engine().normalizeMemories(mergeById([], snap.data.memories, "id", "updated"))
      : mergeById([], snap.data.memories, "id", "updated");
    state.conversations = mergeById([], snap.data.conversations, "id", "updatedAt");
    if (snap.data.activeChat?.conversationId) {
      state.activeConversationId = snap.data.activeChat.conversationId;
    }
    state.lastSyncAt = Date.now();
    await saveLocal();
    return {
      ok: true,
      memories: state.memories,
      conversations: state.conversations,
      activeChat: snap.data.activeChat || null,
    };
  }

  async function register({ email, password, displayName }) {
    const res = await api("/api/coach-memory/auth/register", {
      method: "POST",
      body: { email, password, displayName },
    });
    if (!res.ok) return { ok: false, error: res.data?.error || "Could not create account." };
    // Push existing local notes/summaries up to the brand new account so nothing is lost on first signup!
    const localMems = [...state.memories];
    const localConvs = [...state.conversations];
    state.ownerScope = `acct:${res.data.account.id}`;
    state.account = res.data.account;
    state.authKind = "account";
    for (const m of localMems.filter(x => x.status === "active")) {
      await api("/api/coach-memory/memories", { method: "POST", body: { ...m, operationId: newOpId() } });
    }
    for (const c of localConvs.slice(0, 20)) {
      await api("/api/coach-memory/conversations/summarize", { method: "POST", body: { ...c, operationId: newOpId() } });
    }
    await syncNow();
    return { ok: true, account: state.account };
  }

  async function login({ email, password }) {
    const res = await api("/api/coach-memory/auth/login", {
      method: "POST",
      body: { email, password },
    });
    if (!res.ok) return { ok: false, error: res.data?.error || "Invalid email or password." };
    // Isolate immediately: clear any prior user's cached local memories & chat before hydrating the signed-in account.
    state.memories = [];
    state.conversations = [];
    state.activeConversationId = newConvId();
    state.ownerScope = `acct:${res.data.account.id}`;
    state.account = res.data.account;
    state.authKind = "account";
    state.meta = { memoryRevision: 0, conversationRevision: 0 };
    await saveLocal();
    const synced = await syncNow();
    return { ok: true, account: state.account, activeChat: synced.activeChat || null };
  }

  async function logout() {
    await api("/api/coach-memory/auth/logout", { method: "POST" });
    // Strict account isolation: wipe account-scoped cached memories, conversations, and active thread on sign-out!
    state.memories = [];
    state.conversations = [];
    state.activeConversationId = newConvId();
    state.ownerScope = "local";
    state.account = null;
    state.authKind = "none";
    state.lastSyncAt = 0;
    state.meta = { memoryRevision: 0, conversationRevision: 0 };
    await saveLocal();
    return { ok: true };
  }

  function isAuthenticated() {
    return state.ownerScope !== "local" && state.serverEnabled;
  }

  async function addMemory(input) {
    if (!state.initialized) await loadLocal();
    const eng = Engine();
    if (!eng) return { ok: false, reason: "missing_engine" };
    const localRes = eng.upsertMemory(state.memories, input, Date.now());
    if (!localRes.ok) return localRes;
    state.memories = localRes.list;
    await saveLocal();

    if (isAuthenticated()) {
      const remote = await api("/api/coach-memory/memories", {
        method: "POST",
        body: { ...input, id: localRes.entry.id, operationId: newOpId() },
      });
      if (remote.ok && remote.data?.entry) {
        state.memories = mergeById(state.memories, [remote.data.entry], "id", "updated");
        if (remote.data.revision) state.meta.memoryRevision = Math.max(state.meta.memoryRevision || 0, remote.data.revision);
        await saveLocal();
      }
    }
    return localRes;
  }

  async function updateMemory(id, changes) {
    if (!state.initialized) await loadLocal();
    const idx = state.memories.findIndex(e => e.id === id);
    if (idx < 0) return { ok: false, reason: "missing" };
    const eng = Engine();
    const nextEntry = eng
      ? eng.normalizeMemory({
          ...state.memories[idx],
          ...changes,
          ...(changes.until === null ? { until: undefined, scope: "permanent" } : changes.until ? { scope: "temporary" } : {}),
          updated: Date.now(),
        })
      : { ...state.memories[idx], ...changes, updated: Date.now() };
    if (!nextEntry) return { ok: false, reason: "invalid" };
    if (nextEntry.scope === "permanent") delete nextEntry.until;
    state.memories = state.memories.map((e, i) => (i === idx ? nextEntry : e));
    await saveLocal();

    if (isAuthenticated()) {
      const remote = await api(`/api/coach-memory/memories/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { ...changes, operationId: newOpId() },
      });
      if (remote.ok && remote.data?.entry) {
        state.memories = state.memories.map(e => (e.id === id ? remote.data.entry : e));
        await saveLocal();
      }
    }
    return { ok: true, entry: nextEntry };
  }

  async function deleteMemory(id) {
    if (!state.initialized) await loadLocal();
    state.memories = state.memories.filter(e => e.id !== id);
    await saveLocal();
    if (isAuthenticated()) {
      await api(`/api/coach-memory/memories/${encodeURIComponent(id)}`, { method: "DELETE" });
    }
    return { ok: true };
  }

  async function deleteConversation(id) {
    if (!state.initialized) await loadLocal();
    state.conversations = state.conversations.filter(c => c.id !== id);
    await saveLocal();
    if (isAuthenticated()) {
      await api(`/api/coach-memory/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
    }
    return { ok: true };
  }

  async function wipeAll() {
    state.memories = [];
    state.conversations = [];
    state.activeConversationId = newConvId();
    state.meta = { memoryRevision: 0, conversationRevision: 0 };
    await saveLocal();
    if (isAuthenticated()) {
      await api("/api/coach-memory/wipe", { method: "POST" });
    }
    return { ok: true };
  }

  // Record voice or text turns, extract durable memories, and keep a rolling summary.
  async function recordTurns(messages, { channel = "text", changes = [], autoExtract = true } = {}) {
    if (!state.initialized) await loadLocal();
    const list = (Array.isArray(messages) ? messages : [messages])
      .filter(m => m && typeof m.content === "string" && m.content.trim() && m.local !== true && ["user", "assistant"].includes(m.role))
      .map(m => ({
        id: m.id || m.mid || ("msg_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)),
        role: m.role,
        content: m.content.trim().slice(0, 4000),
        channel: m.channel === "voice" || channel === "voice" ? "voice" : "text",
        at: Number(m.at) || Date.now(),
      }));
    if (!list.length) return { extracted: [], summary: null };

    const convId = state.activeConversationId || (state.activeConversationId = newConvId());
    const eng = Engine();
    const extracted = [];

    if (autoExtract && eng?.extractMemoryCandidates) {
      for (const m of list) {
        if (m.role !== "user") continue;
        const cands = eng.extractMemoryCandidates(m.content, { channel: m.channel });
        for (const c of cands) {
          const r = eng.upsertMemory(state.memories, c, Date.now());
          if (r.ok) {
            state.memories = r.list;
            extracted.push(r.entry);
          }
        }
      }
    }

    // Update rolling local summary for this conversation so closing/restarting never loses context!
    let summary = null;
    if (eng?.summarizeConversation) {
      const existing = state.conversations.find(c => c.id === convId) || null;
      const mergedChanges = Array.isArray(changes) ? changes : [];
      summary = eng.summarizeConversation(list, {
        id: convId,
        startedAt: existing?.startedAt || list[0].at,
        updatedAt: Date.now(),
        channels: [...(existing?.channels || []), channel],
        existingSummary: existing,
        changes: mergedChanges,
      });
      if (summary) {
        state.conversations = mergeById(state.conversations, [summary], "id", "updatedAt").slice(0, 100);
      }
    }
    await saveLocal();

    if (isAuthenticated()) {
      const remote = await api("/api/coach-memory/conversations/messages", {
        method: "POST",
        body: { conversationId: convId, channel, messages: list, autoExtract, changes },
      });
      if (remote.ok) {
        if (remote.data?.summary) {
          state.conversations = mergeById(state.conversations, [remote.data.summary], "id", "updatedAt").slice(0, 100);
        }
        if (Array.isArray(remote.data?.extracted) && remote.data.extracted.length) {
          state.memories = mergeById(state.memories, remote.data.extracted, "id", "updated");
        }
        if (remote.data?.meta) state.meta = remote.data.meta;
        await saveLocal();
      }
    }
    return { extracted, summary, conversationId: convId };
  }

  // Archive & summarize the current conversation before clearing the chat screen!
  async function startNewChat(currentMessages = [], { changes = [] } = {}) {
    if (!state.initialized) await loadLocal();
    const prevId = state.activeConversationId || newConvId();
    const eng = Engine();
    const valid = (Array.isArray(currentMessages) ? currentMessages : [])
      .filter(m => m && typeof m.content === "string" && m.content.trim() && m.local !== true);
    let archived = null;

    if (valid.length && eng?.summarizeConversation) {
      archived = eng.summarizeConversation(valid, {
        id: prevId,
        changes,
        existingSummary: state.conversations.find(c => c.id === prevId) || null,
      });
      if (archived) {
        state.conversations = mergeById(state.conversations, [archived], "id", "updatedAt").slice(0, 100);
      }
    }

    const nextId = newConvId();
    state.activeConversationId = nextId;
    await saveLocal();

    if (isAuthenticated()) {
      const remote = await api("/api/coach-memory/conversations/new", {
        method: "POST",
        body: {
          previousConversationId: prevId,
          messages: valid.slice(-120).map(m => ({
            id: m.id || m.mid,
            role: m.role,
            content: m.content,
            channel: m.channel === "voice" ? "voice" : "text",
            local: m.local === true,
            at: m.at || Date.now(),
          })),
          changes,
        },
      });
      if (remote.ok && remote.data?.conversationId) {
        state.activeConversationId = remote.data.conversationId;
        if (remote.data.archived) {
          state.conversations = mergeById(state.conversations, [remote.data.archived], "id", "updatedAt").slice(0, 100);
        }
        await saveLocal();
      }
    }
    return { conversationId: state.activeConversationId, archived };
  }

  // Merge legacy S.coachMemory notes with persistent engine memories without duplicates.
  function combinedMemories(legacyNotes = []) {
    const eng = Engine();
    if (!eng) return Array.isArray(legacyNotes) ? legacyNotes : [];
    const base = eng.normalizeMemories(state.memories);
    let merged = base;
    for (const n of Array.isArray(legacyNotes) ? legacyNotes : []) {
      if (!n || !n.text) continue;
      if (merged.some(e => e.id === n.id || eng.normalizeText(e.text) === eng.normalizeText(n.text))) continue;
      const r = eng.upsertMemory(merged, { ...n, source: n.source || "you", channel: "ui" }, n.updated || n.created || Date.now());
      if (r.ok) merged = r.list;
    }
    return merged;
  }

  function buildPromptBlock(question = "", activeWorkoutText = "", legacyNotes = []) {
    const eng = Engine();
    if (!eng) return "";
    return eng.buildPromptBlock({
      memories: combinedMemories(legacyNotes),
      conversations: state.conversations,
      query: question,
      activeWorkoutText,
    });
  }

  function retrieve(question = "", activeWorkoutText = "", legacyNotes = []) {
    const eng = Engine();
    if (!eng) return { memories: [], conversations: [], pending: [], isRecall: false };
    return eng.retrieveContext({
      memories: combinedMemories(legacyNotes),
      conversations: state.conversations,
      query: question,
      activeWorkoutText,
    });
  }

  const apiObj = Object.freeze({
    getState: () => ({ ...state, memories: [...state.memories], conversations: [...state.conversations] }),
    hydrate,
    loadLocal,
    syncNow,
    register,
    login,
    logout,
    isAuthenticated,
    addMemory,
    updateMemory,
    deleteMemory,
    deleteConversation,
    wipeAll,
    recordTurns,
    startNewChat,
    combinedMemories,
    buildPromptBlock,
    retrieve,
  });

  if (typeof module !== "undefined" && module.exports) module.exports = apiObj;
  else root.RWMemoryClient = apiObj;
})(typeof window !== "undefined" ? window : globalThis);
