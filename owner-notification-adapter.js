"use strict";

function createOwnerNotificationAdapter({ env = process.env, fetchFn = typeof fetch === "function" ? fetch : null } = {}) {
  const endpoints = {
    push: String(env.RW_OWNER_PUSH_WEBHOOK_URL || "").trim(),
    email: String(env.RW_OWNER_EMAIL_WEBHOOK_URL || "").trim(),
  };
  return Object.freeze({
    configured: { push: Boolean(endpoints.push), email: Boolean(endpoints.email) },
    async send({ channel, payload, idempotencyKey } = {}) {
      const url = endpoints[channel];
      if (!url || !fetchFn) return { ok: false, status: "unconfigured" };
      let response;
      try {
        response = await fetchFn(url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-idempotency-key": String(idempotencyKey || "") },
          body: JSON.stringify(payload || {}),
        });
      } catch (error) {
        return { ok: false, status: "transport_error", error: String(error?.message || "notification transport failed").slice(0, 160) };
      }
      return response?.ok ? { ok: true, status: "delivered" } : { ok: false, status: `http_${response?.status || 0}` };
    },
  });
}

module.exports = { createOwnerNotificationAdapter };
