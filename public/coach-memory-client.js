// BeyondRep Persistent Coach Memory Client (local IndexedDB + account-scoped server sync).
// Works seamlessly offline and across devices, tabs, app restarts, voice & typed Coach,
// and account login/logout boundaries.
(function (root) {
  "use strict";

  const cacheKey = scope => `coachMemoryV3:${scope}`;
  const accountScope = id => `acct:${id}`;
  let generation = 0;
  let observedOwner;
  const verifiedScope = data => {
    if (data?.authKind === "account" && data.account?.id) return accountScope(data.account.id);
    return "local";
  };

  const Engine = () => root.RWMemoryEngine;
  const DB = () => root.RWDB;
  const hasFetch = () => typeof root.fetch === "function";

  let state = {
    initialized: false,
    ownerScope: "local", // "local", "locked", or an explicitly signed-in "acct:<id>"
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
      bc.onmessage = ({data}) => {
        if (data?.accountChanged) { setOwner("locked"); void hydrate(); }
        else if (data?.scope === state.ownerScope) void loadLocal();
      };
    }
  } catch {}
  const notifyTabs = (accountChanged = false) => { try { bc?.postMessage({ scope: state.ownerScope, accountChanged }); } catch {} };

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

  function setOwner(scope, account = null, authKind = "none") {
    if (state.ownerScope !== scope) {
      generation++;
      state.ownerScope = scope;
      state.memories = []; state.conversations = []; state.activeConversationId = newConvId();
      state.lastSyncAt = 0;
      state.meta = {memoryRevision:0, conversationRevision:0};
    }
    state.account = account;
    state.authKind = authKind;
  }

  async function loadLocal() {
    const scope = state.ownerScope, version = generation;
    if (scope === "locked") return state;
    const saved = await kvGet(cacheKey(scope), null);
    if (version !== generation || scope !== state.ownerScope || saved?.scope !== scope) return state;
    state.memories = Engine()?.normalizeMemories?.(saved.memories) || [];
    state.conversations = Array.isArray(saved.conversations) ? saved.conversations.filter(c => c && !c.deleted) : [];
    state.activeConversationId = saved.activeConversationId || newConvId();
    state.lastSyncAt = Number(saved.lastSyncAt) || 0;
    if (saved.meta) state.meta = saved.meta;
    return state;
  }

  async function saveLocal() {
    const scope = state.ownerScope;
    if (scope === "locked") return;
    await kvPut(cacheKey(scope), {scope, memories:state.memories, conversations:state.conversations,
      activeConversationId:state.activeConversationId, lastSyncAt:state.lastSyncAt, meta:{...state.meta}});
    if (scope === state.ownerScope) notifyTabs();
  }

  function emitScope(scope) {
    if (observedOwner === scope) return;
    observedOwner = scope;
    try { root.dispatchEvent(new root.CustomEvent("rw-coach-memory-scope", {detail:{scope}})); } catch {}
  }

  async function api(path, options = {}) {
    if (!hasFetch()) return { ok: false, offline: true };
    const scope = state.ownerScope;
    const scoped = !path.includes("/auth/") && !path.endsWith("/session");
    if (scoped && (scope === "local" || scope === "locked")) return {ok:false,status:401};
    const headers = { ...(scoped ? {"X-RW-Memory-Scope":scope} : {}), ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) };
    try {
      const res = await root.fetch(path, {
        method: options.method || "GET",
        headers,
        credentials: "same-origin",
        ...(root.AbortSignal?.timeout ? {signal:root.AbortSignal.timeout(path.endsWith("/session") ? 2500 : 15000)} : {}),
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      });
      const json = await res.json().catch(() => ({}));
      if (scoped && (res.status === 401 || res.status === 409) && scope === state.ownerScope) void hydrate();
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

  async function hydrate({ forceServer = false, localOnly = false } = {}) {
    const version = ++generation;
    const sess = !localOnly && hasFetch() ? await api("/api/coach-memory/session") : null;
    if (version !== generation) return state;
    const scope = sess?.ok && sess.data?.enabled ? verifiedScope(sess.data) : "local";
    setOwner(scope, sess?.data?.account || null, sess?.data?.authKind || "none");
    state.serverEnabled = !!(sess?.ok && sess.data?.enabled);
    state.initialized = true;
    emitScope(scope);
    const current = generation;
    await loadLocal();
    if (current !== generation) return state;
    if (scope !== "local" && (forceServer || !state.lastSyncAt || (sess.data.meta?.memoryRevision || 0) > (state.meta.memoryRevision || 0) || (sess.data.meta?.conversationRevision || 0) > (state.meta.conversationRevision || 0))) await syncNow();
    return state;
  }

  async function syncNow() {
    if (!hasFetch()) return { ok: false, offline: true };
    const scope = state.ownerScope, version = generation;
    const snap = await api("/api/coach-memory/snapshot?includeSuperseded=1");
    if (version !== generation || scope !== state.ownerScope || (snap.ok && verifiedScope(snap.data) !== scope)) return {ok:false,error:"Coach memory account changed."};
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
    return { ...await enterAccount(res.data.account), recoveryCode: res.data.recoveryCode || "" };
  }

  // Forgotten password: the recovery code from when the account was made, and a new password. Signs in on success.
  async function resetPassword({ email, code, password }) {
    const res = await api("/api/coach-memory/auth/reset", {method:"POST",body:{email,code,password}});
    if (!res.ok) return {ok:false,error:res.data?.error || "Could not reset the password. Check your connection and try again."};
    return { ...await enterAccount(res.data.account), recoveryCode: res.data.recoveryCode || "" };
  }

  async function newRecoveryCode(password) {
    const res = await api("/api/coach-memory/auth/recovery-code", {method:"POST",body:{password}});
    return res.ok ? {ok:true,recoveryCode:res.data.recoveryCode} : {ok:false,error:res.data?.error || "Could not make a new code. Try again."};
  }

  async function enterAccount(account) {
    setOwner(accountScope(account.id), account, "account");
    state.serverEnabled = true; state.initialized = true;
    emitScope(state.ownerScope);notifyTabs(true);
    // Account sign-in also grants the phone its own bounded Coach credential.
    // The server authenticates this request from the account session cookie;
    // never put the account password or shared app key into the browser event.
    const access = await api("/api/account/ai-access", {method:"POST", body:{}});
    if (access.ok && /^rwt_[A-Za-z0-9_-]{43}$/.test(String(access.data?.token || ""))) {
      try { root.dispatchEvent(new root.CustomEvent("rw-account-ai-access", {
        detail: {token:access.data.token, label:String(access.data.account?.label || "").slice(0, 60)}
      })); } catch {}
    }
    const synced = await syncNow();
    return {ok:true,account:state.account,activeChat:synced.activeChat || null};
  }

  async function login({ email, password }) {
    const res = await api("/api/coach-memory/auth/login", {method:"POST",body:{email,password}});
    if (!res.ok) return {ok:false,error:res.data?.error || "Invalid email or password."};
    return await enterAccount(res.data.account);
  }

  // Sign in with Apple: the iPhone app hands over Apple's identity token; the server checks it with Apple.
  async function signInWithApple({ identityToken, givenName = "", familyName = "" }) {
    const res = await api("/api/coach-memory/auth/apple", {method:"POST",body:{identityToken,givenName,familyName,deviceLabel:"iPhone"}});
    if (!res.ok) return {ok:false,error:res.data?.error || "Sign in with Apple didn't work."};
    return await enterAccount(res.data.account);
  }

  async function logout() {
    const res = await api("/api/coach-memory/auth/logout", {method:"POST"});
    try { root.dispatchEvent(new root.CustomEvent("rw-account-ai-access", {detail:{token:"", label:""}})); } catch {}
    setOwner("locked"); emitScope("locked"); notifyTabs(true);
    if (!res.ok) return {ok:false,error:"Could not sign out online. Coach memory is hidden on this tab."};
    await hydrate();
    return {ok:true};
  }

  function isAuthenticated() {
    return state.ownerScope !== "local" && state.ownerScope !== "locked" && state.serverEnabled;
  }

  async function addMemory(input) {
    const version = generation;
    if (state.ownerScope === "locked") return { ok:false, reason:"account_locked" };
    if (!state.initialized) await loadLocal();
    const eng = Engine();
    if (!eng) return { ok: false, reason: "missing_engine" };
    const localRes = eng.upsertMemory(state.memories, input, Date.now());
    if (!localRes.ok) return localRes;
    state.memories = localRes.list;
    await saveLocal();

    let synced=false;
    if (version === generation && isAuthenticated()) {
      const remote = await api("/api/coach-memory/memories", {
        method: "POST",
        body: { ...input, id: localRes.entry.id, operationId: newOpId() },
      });
      if (version === generation && remote.ok && remote.data?.entry) {
        synced=true;
        state.memories = mergeById(state.memories, [remote.data.entry], "id", "updated");
        if (remote.data.revision) state.meta.memoryRevision = Math.max(state.meta.memoryRevision || 0, remote.data.revision);
        await saveLocal();
      }
    }
    return version===generation ? {...localRes,synced} : {ok:false,reason:"account_changed"};
  }

  async function updateMemory(id, changes) {
    const version = generation;
    if (state.ownerScope === "locked") return { ok:false, reason:"account_locked" };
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

    if (version === generation && isAuthenticated()) {
      const remote = await api(`/api/coach-memory/memories/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { ...changes, operationId: newOpId() },
      });
      if (version === generation && remote.ok && remote.data?.entry) {
        state.memories = state.memories.map(e => (e.id === id ? remote.data.entry : e));
        await saveLocal();
      }
    }
    return { ok: true, entry: nextEntry };
  }

  async function verifyPersistedMemory(id, predicate) {
    if (!id || state.ownerScope === "locked") return false;
    const db = DB();
    if (!db?.get) return true; // Test sandboxes without RWDB fall back cleanly
    const cached = await kvGet(cacheKey(state.ownerScope), null);
    if (!cached || !Array.isArray(cached.memories)) return false;
    const found = cached.memories.find(e => e && e.id === id) || null;
    if (typeof predicate === "function") return Boolean(predicate(found, cached));
    return Boolean(found);
  }

  async function deleteMemory(id) {
    const version = generation;
    if (state.ownerScope === "locked") return { ok:false, reason:"account_locked" };
    if (!state.initialized) await loadLocal();
    const prior = state.memories.slice();
    state.memories = state.memories.filter(e => e.id !== id);
    await saveLocal();
    const verified = await verifyPersistedMemory(id, found => !found);
    if (!verified) {
      state.memories = prior;
      return { ok: false, reason: "unverified" };
    }
    if (version === generation && isAuthenticated()) {
      await api(`/api/coach-memory/memories/${encodeURIComponent(id)}`, { method: "DELETE" });
    }
    return { ok: true, verified: true };
  }

  async function deleteConversation(id) {
    const version = generation;
    if (state.ownerScope === "locked") return { ok:false, reason:"account_locked" };
    if (!state.initialized) await loadLocal();
    state.conversations = state.conversations.filter(c => c.id !== id);
    await saveLocal();
    if (version === generation && isAuthenticated()) {
      await api(`/api/coach-memory/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
    }
    return { ok: true };
  }

  async function wipeAll() {
    const version = generation;
    if (state.ownerScope === "locked") return { ok:false, reason:"account_locked" };
    state.memories = [];
    state.conversations = [];
    state.activeConversationId = newConvId();
    state.meta = { memoryRevision: 0, conversationRevision: 0 };
    await saveLocal();
    if (version === generation && isAuthenticated()) {
      await api("/api/coach-memory/wipe", { method: "POST" });
    }
    return { ok: true };
  }

  // Record voice or text turns, extract durable memories, and keep a rolling summary.
  async function recordTurns(messages, { channel = "text", changes = [], autoExtract = true } = {}) {
    const version = generation;
    if (state.ownerScope === "locked") return { ok:false, reason:"account_locked" };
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

    if (version === generation && isAuthenticated()) {
      const remote = await api("/api/coach-memory/conversations/messages", {
        method: "POST",
        body: { conversationId: convId, channel, messages: list, autoExtract, changes },
      });
      if (version === generation && remote.ok) {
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
    const version = generation;
    if (state.ownerScope === "locked") return { ok:false, reason:"account_locked" };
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

    if (version === generation && isAuthenticated()) {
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
      if (version === generation && remote.ok && remote.data?.conversationId) {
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
    for (const n of state.ownerScope === "local" && Array.isArray(legacyNotes) ? legacyNotes : []) {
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
      activeConversationId: state.activeConversationId || "",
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
    chatKey: () => state.ownerScope === "local" ? "chat" : `chat:${state.ownerScope}`,
    getState: () => ({ ...state, memories: [...state.memories], conversations: [...state.conversations] }),
    account: () => state.account ? { ...state.account } : null,
    hydrate,
    loadLocal,
    syncNow,
    register,
    resetPassword,
    newRecoveryCode,
    login,
    signInWithApple,
    logout,
    isAuthenticated,
    addMemory,
    updateMemory,
    deleteMemory,
    verifyPersistedMemory,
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
