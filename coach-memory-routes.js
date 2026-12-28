"use strict";

// HTTP route handler & AI-context enrichment for persistent, account-isolated Coach memory.
// Security invariant: ownerId is ALWAYS derived from verified server session identity,
// NEVER from request body, query parameters, or untrusted headers.

const { COACH_LIMITS } = require("./public/coach-unified-tools");
const Engine = require("./public/coach-memory-engine");

const NO_STORE = { "Cache-Control": "no-store" };
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 8;

function createCoachMemoryRoutes(store, { send, readBody, sameOrigin, allowRate, appleIdentity, clientAddress } = {}) {
  const loginFailures = new Map();
  function loginBlocked(email) {
    if (!email) return false;
    const rec = loginFailures.get(email);
    if (!rec) return false;
    if (Date.now() - rec.firstAt > LOGIN_WINDOW_MS) { loginFailures.delete(email); return false; }
    return rec.count >= LOGIN_MAX_FAILS;
  }
  function noteLoginFailure(email) {
    if (!email) return;
    const now = Date.now(), rec = loginFailures.get(email);
    if (!rec || now - rec.firstAt > LOGIN_WINDOW_MS) {
      if (loginFailures.size >= 1000) loginFailures.delete(loginFailures.keys().next().value);
      loginFailures.set(email, { count: 1, firstAt: now });
    } else {
      rec.count++;
    }
  }
  function isSecureReq(req) {
    return req.headers["x-forwarded-proto"] === "https" ||
      !!process.env.RAILWAY_PUBLIC_DOMAIN ||
      req.socket?.encrypted === true;
  }

  function resolveOwner(req) {
    if (!store?.enabled) return null;
    const acct = store.getSessionAccount(req.headers);
    if (acct) {
      return { owner: acct.owner, account: { id: acct.id, email: acct.email, displayName: acct.displayName }, authKind: "account" };
    }
    // Trusted AI-device access does not consent to storing conversations.
    return null;
  }

  const ownerScope = identity => identity ? `acct:${identity.account.id}` : "local";

  function latestUserMessage(messages) {
    if (!Array.isArray(messages)) return "";
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === "user" && typeof messages[i].content === "string") {
        return messages[i].content;
      }
    }
    return "";
  }

  function enrichCoachBody(req, body, deviceAccess) {
    if (!store?.enabled || !body || body.task !== "coach") return body;
    const identity = resolveOwner(req);
    if (!identity) return body;
    try {
      const query = latestUserMessage(body.messages);
      const { promptBlock } = store.retrieveForPrompt(identity.owner, { query, maxChars: 6000 });
      if (!promptBlock) return body;
      const base = String(body.system || "");
      // Avoid duplicating identical block if client already appended it, while ensuring fresh server authority.
      if (base.includes("Persistent Coach memory (account-scoped")) return body;
      // The memory block always fits; the end of the athlete's data gives way to it, never the rules at the start.
      const merged = base.slice(0, COACH_LIMITS.system - promptBlock.length - 1) + "\n" + promptBlock;
      return { ...body, system: merged };
    } catch {
      return body;
    }
  }

  function enrichLiveContext(req, context, deviceAccess) {
    if (!store?.enabled) return context;
    const identity = resolveOwner(req);
    if (!identity) return context;
    try {
      const base = typeof context === "string" ? context : "";
      if (base.includes("Persistent Coach memory (account-scoped")) return base;
      const { promptBlock } = store.retrieveForPrompt(identity.owner, { query: "current workout and recent decisions", maxChars: 2200 });
      if (!promptBlock) return base;
      return promptBlock + "\n" + base; // the call's setup trims the end to what the voice service accepts
    } catch {
      return context;
    }
  }

  async function handle(req, res, p, url, deviceAccess) {
    if (!p.startsWith("/api/coach-memory")) return false;
    if (!store?.enabled) {
      if(p === "/api/coach-memory/session" && req.method === "GET"){
        send(res,200,{enabled:false,signedIn:false,authKind:"none",ownerScope:"local"},"application/json",NO_STORE);
        return true;
      }
      send(res, 503, { error: "Persistent Coach memory is unavailable on this server." }, "application/json", NO_STORE);
      return true;
    }
    // The server passes a socket-derived address unless the deployment explicitly trusts its edge proxy.
    const ip = typeof clientAddress === "function" ? clientAddress(req) : String(req.socket?.remoteAddress || "unknown");
    if (allowRate && !allowRate(ip)) {
      send(res, 429, { error: "Too many Coach memory requests. Wait a moment." }, "application/json", NO_STORE);
      return true;
    }
    if (req.method !== "GET" && !sameOrigin(req)) {
      send(res, 403, { error: "Cross-site requests are not allowed." }, "application/json", NO_STORE);
      return true;
    }

    const secure = isSecureReq(req);

    // Public session status & auth endpoints
    if (p === "/api/coach-memory/session" && req.method === "GET") {
      const identity = resolveOwner(req);
      const meta = identity ? store.getMeta(identity.owner) : null;
      send(res, 200, {
        enabled: true,
        signedIn: identity?.authKind === "account",
        authKind: identity?.authKind || "none",
        ownerScope: ownerScope(identity),
        account: identity?.account || null,
        meta,
      }, "application/json", NO_STORE);
      return true;
    }

    if (p === "/api/coach-memory/auth/register" && req.method === "POST") {
      const body = await readBody(req, 16000);
      const out = store.registerAccount({
        email: body?.email,
        password: body?.password,
        displayName: body?.displayName,
      });
      if (!out.ok) {
        send(res, 400, { error: out.error }, "application/json", NO_STORE);
        return true;
      }
      const sess = store.createSession(out.account.id, body?.deviceLabel || req.headers["user-agent"] || "Browser");
      send(res, 201, { ok: true, account: out.account, recoveryCode: store.issueRecoveryCode(out.account.id) }, "application/json", {
        ...NO_STORE,
        "Set-Cookie": store.sessionCookieHeader(sess.token, { secure }),
      });
      return true;
    }

    if (p === "/api/coach-memory/auth/login" && req.method === "POST") {
      const body = await readBody(req, 16000);
      const emailKey = String(body?.email || "").trim().toLowerCase();
      if (loginBlocked(emailKey)) {
        send(res, 429, { error: "Too many failed sign-in attempts for this account. Wait a few minutes and try again." }, "application/json", NO_STORE);
        return true;
      }
      const out = store.authenticateAccount({ email: body?.email, password: body?.password });
      if (!out.ok) {
        noteLoginFailure(emailKey);
        send(res, 401, { error: out.error }, "application/json", NO_STORE);
        return true;
      }
      if (emailKey) loginFailures.delete(emailKey);
      const sess = store.createSession(out.account.id, body?.deviceLabel || req.headers["user-agent"] || "Browser");
      send(res, 200, { ok: true, account: out.account }, "application/json", {
        ...NO_STORE,
        "Set-Cookie": store.sessionCookieHeader(sess.token, { secure }),
      });
      return true;
    }

    // Forgotten password. Wrong guesses share the sign-in limit's shape but have their own count per email.
    if (p === "/api/coach-memory/auth/reset" && req.method === "POST") {
      const body = await readBody(req, 16000);
      const emailKey = String(body?.email || "").trim().toLowerCase(), resetKey = emailKey ? `reset:${emailKey}` : "";
      if (loginBlocked(resetKey)) {
        send(res, 429, { error: "Too many tries for this account. Wait 15 minutes and try again." }, "application/json", NO_STORE);
        return true;
      }
      const out = store.resetPasswordWithCode({ email: body?.email, code: body?.code, password: body?.password });
      if (!out.ok) {
        if (!out.invalid) noteLoginFailure(resetKey);
        send(res, out.invalid ? 400 : 401, { error: out.error }, "application/json", NO_STORE);
        return true;
      }
      loginFailures.delete(resetKey); loginFailures.delete(emailKey);
      const sess = store.createSession(out.account.id, body?.deviceLabel || req.headers["user-agent"] || "Browser");
      send(res, 200, { ok: true, account: out.account, recoveryCode: out.recoveryCode }, "application/json", {
        ...NO_STORE,
        "Set-Cookie": store.sessionCookieHeader(sess.token, { secure }),
      });
      return true;
    }

    // Sign in with Apple from the iPhone app: one tap, no password. The identity token is checked against Apple's keys.
    if (p === "/api/coach-memory/auth/apple" && req.method === "POST") {
      if (!appleIdentity) {
        send(res, 503, { error: "Sign in with Apple isn't set up on this server." }, "application/json", NO_STORE);
        return true;
      }
      const body = await readBody(req, 16000);
      const checked = await appleIdentity.verifyToken(body?.identityToken);
      if (!checked.ok) {
        send(res, checked.error === "unavailable" ? 503 : 401,
          { error: checked.error === "unavailable" ? "Couldn't reach Apple. Try again in a moment." : "Sign in with Apple didn't work. Try again." },
          "application/json", NO_STORE);
        return true;
      }
      const name = [body?.givenName, body?.familyName].filter(v => typeof v === "string" && v.trim()).join(" ").slice(0, 60);
      const out = store.accountForApple({ sub: checked.sub, email: checked.email, emailVerified: checked.emailVerified, displayName: name });
      if (!out.ok) {
        send(res, 400, { error: out.error }, "application/json", NO_STORE);
        return true;
      }
      const sess = store.createSession(out.account.id, body?.deviceLabel || "iPhone");
      send(res, out.created ? 201 : 200, { ok: true, account: out.account, created: out.created }, "application/json", {
        ...NO_STORE,
        "Set-Cookie": store.sessionCookieHeader(sess.token, { secure }),
      });
      return true;
    }

    if (p === "/api/coach-memory/auth/logout" && req.method === "POST") {
      store.destroySession(req.headers);
      send(res, 200, { ok: true }, "application/json", {
        ...NO_STORE,
        "Set-Cookie": store.clearSessionCookieHeader({ secure }),
      });
      return true;
    }

    // All remaining routes require a verified server-side identity.
    const identity = resolveOwner(req);
    if (!identity) {
      send(res, 401, { error: "Sign in to access your persistent Coach memory." }, "application/json", NO_STORE);
      return true;
    }
    if (req.headers["x-rw-memory-scope"] && req.headers["x-rw-memory-scope"] !== ownerScope(identity)) {
      send(res, 409, { error: "Coach memory account changed. Refresh before continuing." }, "application/json", NO_STORE);
      return true;
    }
    const owner = identity.owner;

    // A new recovery code needs the password again, so an unlocked phone alone can't be used to take over the account.
    if (p === "/api/coach-memory/auth/recovery-code" && req.method === "POST") {
      const body = await readBody(req, 16000), key = `code:${identity.account.id}`;
      if (loginBlocked(key)) {
        send(res, 429, { error: "Too many tries. Wait 15 minutes and try again." }, "application/json", NO_STORE);
        return true;
      }
      if (!store.authenticateAccount({ email: identity.account.email, password: body?.password }).ok) {
        noteLoginFailure(key);
        send(res, 401, { error: "That password isn't right." }, "application/json", NO_STORE);
        return true;
      }
      loginFailures.delete(key);
      send(res, 200, { ok: true, recoveryCode: store.issueRecoveryCode(identity.account.id) }, "application/json", NO_STORE);
      return true;
    }

    if (p === "/api/coach-memory/snapshot" && req.method === "GET") {
      const includeSuperseded = url.searchParams.get("includeSuperseded") !== "0";
      const snap = store.getSnapshot(owner, { includeSuperseded });
      send(res, 200, { ok: true, authKind: identity.authKind, ownerScope: ownerScope(identity), account: identity.account, ...snap }, "application/json", NO_STORE);
      return true;
    }

    if (p === "/api/coach-memory/retrieve" && req.method === "POST") {
      const body = await readBody(req, 32000);
      const result = store.retrieveForPrompt(owner, {
        query: String(body?.query || "").slice(0, 1000),
        activeWorkoutText: String(body?.activeWorkoutText || "").slice(0, 1000),
        maxChars: Math.max(400, Math.min(4000, Number(body?.maxChars) || Engine.MAX_PROMPT_CHARS)),
      });
      send(res, 200, { ok: true, ...result }, "application/json", NO_STORE);
      return true;
    }

    if (p === "/api/coach-memory/memories" && req.method === "GET") {
      const includeSuperseded = url.searchParams.get("includeSuperseded") === "1";
      const includeDeleted = url.searchParams.get("includeDeleted") === "1";
      const sinceRevision = Number(url.searchParams.get("sinceRevision") || 0);
      const memories = store.listMemories(owner, { includeSuperseded, includeDeleted, sinceRevision });
      send(res, 200, { ok: true, memories, meta: store.getMeta(owner) }, "application/json", NO_STORE);
      return true;
    }

    if (p === "/api/coach-memory/memories" && req.method === "POST") {
      const body = await readBody(req, 32000);
      // Explicitly strip any client-supplied owner/user/account fields — server identity always wins.
      const { owner: _o, ownerId: _oi, userId: _ui, accountId: _ai, operationId, ...input } = body || {};
      const out = store.upsertMemory(owner, input, { operationId });
      send(res, out.ok ? 200 : out.status === "duplicate" ? 200 : 400, out, "application/json", NO_STORE);
      return true;
    }

    const memMatch = /^\/api\/coach-memory\/memories\/([A-Za-z0-9_-]{1,96})$/.exec(p);
    if (memMatch) {
      const memId = memMatch[1];
      if (req.method === "PATCH") {
        const body = await readBody(req, 16000);
        const { owner: _o, ownerId: _oi, userId: _ui, accountId: _ai, operationId, ...changes } = body || {};
        const out = store.updateMemory(owner, memId, changes, { operationId });
        send(res, out.ok ? 200 : out.status === "not_found" ? 404 : 400, out, "application/json", NO_STORE);
        return true;
      }
      if (req.method === "DELETE") {
        const out = store.deleteMemory(owner, memId, { operationId: url.searchParams.get("operationId") || undefined });
        send(res, out.ok ? 200 : 404, out, "application/json", NO_STORE);
        return true;
      }
    }

    if (p === "/api/coach-memory/conversations" && req.method === "GET") {
      const limit = Number(url.searchParams.get("limit") || 30);
      const conversations = store.listConversations(owner, { limit });
      send(res, 200, { ok: true, conversations, meta: store.getMeta(owner) }, "application/json", NO_STORE);
      return true;
    }

    if (p === "/api/coach-memory/conversations/messages" && req.method === "POST") {
      const body = await readBody(req, 128000);
      const convId = typeof body?.conversationId === "string" && /^[A-Za-z0-9_-]{1,96}$/.test(body.conversationId)
        ? body.conversationId
        : "active";
      const channel = body?.channel === "voice" ? "voice" : "text";
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const out = store.appendMessages(owner, convId, messages, { channel });

      // Optionally extract durable facts/preferences/corrections from non-local user messages.
      const extracted = [];
      if (body?.autoExtract === true) {
        for (const m of messages) {
          if (m?.role === "user" && m.local !== true && typeof m.content === "string") {
            const cands = Engine.extractMemoryCandidates(m.content, { channel: m.channel || channel });
            for (const c of cands) {
              const resMem = store.upsertMemory(owner, c);
              if (resMem.ok) extracted.push(resMem.entry);
            }
          }
        }
      }

      // Refresh rolling summary when messages were appended
      let summary = null;
      if (out.inserted > 0 && body?.summarize !== false) {
        const s = store.saveConversationSummary(owner, {
          id: convId,
          channels: [channel],
          changes: Array.isArray(body?.changes) ? body.changes : undefined,
        });
        if (s.ok) summary = s.conversation;
      }
      send(res, 200, { ...out, extracted, summary, meta: store.getMeta(owner) }, "application/json", NO_STORE);
      return true;
    }

    if (p === "/api/coach-memory/conversations/summarize" && req.method === "POST") {
      const body = await readBody(req, 128000);
      const out = store.saveConversationSummary(owner, body || {}, { operationId: body?.operationId });
      send(res, out.ok ? 200 : 400, out, "application/json", NO_STORE);
      return true;
    }

    if (p === "/api/coach-memory/conversations/new" && req.method === "POST") {
      const body = await readBody(req, 128000);
      const out = store.startNewChat(owner, {
        previousConversationId: body?.previousConversationId,
        messages: body?.messages,
        changes: body?.changes,
        channels: body?.channels,
      });
      send(res, 200, out, "application/json", NO_STORE);
      return true;
    }

    const convMatch = /^\/api\/coach-memory\/conversations\/([A-Za-z0-9_-]{1,96})$/.exec(p);
    if (convMatch && req.method === "DELETE") {
      const out = store.deleteConversation(owner, convMatch[1]);
      send(res, out.ok ? 200 : 404, out, "application/json", NO_STORE);
      return true;
    }

    if (p === "/api/coach-memory/wipe" && req.method === "POST") {
      const out = store.wipeOwnerData(owner);
      send(res, 200, out, "application/json", NO_STORE);
      return true;
    }

    send(res, 404, { error: "Not found." }, "application/json", NO_STORE);
    return true;
  }

  function matchesScope(req, deviceAccess) {
    const claimed = req.headers["x-rw-memory-scope"];
    return !claimed || claimed === ownerScope(resolveOwner(req));
  }
  return { handle, resolveOwner, matchesScope, enrichCoachBody, enrichLiveContext };
}

module.exports = { createCoachMemoryRoutes };
