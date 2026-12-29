"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const VALID_DECISIONS = new Set(["approve", "reject", "defer", "request_details", "request_investigation"]);
const VALID_EXEC_STATES = new Set(["pending", "executing", "verified_complete", "failed", "rolled_back", "rejected", "deferred", "expired", "invalidated_changed"]);
const FEEDBACK_SOURCES = new Set(["app_store", "testflight", "in_app", "support_email"]);
const DEFAULT_REMINDER_MS = 4 * 3600 * 1000;

function redactPII(text, max = 500) {
  return String(text || "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/\b(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}\b/g, "[redacted-phone]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9._-]+)\b/g, "[redacted-secret]")
    .replace(/[\p{Cc}]/gu, " ")
    .trim()
    .slice(0, max);
}

function classifyFeedback(item) {
  const text = `${item.title || ""} ${item.body || ""} ${item.category || ""}`.toLowerCase();
  const rating = Number.isFinite(Number(item.rating)) ? Number(item.rating) : null;
  let kind = "preference";
  let severity = "info";
  let correlatedCode = null;

  if (/\b(?:security|privacy|leak|other account|wrong account|unauthorized|data exposed)\b/.test(text)) {
    kind = "security_privacy";
    severity = "critical";
    correlatedCode = "data.invariant";
  } else if (/\b(?:charged|billing|refund|subscription|locked out|deleted account|lost all)\b/.test(text)) {
    kind = "billing";
    severity = "critical";
  } else if (/\b(?:crash|freeze|frozen|cutoff|cut off|stopped listening|music stops?|timer|didn't save|lost workout|sync|bug|broken|error|fail)\b/.test(text)) {
    kind = "defect";
    severity = (rating !== null && rating <= 2) || /\b(?:crash|lost workout|didn't save|data loss)\b/.test(text) ? "critical" : "high";
    if (/\bmusic\b/.test(text)) correlatedCode = "music.interrupted";
    else if (/\btimer\b/.test(text)) correlatedCode = "timer.stalled";
    else if (/\b(?:cutoff|cut off|stopped talking|stopped listening)\b/.test(text)) correlatedCode = "voice.cutoff";
    else if (/\b(?:save|lost workout)\b/.test(text)) correlatedCode = "workout.save_failed";
    else if (/\bsync\b/.test(text)) correlatedCode = "sync.failed";
    else if (/\bcrash\b/.test(text)) correlatedCode = "app.error";
  } else if (/\b(?:wish|feature|add |would love|please support|suggestion)\b/.test(text)) {
    kind = "feature_request";
    severity = "info";
  } else if (rating !== null && rating <= 2) {
    kind = "defect";
    severity = "high";
  }

  return { kind, severity, correlatedCode };
}

function stableRefHash(ref) {
  if (!ref || typeof ref !== "object") return "";
  return createHash("sha256").update(JSON.stringify({
    commit: ref.commit || "",
    artifact: ref.artifact || "",
    scope: ref.scope || "",
    costCeilingUsd: Number(ref.costCeilingUsd) || 0,
  })).digest("hex").slice(0, 16);
}

function createOwnerAutomationStore(dir, { now = () => Date.now(), warn = () => {}, notificationAdapter = null } = {}) {
  const file = dir && path.isAbsolute(dir) ? path.join(dir, "owner-automation.json") : null;
  let state = null;

  function defaultState() {
    return {
      version: 1,
      approvals: [],
      notifications: [],
      notificationPrefs: { pushEnabled: true, emailEnabled: false },
      alertsAck: {},
      feedbackItems: [],
      feedbackSources: {
        app_store: { configured: false, lastSyncAt: null, status: "unconfigured" },
        testflight: { configured: false, lastSyncAt: null, status: "unconfigured" },
        support_email: { configured: false, lastSyncAt: null, status: "unconfigured" },
        in_app: { configured: !!file, lastSyncAt: null, status: file ? "active" : "disabled" },
      },
      regressionRegistry: {},
      dashboardPrefs: {
        layout: "expanded",
        period: "30d",
        hiddenSections: [],
        pinnedMetrics: ["overallHealth", "mrrUsd", "aiOperatingCostUsd", "criticalIncidents"],
        sectionOrder: ["overview", "repairs", "financials", "ai", "subscribers", "releases", "advisor", "marketing", "support", "security"],
        alertThresholds: { aiWarnPct: 80, aiCritPct: 95, errorRatePct: 15 },
      },
      auditLog: [],
    };
  }

  function load() {
    if (state) return state;
    state = defaultState();
    if (!file) return state;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (parsed && typeof parsed === "object") {
        state = {
          ...defaultState(),
          ...parsed,
          feedbackSources: { ...defaultState().feedbackSources, ...(parsed.feedbackSources || {}) },
          notificationPrefs: { ...defaultState().notificationPrefs, ...(parsed.notificationPrefs || {}) },
          notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
        };
      }
    } catch {}
    return state;
  }

  function save() {
    if (!file) return { ok: true, ephemeral: true };
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, file);
      return { ok: true };
    } catch (err) {
      warn("Owner automation save failed:", err.message);
      return { ok: false, error: "Durable owner automation write failed." };
    }
  }

  function appendAudit(entry) {
    load();
    state.auditLog.push({ at: now(), ...entry });
    if (state.auditLog.length > 500) state.auditLog = state.auditLog.slice(-500);
  }

  function queueNotification({ key, channel = "push", kind = "approval", title, body, approvalId = null, severity = "normal" } = {}) {
    load();
    if (!["push", "email"].includes(channel) || !key) return { ok: false, error: "Invalid notification." };
    if (channel === "push" && state.notificationPrefs?.pushEnabled === false) return { ok: true, skipped: true, reason: "push_disabled" };
    if (channel === "email" && state.notificationPrefs?.emailEnabled !== true) return { ok: true, skipped: true, reason: "email_disabled" };
    const existing = state.notifications.find(n => n.key === key && n.channel === channel);
    if (existing) return { ok: true, notification: existing, duplicate: true };
    const notification = {
      id: `ntf_${now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      key, channel, kind, approvalId,
      title: redactPII(title || "BeyondRep owner notification", 120),
      body: redactPII(body || "", 500),
      severity: ["critical", "high", "normal"].includes(severity) ? severity : "normal",
      createdAt: now(), status: "queued", attempts: 0, deliveredAt: null, lastError: null,
    };
    state.notifications.unshift(notification);
    if (state.notifications.length > 500) state.notifications = state.notifications.slice(0, 500);
    appendAudit({ type: "owner_notification_queued", id: notification.id, key, channel, kind });
    const wr = save();
    if (!wr.ok) return wr;
    if (notificationAdapter && typeof notificationAdapter.send === "function") {
      notification.attempts += 1;
      Promise.resolve(notificationAdapter.send({
        channel,
        idempotencyKey: key,
        payload: { title: notification.title, body: notification.body, severity: notification.severity, kind, approvalId, notificationId: notification.id },
      })).then(result => {
        load();
        const current = state.notifications.find(n => n.id === notification.id);
        if (!current) return;
        if (result?.ok) { current.status = "delivered"; current.deliveredAt = now(); current.lastError = null; }
        else { current.status = result?.status === "unconfigured" ? "queued_unconfigured" : "failed"; current.lastError = redactPII(result?.error || result?.status || "delivery failed", 160); }
        appendAudit({ type: "owner_notification_delivery", id: current.id, status: current.status });
        save();
      }).catch(error => {
        load();
        const current = state.notifications.find(n => n.id === notification.id);
        if (current) { current.status = "failed"; current.lastError = redactPII(error?.message || "delivery failed", 160); appendAudit({ type: "owner_notification_delivery", id: current.id, status: current.status }); save(); }
      });
    } else {
      notification.status = "queued_unconfigured";
      save();
    }
    return { ok: true, notification };
  }

  function notifyApproval(approval, event = "created") {
    if (!approval) return { ok: false, error: "Approval required." };
    const label = event === "created" ? "Owner approval required" : event === "approved" ? "Approved repair is resuming" : event === "rejected" ? "Repair approval denied" : "Repair approval update";
    const payload = {
      key: `approval:${approval.id}:${event}`,
      kind: "approval",
      approvalId: approval.id,
      severity: approval.severity,
      title: `${label}: ${approval.title}`,
      body: `${approval.whatHappened || "A repair requires attention."} Proposed correction: ${approval.proposedCorrection || "Review in Owner Center."} Estimated cost: $${Number(approval.estimatedCostUsd || 0).toFixed(2)}.`,
    };
    const push = queueNotification(payload);
    queueNotification({ ...payload, channel: "email", key: `${payload.key}:email` });
    return push;
  }

  function notifyRepairOutcome({ approvalId = null, jobId = "", title = "Repair", event = "deployed", detail = "" } = {}) {
    const label = event === "deployed" ? "Approved repair deployed" : event === "failed" ? "Approved repair failed" : "Approved repair rolled back";
    const payload = {
      key: `repair:${jobId || approvalId || title}:${event}`,
      kind: "repair_outcome",
      approvalId,
      severity: event === "deployed" ? "normal" : "critical",
      title: `${label}: ${title}`,
      body: `${detail || "Open Owner Center for the verified repair result."}`,
    };
    const push = queueNotification(payload);
    queueNotification({ ...payload, channel: "email", key: `${payload.key}:email` });
    return push;
  }

  function createApproval(payload = {}) {
    load();
    const id = String(payload.id || `apr_${now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
    const existing = state.approvals.find(a => a.id === id);
    const refHash = stableRefHash(payload.boundRef);
    if (existing) {
      if (existing.refHash && refHash && existing.refHash !== refHash && existing.status === "approved") {
        existing.status = "invalidated_changed";
        existing.executionState = "invalidated_changed";
        existing.refHash = refHash;
        existing.boundRef = payload.boundRef;
        appendAudit({ type: "approval_invalidated", id, reason: "Material change after approval" });
        const wr = save();
        return wr.ok ? { ok: true, approval: existing, invalidated: true } : wr;
      }
      return { ok: true, approval: existing, duplicate: true };
    }

    const approval = {
      id,
      createdAt: now(),
      expiresAtMs: Number(payload.expiresAtMs) || (now() + 72 * 3600 * 1000),
      reminderDueAt: Number(payload.reminderDueAt) || (now() + DEFAULT_REMINDER_MS),
      severity: ["critical", "high", "normal"].includes(payload.severity) ? payload.severity : "high",
      title: redactPII(payload.title || "Owner approval required", 120),
      whatHappened: redactPII(payload.whatHappened || "", 300),
      affected: redactPII(payload.affected || "Unknown", 160),
      evidence: redactPII(payload.evidence || "", 300),
      rootCause: redactPII(payload.rootCause || "Under investigation", 240),
      containment: redactPII(payload.containment || "Bounded safe mode", 240),
      proposedCorrection: redactPII(payload.proposedCorrection || "", 300),
      alternatives: redactPII(payload.alternatives || "Defer or disable affected path", 240),
      testResults: redactPII(payload.testResults || "Pending", 200),
      impact: redactPII(payload.impact || "Low", 200),
      estimatedCostUsd: Number.isFinite(Number(payload.estimatedCostUsd)) ? Number(payload.estimatedCostUsd) : 0,
      deploymentPlan: redactPII(payload.deploymentPlan || "Staged via PR & Railway/TestFlight", 200),
      rollbackPlan: redactPII(payload.rollbackPlan || "Revert commit or toggle feature switch", 200),
      consequencesOfWaiting: redactPII(payload.consequencesOfWaiting || "Issue remains contained", 200),
      boundRef: payload.boundRef && typeof payload.boundRef === "object" ? payload.boundRef : null,
      refHash,
      status: "pending",
      executionState: "pending",
      decisionHistory: [],
    };
    state.approvals.unshift(approval);
    if (state.approvals.length > 200) state.approvals = state.approvals.slice(0, 200);
    appendAudit({ type: "approval_created", id: approval.id, severity: approval.severity, title: approval.title });
    const wr = save();
    if (!wr.ok) return wr;
    notifyApproval(approval, "created");
    return { ok: true, approval };
  }

  function decideApproval(id, { decision, reason = "", actor = "owner" } = {}) {
    load();
    if (!VALID_DECISIONS.has(decision)) return { ok: false, status: 400, error: "Invalid approval decision." };
    const approval = state.approvals.find(a => a.id === id);
    if (!approval) return { ok: false, status: 404, error: "Approval not found." };

    const ts = now();
    if (approval.expiresAtMs && ts > approval.expiresAtMs && decision === "approve") {
      approval.status = "expired";
      approval.executionState = "expired";
      save();
      return { ok: false, status: 409, error: "Approval expired before confirmation; create a refreshed review." };
    }

    // Idempotent if already decided with same decision
    if (approval.decisionHistory.length && approval.decisionHistory[approval.decisionHistory.length - 1].decision === decision &&
        ["approved", "rejected", "deferred"].includes(approval.status)) {
      return { ok: true, approval, idempotent: true };
    }

    const statusMap = {
      approve: "approved",
      reject: "rejected",
      defer: "deferred",
      // Details/investigation are requests, not terminal decisions. Keep the
      // approval actionable so the owner can approve it after reviewing the
      // additional evidence.
      request_details: "pending",
      request_investigation: "pending",
    };
    approval.status = statusMap[decision];
    if (decision === "approve") {
      approval.executionState = "executing";
      approval.approvedAt = ts;
    } else if (decision === "reject") {
      approval.executionState = "rejected";
    } else if (decision === "defer") {
      approval.executionState = "deferred";
      approval.reminderDueAt = ts + DEFAULT_REMINDER_MS;
    }
    if (decision === "request_details") approval.detailsRequestedAt = ts;
    if (decision === "request_investigation") approval.investigationRequestedAt = ts;
    approval.decisionHistory.push({ at: ts, decision, reason: redactPII(reason, 240), actor: redactPII(actor, 60) });
    appendAudit({ type: "approval_decided", id, decision, status: approval.status });
    const wr = save();
    if (!wr.ok) return wr;
    if (["approve", "reject"].includes(decision)) notifyApproval(approval, decision === "approve" ? "approved" : "rejected");
    return { ok: true, approval };
  }

  function updateExecutionState(id, executionState, note = "") {
    load();
    if (!VALID_EXEC_STATES.has(executionState)) return { ok: false, status: 400, error: "Invalid execution state." };
    const approval = state.approvals.find(a => a.id === id);
    if (!approval) return { ok: false, status: 404, error: "Approval not found." };
    approval.executionState = executionState;
    approval.executionNote = redactPII(note, 240);
    approval.executionUpdatedAt = now();
    appendAudit({ type: "approval_execution", id, executionState });
    const wr = save();
    if (!wr.ok) return wr;
    if (executionState === "verified_complete") notifyRepairOutcome({ approvalId: id, title: approval.title, event: "deployed", detail: approval.executionNote });
    if (executionState === "failed") notifyRepairOutcome({ approvalId: id, title: approval.title, event: "failed", detail: approval.executionNote });
    if (executionState === "rolled_back") notifyRepairOutcome({ approvalId: id, title: approval.title, event: "rolled_back", detail: approval.executionNote });
    return { ok: true, approval };
  }

  function acknowledgeAlert(alertId) {
    load();
    if (!alertId || typeof alertId !== "string") return { ok: false, status: 400, error: "Alert ID required." };
    const cur = state.alertsAck[alertId] || { count: 0 };
    state.alertsAck[alertId] = { acknowledgedAt: now(), count: cur.count + 1 };
    appendAudit({ type: "alert_ack", alertId });
    const wr = save();
    return wr.ok ? { ok: true, ack: state.alertsAck[alertId] } : wr;
  }

  function ingestFeedbackBatch(items, { source = "app_store", build = "" } = {}) {
    load();
    if (!FEEDBACK_SOURCES.has(source)) return { ok: false, status: 400, error: "Unsupported feedback source." };
    if (!Array.isArray(items)) return { ok: false, status: 400, error: "Items array required." };
    const ts = now();
    let added = 0;
    let escalated = 0;
    for (const raw of items.slice(0, 100)) {
      if (!raw || typeof raw !== "object") continue;
      const extId = String(raw.externalId || raw.id || createHash("sha256").update(`${source}:${raw.title || ""}:${raw.body || ""}`).digest("hex").slice(0, 16));
      const id = `${source}:${extId}`;
      if (state.feedbackItems.some(f => f.id === id)) continue;
      const cls = classifyFeedback(raw);
      const entry = {
        id,
        source,
        build: redactPII(raw.build || build || "", 40),
        rating: Number.isFinite(Number(raw.rating)) ? Math.max(1, Math.min(5, Math.round(Number(raw.rating)))) : null,
        title: redactPII(raw.title || "", 120),
        body: redactPII(raw.body || "", 400),
        at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : ts,
        kind: cls.kind,
        severity: cls.severity,
        correlatedCode: cls.correlatedCode,
        status: cls.severity === "critical" ? "escalated" : "new",
      };
      state.feedbackItems.unshift(entry);
      added++;
      if (cls.severity === "critical") escalated++;
    }
    if (state.feedbackItems.length > 500) state.feedbackItems = state.feedbackItems.slice(0, 500);
    state.feedbackSources[source] = { configured: true, lastSyncAt: ts, status: "active" };
    appendAudit({ type: "feedback_ingested", source, added, escalated });
    const wr = save();
    return wr.ok ? { ok: true, added, escalated, sourceStatus: state.feedbackSources[source] } : wr;
  }

  function recordRegressionProtection(entry = {}) {
    load();
    const id = String(entry.id || entry.code || "");
    if (!id) return { ok: false, status: 400, error: "Defect ID or code required." };
    state.regressionRegistry[id] = {
      id,
      code: entry.code || null,
      scenario: redactPII(entry.scenario || "", 240),
      expectedBehavior: redactPII(entry.expectedBehavior || "", 240),
      correctedCommit: redactPII(entry.correctedCommit || "", 60),
      firstCorrectedBuild: redactPII(entry.firstCorrectedBuild || "", 40),
      testFile: redactPII(entry.testFile || "", 120),
      status: entry.status === "reopened" ? "reopened" : "protected",
      updatedAt: now(),
    };
    const wr = save();
    return wr.ok ? { ok: true, entry: state.regressionRegistry[id] } : wr;
  }

  // Say what actually happened to the repair, never a generic "Queued" (owner report 2026-12-22).
  function repairAlertAction(j) {
    const who = (j.agent === "claude" || j.agent === "codex") ? (j.agent === "codex" ? "Codex" : "Claude") : (j.owner === "Codex" ? "Codex" : "Claude");
    const n = `${j.occurrences || 1}×`;
    const issue = j.issueNumber ? ` (GitHub issue #${j.issueNumber})` : "";
    if (j.issueRequestPending || j.dispatchRequestPending) return `Request unconfirmed${issue}; check GitHub before retrying (${n}).`;
    switch (j.state) {
      case "historical_only": return `Only seen on an older version; the current version has the fix. Nothing to send unless it happens again (${n}).`;
      case "pr_opened": return `${who} opened a fix${j.prNumber ? ` (PR #${j.prNumber})` : ""}; it merges once its checks pass.`;
      case "repair_dispatched": case "issue_created": return j.dispatchReceipt?.status === "started"
        ? `Repair agent started${issue} (${n}).` : `Repair request recorded${issue}; agent start not verified (${n}).`;
      case "failed": return `Repair failed${issue}; review the failure or bounded retry (${n}).`;
      case "monitoring": case "deployed": return `Fix is live; watching to make sure it doesn't come back.`;
      case "resolved": return `Fixed.`;
      case "escalation_required": return `${who} couldn't fix it automatically; needs a look (${n}).`;
      default: return j.issueNumber ? `Issue recorded${issue}; check repair status (${n}).` : `Not sent yet. Open Inspect Repairs (${n}).`;
    }
  }

  function buildPrioritySummary({ opsStatus = null, repairQueue = null, openSupportTickets = 0 } = {}) {
    load();
    const ts = now();
    const alerts = [];

    for (const a of (opsStatus?.alerts || [])) {
      const ack = state.alertsAck[a.id];
      alerts.push({
        id: a.id,
        source: "operations",
        severity: a.severity,
        title: a.title,
        action: a.action,
        acknowledged: !!ack,
      });
    }

    for (const j of (repairQueue?.jobs || [])) {
      if (j.requiresAttention === false || ["pr_opened", "monitoring", "resolved", "deployed", "cancelled", "historical_only"].includes(j.state) ||
          (["repair_dispatched", "issue_created"].includes(j.state) && j.dispatchReceipt?.status === "started")) continue;
      if (j.priority === "critical" || j.returned) {
        const id = `repair:${j.id}`;
        alerts.push({
          id,
          source: "repair_manager",
          severity: "critical",
          title: `${j.returned ? "Reopened defect" : "Critical defect"}: ${j.label}`,
          action: j.requiresOwnerApproval ? "Review and approve Level-3 fix in Owner Center."
            : repairQueue.mode === "triage-only"
              ? `Not sent to Claude or Codex yet — repair dispatch isn't connected (${j.occurrences}×). Open Inspect Repairs.`
              : repairAlertAction(j),
          acknowledged: !!state.alertsAck[id],
        });
      }
    }

    const escalatedFeedback = state.feedbackItems.filter(f => f.severity === "critical" && f.status !== "resolved");
    if (escalatedFeedback.length) {
      const id = "feedback:critical_cluster";
      alerts.push({
        id,
        source: "feedback_monitor",
        severity: "critical",
        title: `${escalatedFeedback.length} critical customer feedback alert${escalatedFeedback.length === 1 ? "" : "s"}`,
        action: "Review App Store / TestFlight / support escalation in Owner Center.",
        acknowledged: !!state.alertsAck[id],
      });
    }

    const pendingApprovals = state.approvals.filter(a => a.status === "pending" && (!a.expiresAtMs || a.expiresAtMs > ts));
    const overdueApprovals = pendingApprovals.filter(a => a.reminderDueAt && ts >= a.reminderDueAt);
    const unackedCritical = alerts.filter(a => a.severity === "critical" && !a.acknowledged);
    const highestPriority = unackedCritical[0] || (pendingApprovals[0] ? {
      id: `approval:${pendingApprovals[0].id}`,
      source: "approval",
      severity: pendingApprovals[0].severity,
      title: `Approval needed: ${pendingApprovals[0].title}`,
      action: "Open Owner Center to review details and decide.",
      acknowledged: false,
    } : null);

    const rated = state.feedbackItems.filter(f => Number.isFinite(f.rating));
    const avgRating = rated.length ? Math.round((rated.reduce((s, f) => s + f.rating, 0) / rated.length) * 100) / 100 : null;
    const digest = days => {
      const since = ts - days * 864e5;
      const items = state.feedbackItems.filter(f => f.at >= since);
      const rItems = items.filter(f => Number.isFinite(f.rating));
      return {
        windowDays: days,
        total: items.length,
        defects: items.filter(f => f.kind === "defect" || f.kind === "security_privacy" || f.kind === "billing").length,
        featureRequests: items.filter(f => f.kind === "feature_request").length,
        criticalCount: items.filter(f => f.severity === "critical").length,
        averageRating: rItems.length ? Math.round((rItems.reduce((s, f) => s + f.rating, 0) / rItems.length) * 100) / 100 : null,
      };
    };

    return {
      generated: ts,
      launchStatus: highestPriority ? "action_required" : "clear",
      highestPriority,
      unacknowledgedCriticalCount: unackedCritical.length,
      pendingApprovalsCount: pendingApprovals.length,
      overdueApprovalsCount: overdueApprovals.length,
      pushNotificationRequired: unackedCritical.length > 0 || overdueApprovals.length > 0,
      alerts,
      approvals: state.approvals.slice(0, 30),
      notifications: {
        configured: notificationAdapter?.configured || { push: false, email: false },
        pending: state.notifications.filter(n => ["queued", "queued_unconfigured"].includes(n.status)).length,
        delivered: state.notifications.filter(n => n.status === "delivered").length,
        failed: state.notifications.filter(n => n.status === "failed").length,
        recent: state.notifications.slice(0, 30),
      },
      feedbackMonitor: {
        totalItems: state.feedbackItems.length,
        criticalCount: escalatedFeedback.length,
        openSupportTickets,
        averageRating: avgRating,
        dailyDigest: digest(1),
        weeklyDigest: digest(7),
        sources: state.feedbackSources,
        recentItems: state.feedbackItems.slice(0, 25),
      },
      regressionRegistry: Object.values(state.regressionRegistry),
    };
  }

  function getDashboardPrefs() {
    return { ...(load().dashboardPrefs || defaultState().dashboardPrefs) };
  }

  function saveDashboardPrefs(patch = {}) {
    load();
    const cur = state.dashboardPrefs || defaultState().dashboardPrefs;
    const next = {
      ...cur,
      layout: patch.layout === "compact" ? "compact" : (patch.layout === "expanded" ? "expanded" : cur.layout),
      period: ["today", "7d", "30d", "90d", "ytd", "custom"].includes(patch.period) ? patch.period : cur.period,
      hiddenSections: Array.isArray(patch.hiddenSections) ? patch.hiddenSections.slice(0, 20).map(String) : cur.hiddenSections,
      pinnedMetrics: Array.isArray(patch.pinnedMetrics) ? patch.pinnedMetrics.slice(0, 12).map(String) : cur.pinnedMetrics,
      sectionOrder: Array.isArray(patch.sectionOrder) ? patch.sectionOrder.slice(0, 12).map(String) : cur.sectionOrder,
      alertThresholds: patch.alertThresholds && typeof patch.alertThresholds === "object"
        ? { ...cur.alertThresholds, ...patch.alertThresholds }
        : cur.alertThresholds,
    };
    state.dashboardPrefs = next;
    appendAudit({ type: "dashboard_prefs_updated", layout: next.layout, period: next.period });
    const wr = save();
    return wr.ok ? { ok: true, dashboardPrefs: next } : wr;
  }

  return {
    createApproval,
    decideApproval,
    updateExecutionState,
    acknowledgeAlert,
    ingestFeedbackBatch,
    recordRegressionProtection,
    buildPrioritySummary,
    getDashboardPrefs,
    saveDashboardPrefs,
    setNotificationPrefs: patch => {
      load();
      state.notificationPrefs = { ...state.notificationPrefs, pushEnabled: patch?.pushEnabled !== false, emailEnabled: patch?.emailEnabled === true };
      const wr = save();
      return wr.ok ? { ok: true, notificationPrefs: state.notificationPrefs } : wr;
    },
    notifyRepairOutcome,
    getRegressionRegistry: () => ({ ...load().regressionRegistry }),
  };
}

module.exports = { createOwnerAutomationStore, classifyFeedback, redactPII };
