/* BeyondRep Shared Multi-Step Execution, Verification & Automatic Recovery Engine (2026-12-28).
 * Platform-neutral orchestrator shared across Typed Coach (app.js), Live Voice (live-coach.js),
 * and beyondrep_batch so multi-step execution, pause/resume across confirmation cards, stop-on-error,
 * atomic rollback, stale-revision retry, and post-write readback verification behave identically
 * across both voice and text surfaces. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RWCoachMultiStep = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const ERROR_CODES = Object.freeze({
    VALIDATION_ERROR: "VALIDATION_ERROR",
    STALE_CONFLICT: "STALE_CONFLICT",
    STORAGE_UNVERIFIED: "STORAGE_UNVERIFIED",
    TARGET_NOT_FOUND: "TARGET_NOT_FOUND",
    EXECUTION_ERROR: "EXECUTION_ERROR",
    PENDING_REVIEW: "PENDING_REVIEW",
    USER_CANCELLED: "USER_CANCELLED",
    UNSUPPORTED: "UNSUPPORTED",
    CLAIMED_WITHOUT_TOOL: "CLAIMED_WITHOUT_TOOL",
  });

  const RECOVERABLE_CODES = new Set([
    ERROR_CODES.VALIDATION_ERROR,
    ERROR_CODES.STALE_CONFLICT,
    ERROR_CODES.STORAGE_UNVERIFIED,
    ERROR_CODES.TARGET_NOT_FOUND,
    ERROR_CODES.CLAIMED_WITHOUT_TOOL,
  ]);

  let batchSeq = 0;
  function nextBatchId(surface) {
    batchSeq += 1;
    return `${surface || "coach"}-batch-${Date.now()}-${batchSeq}`;
  }

  function inferErrorCode(raw) {
    if (!raw || typeof raw !== "object") return ERROR_CODES.EXECUTION_ERROR;
    if (raw.errorCode && ERROR_CODES[raw.errorCode]) return raw.errorCode;
    if (raw.stale || raw.reason === "stale") return ERROR_CODES.STALE_CONFLICT;
    if (raw.reason === "unverified" || raw.verified === false) return ERROR_CODES.STORAGE_UNVERIFIED;
    if (raw.reason === "validation" || raw.validationError) return ERROR_CODES.VALIDATION_ERROR;
    if (raw.reason === "not_found" || raw.notFound) return ERROR_CODES.TARGET_NOT_FOUND;
    if (raw.reason === "cancelled") return ERROR_CODES.USER_CANCELLED;
    if (raw.reason === "unsupported") return ERROR_CODES.UNSUPPORTED;
    if (raw.pending) return ERROR_CODES.PENDING_REVIEW;
    return raw.ok === false ? ERROR_CODES.EXECUTION_ERROR : null;
  }

  function normalizeToolResult(toolName, raw, meta = {}) {
    const r = raw && typeof raw === "object" ? raw : { ok: false, saved: false, text: String(raw || "Action failed.") };
    const text = String(r.text ?? r.say ?? r.error ?? r.message ?? "").trim();
    const pending = Boolean(r.pending);
    const question = Boolean(r.question || r.needsInput);
    const ok = r.ok !== undefined ? Boolean(r.ok) : (!r.error && !r.stale && r.reason !== "unverified");
    const saved = Boolean(r.saved);
    const verified = r.verified !== undefined ? Boolean(r.verified) : (saved ? r.reason !== "unverified" : false);
    const stale = Boolean(r.stale || r.reason === "stale");
    const errorCode = ok ? (pending ? ERROR_CODES.PENDING_REVIEW : null) : inferErrorCode(r);
    const recoverable = r.recoverable !== undefined ? Boolean(r.recoverable) : Boolean(errorCode && RECOVERABLE_CODES.has(errorCode));
    const out = {
      tool: String(toolName || r.tool || meta.tool || "").replace(/^beyondrep_/, ""),
      ok,
      saved,
      verified,
      pending,
      question,
      awaitingAnswer: Boolean(r.awaitingAnswer || pending || question),
      partial: Boolean(r.partial),
      refused: Boolean(r.refused),
      stale,
      recoverable,
      errorCode,
      hint: r.hint ? String(r.hint).slice(0, 240) : null,
      text,
      say: text,
    };
    if (r.data !== undefined) out.data = r.data;
    if (Array.isArray(r.results)) out.results = r.results;
    if (r.haltedAt !== undefined) out.haltedAt = r.haltedAt;
    if (r.remainingCount !== undefined) out.remainingCount = r.remainingCount;
    if (r.batchId || meta.batchId) out.batchId = r.batchId || meta.batchId;
    if (r.rolledBack) out.rolledBack = true;
    if (r.rollbackErrors && r.rollbackErrors.length) out.rollbackErrors = r.rollbackErrors;
    if (r.undoId) out.undoId = r.undoId;
    if (r.reason) out.reason = r.reason;
    if (typeof r.undo === "function") out.undo = r.undo;
    return out;
  }

  function formatWireEnvelope(rawResult, surface = "voice", maxDataChars = 6000) {
    const n = normalizeToolResult(rawResult?.tool, rawResult);
    const base = {
      say: n.say || n.text || (n.ok ? "Done." : "Could not complete that action."),
      ok: n.ok,
      saved: n.saved,
      verified: n.verified,
      pending: n.pending,
      awaitingAnswer: n.awaitingAnswer,
    };
    if (n.partial) base.partial = true;
    if (n.refused) base.refused = true;
    if (n.stale) base.stale = true;
    if (n.errorCode) base.errorCode = n.errorCode;
    if (n.recoverable) base.recoverable = true;
    if (n.hint) base.hint = n.hint;
    if (n.remainingCount) base.remainingCount = n.remainingCount;
    if (n.haltedAt !== undefined) base.haltedAt = n.haltedAt;
    if (n.batchId) base.batchId = n.batchId;
    if (n.rolledBack) base.rolledBack = true;
    if (Array.isArray(n.results)) {
      base.results = n.results.map(step => ({
        tool: step.tool,
        ok: Boolean(step.ok),
        saved: Boolean(step.saved),
        verified: Boolean(step.verified),
        pending: Boolean(step.pending),
        cancelled: Boolean(step.cancelled),
        errorCode: step.errorCode || null,
        text: String(step.text || "").slice(0, 300),
      }));
    }
    if (n.data !== undefined) {
      try {
        const serialized = JSON.stringify(n.data);
        if (serialized.length <= maxDataChars) {
          base.data = n.data;
        } else {
          base.data = { truncated: true, preview: serialized.slice(0, maxDataChars) };
        }
      } catch {
        // Omit non-serializable data cleanly
      }
    }
    if (surface === "text") {
      base.text = base.say;
    }
    return base;
  }

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  async function withStaleRetry(fn, opts = {}) {
    const maxRetries = Math.max(0, Math.min(3, Number(opts.maxRetries ?? 1)));
    const reload = typeof opts.reload === "function" ? opts.reload : null;
    const delayMs = Math.max(0, Number(opts.delayMs ?? 25));
    let attempt = 0;
    let last = null;
    while (attempt <= maxRetries) {
      try {
        last = await fn(attempt);
      } catch (err) {
        const isStaleErr = Boolean(err && (err.stale || err.reason === "stale" || err.code === "STALE_CONFLICT"));
        if (!isStaleErr || attempt >= maxRetries) throw err;
        if (reload) await reload();
        if (delayMs > 0) await sleep(delayMs);
        attempt += 1;
        continue;
      }
      const isStale = Boolean(last && typeof last === "object" && (last.stale === true || last.reason === "stale" || last.errorCode === ERROR_CODES.STALE_CONFLICT));
      if (!isStale || attempt >= maxRetries) return last;
      if (reload) await reload();
      if (delayMs > 0) await sleep(delayMs);
      attempt += 1;
    }
    return last;
  }

  async function verifyPersistedWithRetry(opts = {}) {
    const write = opts.write;
    const readback = opts.readback;
    const assertMatch = opts.assertMatch;
    const rollback = typeof opts.rollback === "function" ? opts.rollback : null;
    const maxRetries = Math.max(0, Math.min(2, Number(opts.maxRetries ?? 1)));
    const delayMs = Math.max(0, Number(opts.delayMs ?? 35));
    if (typeof write !== "function" || typeof readback !== "function" || typeof assertMatch !== "function") {
      return { ok: false, saved: false, verified: false, reason: "unverified", errorCode: ERROR_CODES.STORAGE_UNVERIFIED, recoverable: false };
    }
    let lastError = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const writeRes = await write(attempt);
        if (writeRes && typeof writeRes === "object" && writeRes.ok === false) {
          if ((writeRes.stale || writeRes.reason === "stale") && attempt < maxRetries && typeof opts.reload === "function") {
            await opts.reload();
            if (delayMs > 0) await sleep(delayMs);
            continue;
          }
          if (rollback) await Promise.resolve(rollback()).catch(() => {});
          return {
            ok: false,
            saved: false,
            verified: false,
            stale: Boolean(writeRes.stale || writeRes.reason === "stale"),
            reason: writeRes.reason || (writeRes.stale ? "stale" : "write_failed"),
            errorCode: (writeRes.stale || writeRes.reason === "stale") ? ERROR_CODES.STALE_CONFLICT : ERROR_CODES.STORAGE_UNVERIFIED,
            recoverable: true,
            writeResult: writeRes,
          };
        }
        const stored = await readback();
        if (assertMatch(stored, writeRes)) {
          return { ok: true, saved: true, verified: true, stored, writeResult: writeRes, attempts: attempt + 1 };
        }
        lastError = "readback_mismatch";
      } catch (err) {
        lastError = err?.message || String(err || "write_error");
      }
      if (attempt < maxRetries && delayMs > 0) await sleep(delayMs);
    }
    if (rollback) await Promise.resolve(rollback()).catch(() => {});
    return {
      ok: false,
      saved: false,
      verified: false,
      reason: "unverified",
      errorCode: ERROR_CODES.STORAGE_UNVERIFIED,
      recoverable: true,
      detail: lastError,
    };
  }

  function summarizeStepResults(results, opts = {}) {
    const parts = [];
    for (const r of results) {
      if (r.text) parts.push(r.text);
    }
    if (opts.remainingCount > 0 && opts.paused) {
      parts.push(`${opts.remainingCount} follow-up step${opts.remainingCount === 1 ? "" : "s"} queued after confirmation.`);
    }
    if (opts.cancelledCount > 0) {
      parts.push(`${opts.cancelledCount} remaining step${opts.cancelledCount === 1 ? "" : "s"} cancelled.`);
    }
    if (opts.rolledBack) {
      parts.push("Earlier steps in this batch were rolled back.");
    }
    return parts.filter(Boolean).join(" | ");
  }

  function createPlanRunner() {
    let activeContinuation = null;

    async function rollbackCompleted(completed, externalUndo) {
      const rollbackErrors = [];
      let rolledBack = false;
      for (let i = completed.length - 1; i >= 0; i--) {
        const entry = completed[i];
        if (!entry || !entry.saved) continue;
        const fn = typeof entry.undo === "function" ? entry.undo : (typeof externalUndo === "function" ? () => externalUndo(entry) : null);
        if (!fn) continue;
        try {
          const res = await fn(entry);
          if (res && res.ok === false) rollbackErrors.push({ step: entry.index, tool: entry.tool, error: res.error || res.text || "undo_failed" });
          else rolledBack = true;
        } catch (err) {
          rollbackErrors.push({ step: entry.index, tool: entry.tool, error: err?.message || "undo_error" });
        }
      }
      return { rolledBack, rollbackErrors };
    }

    async function runSteps(steps, executor, options = {}) {
      const list = Array.isArray(steps) ? steps.slice() : [];
      const surface = options.surface || "text";
      const stopOnError = options.stopOnError !== false;
      const atomic = options.atomic === true;
      const batchId = options.batchId || nextBatchId(surface);
      const completed = Array.isArray(options.priorCompleted) ? options.priorCompleted.slice() : [];
      const startIndex = Number(options.startIndex || 0);
      const totalSteps = Number(options.totalSteps || (startIndex + list.length));

      for (let idx = 0; idx < list.length; idx++) {
        const step = list[idx];
        const globalIndex = startIndex + idx;
        const toolName = String(step?.tool || "").replace(/^beyondrep_/, "");
        let raw;
        try {
          raw = await executor(step, {
            stepIndex: globalIndex,
            totalSteps,
            batchId,
            surface,
            priorResults: completed.slice(),
            lastResult: completed.length ? completed[completed.length - 1] : null,
          });
        } catch (err) {
          raw = {
            ok: false,
            saved: false,
            verified: false,
            errorCode: ERROR_CODES.EXECUTION_ERROR,
            recoverable: false,
            text: err?.message || `Step ${globalIndex + 1} (${toolName}) failed.`,
          };
        }
        const norm = normalizeToolResult(toolName, raw, { batchId });
        const stepRecord = { ...norm, index: globalIndex, step };
        completed.push(stepRecord);
        if (typeof options.onStepComplete === "function") {
          try { await options.onStepComplete(stepRecord); } catch {}
        }

        if (norm.pending || norm.question) {
          const remaining = list.slice(idx + 1);
          if (remaining.length) {
            activeContinuation = {
              batchId,
              surface,
              atomic,
              stopOnError,
              remaining,
              completed: completed.slice(),
              pendingStepIndex: globalIndex,
              totalSteps,
              executor,
              onStepComplete: options.onStepComplete,
              undoStep: options.undoStep,
              createdAt: Date.now(),
            };
          } else {
            activeContinuation = null;
          }
          const savedAny = completed.some(r => r.saved);
          return normalizeToolResult("batch", {
            ok: true,
            saved: savedAny,
            verified: savedAny && completed.filter(r => r.saved).every(r => r.verified),
            pending: norm.pending,
            question: norm.question,
            awaitingAnswer: true,
            partial: remaining.length > 0 && savedAny,
            batchId,
            pausedAt: globalIndex,
            remainingCount: remaining.length,
            results: completed,
            text: summarizeStepResults(completed, { paused: true, remainingCount: remaining.length }),
          }, { batchId });
        }

        if (!norm.ok && stopOnError) {
          let rolledBack = false;
          let rollbackErrors = [];
          if (atomic) {
            const rb = await rollbackCompleted(completed.slice(0, -1), options.undoStep);
            rolledBack = rb.rolledBack;
            rollbackErrors = rb.rollbackErrors;
          }
          activeContinuation = null;
          const remainingCount = list.length - idx - 1;
          const savedAny = !rolledBack && completed.some(r => r.saved);
          return normalizeToolResult("batch", {
            ok: false,
            saved: savedAny,
            verified: savedAny && completed.filter(r => r.saved).every(r => r.verified),
            partial: savedAny,
            haltedAt: globalIndex,
            remainingCount,
            batchId,
            errorCode: norm.errorCode || ERROR_CODES.EXECUTION_ERROR,
            recoverable: norm.recoverable,
            hint: norm.hint,
            rolledBack,
            rollbackErrors,
            results: completed,
            text: summarizeStepResults(completed, { rolledBack }),
          }, { batchId });
        }
      }

      activeContinuation = null;
      const failed = completed.filter(r => !r.ok).length;
      const savedList = completed.filter(r => r.saved);
      return normalizeToolResult("batch", {
        ok: failed === 0,
        saved: savedList.length > 0,
        verified: savedList.length > 0 && savedList.every(r => r.verified),
        partial: failed > 0 && savedList.length > 0,
        batchId,
        remainingCount: 0,
        results: completed,
        text: summarizeStepResults(completed),
      }, { batchId });
    }

    async function resumeAfterConfirm(confirmOutcome = {}) {
      const cont = activeContinuation;
      if (!cont) return null;
      activeContinuation = null;
      const updated = cont.completed.slice();
      const idx = updated.findIndex(r => r.index === cont.pendingStepIndex);
      if (idx >= 0) {
        const confirmedOk = confirmOutcome.ok !== false;
        updated[idx] = {
          ...updated[idx],
          ok: confirmedOk,
          saved: confirmOutcome.saved !== undefined ? Boolean(confirmOutcome.saved) : confirmedOk,
          verified: confirmOutcome.verified !== undefined ? Boolean(confirmOutcome.verified) : confirmedOk,
          pending: false,
          awaitingAnswer: false,
          ...(typeof confirmOutcome.undo === "function" ? { undo: confirmOutcome.undo } : {}),
          ...(confirmOutcome.text ? { text: confirmOutcome.text, say: confirmOutcome.text } : {}),
        };
        if (!confirmedOk && cont.stopOnError) {
          let rolledBack = false;
          let rollbackErrors = [];
          if (cont.atomic) {
            const rb = await rollbackCompleted(updated.slice(0, idx), cont.undoStep);
            rolledBack = rb.rolledBack;
            rollbackErrors = rb.rollbackErrors;
          }
          return normalizeToolResult("batch", {
            ok: false,
            saved: !rolledBack && updated.some(r => r.saved),
            verified: false,
            partial: !rolledBack && updated.some(r => r.saved),
            haltedAt: cont.pendingStepIndex,
            remainingCount: cont.remaining.length,
            batchId: cont.batchId,
            errorCode: confirmOutcome.errorCode || ERROR_CODES.EXECUTION_ERROR,
            rolledBack,
            rollbackErrors,
            results: updated,
            text: summarizeStepResults(updated, { rolledBack }),
          }, { batchId: cont.batchId });
        }
      }
      return runSteps(cont.remaining, cont.executor, {
        surface: cont.surface,
        atomic: cont.atomic,
        stopOnError: cont.stopOnError,
        batchId: cont.batchId,
        priorCompleted: updated,
        startIndex: cont.pendingStepIndex + 1,
        totalSteps: cont.totalSteps,
        onStepComplete: cont.onStepComplete,
        undoStep: cont.undoStep,
      });
    }

    async function cancelPending(opts = {}) {
      const cont = activeContinuation;
      activeContinuation = null;
      if (!cont) return null;
      const cancelledSteps = cont.remaining.map((step, i) => ({
        tool: String(step?.tool || "").replace(/^beyondrep_/, ""),
        index: cont.pendingStepIndex + 1 + i,
        ok: false,
        saved: false,
        verified: false,
        cancelled: true,
        errorCode: ERROR_CODES.USER_CANCELLED,
        text: "Cancelled",
      }));
      let rolledBack = false;
      let rollbackErrors = [];
      if (cont.atomic || opts.rollback === true) {
        const rb = await rollbackCompleted(cont.completed, cont.undoStep);
        rolledBack = rb.rolledBack;
        rollbackErrors = rb.rollbackErrors;
      }
      const all = [...cont.completed, ...cancelledSteps];
      const savedAny = !rolledBack && cont.completed.some(r => r.saved);
      return normalizeToolResult("batch", {
        ok: false,
        saved: savedAny,
        verified: savedAny && cont.completed.filter(r => r.saved).every(r => r.verified),
        partial: savedAny,
        batchId: cont.batchId,
        remainingCount: 0,
        errorCode: ERROR_CODES.USER_CANCELLED,
        rolledBack,
        rollbackErrors,
        results: all,
        text: summarizeStepResults(cont.completed, { cancelledCount: cancelledSteps.length, rolledBack }),
      }, { batchId: cont.batchId });
    }

    function getContinuation() {
      if (!activeContinuation) return null;
      return {
        batchId: activeContinuation.batchId,
        surface: activeContinuation.surface,
        remainingCount: activeContinuation.remaining.length,
        completedCount: activeContinuation.completed.length,
        pendingStepIndex: activeContinuation.pendingStepIndex,
        totalSteps: activeContinuation.totalSteps,
        atomic: activeContinuation.atomic,
        remainingTools: activeContinuation.remaining.map(s => String(s?.tool || "").replace(/^beyondrep_/, "")),
      };
    }

    function clearContinuation() {
      activeContinuation = null;
    }

    return {
      runSteps,
      resumeAfterConfirm,
      cancelPending,
      getContinuation,
      clearContinuation,
    };
  }

  function buildSelfCorrectionMessage(originalRequest, failures) {
    const items = (Array.isArray(failures) ? failures : [failures]).filter(Boolean);
    if (!items.length) return "";
    const lines = [
      "TOOL REJECTION — ONE CORRECTIVE ATTEMPT ONLY.",
      `Original user request: ${String(originalRequest || "").slice(0, 600)}`,
      "Structured errors returned by the app:",
    ];
    for (const f of items.slice(0, 4)) {
      const n = normalizeToolResult(f.tool, f);
      lines.push(`- tool=${n.tool || "unknown"} code=${n.errorCode || "ERROR"} error=${n.text}${n.hint ? ` | hint: ${n.hint}` : ""}`);
    }
    lines.push("Call the corrected tool with valid parameters using only verified app data, or explain the real limitation concisely without asking the user to reword.");
    return lines.join("\n");
  }

  return {
    ERROR_CODES,
    RECOVERABLE_CODES,
    normalizeToolResult,
    formatWireEnvelope,
    withStaleRetry,
    verifyPersistedWithRetry,
    createPlanRunner,
    buildSelfCorrectionMessage,
  };
});
