"use strict";

const positiveLimit = value => Number.isSafeInteger(+value) && +value > 0 ? +value : 0;
const dayKey = now => new Date(now).toISOString().slice(0, 10);
const monthKey = now => new Date(now).toISOString().slice(0, 7);

// A process-local fail-closed guard for optional ElevenLabs character caps. The
// durable usage ledger remains the audit record; this guard prevents a burst of
// concurrent requests from crossing an owner-configured cap before the ledger
// append finishes.
function createVoiceBudget({dailyLimit = 0, monthlyLimit = 0, now = () => Date.now()} = {}) {
  const daily = positiveLimit(dailyLimit), monthly = positiveLimit(monthlyLimit);
  const usedDays = new Map(), usedMonths = new Map(), reservations = new Map();
  const reserved = (day, month) => [...reservations.values()].filter(x => x.day === day && x.month === month).reduce((n, x) => n + x.characters, 0);
  const dayTotal = (day, month) => (usedDays.get(day) || 0) + reserved(day, month);
  const monthTotal = month => (usedMonths.get(month) || 0) + [...reservations.values()].filter(x => x.month === month).reduce((n, x) => n + x.characters, 0);
  const admit = requested => {
    const characters = Math.max(0, Math.min(1e6, Math.ceil(Number(requested) || 0))), date = now(), day = dayKey(date), month = monthKey(date);
    if (daily && dayTotal(day, month) + characters > daily) return {ok:false, code:"daily", limit:daily, remaining:Math.max(0, daily - dayTotal(day, month))};
    if (monthly && monthTotal(month) + characters > monthly) return {ok:false, code:"monthly", limit:monthly, remaining:Math.max(0, monthly - monthTotal(month))};
    const id = `${date}:${Math.random().toString(36).slice(2)}`;
    reservations.set(id, {day, month, characters});
    return {ok:true, id, estimated:characters};
  };
  const settle = (reservation, actual) => {
    if (!reservation?.id || !reservations.has(reservation.id)) return;
    const held = reservations.get(reservation.id); reservations.delete(reservation.id);
    const characters = Math.max(0, Math.min(1e6, Math.ceil(Number(actual) || 0)));
    usedDays.set(held.day, (usedDays.get(held.day) || 0) + characters);
    usedMonths.set(held.month, (usedMonths.get(held.month) || 0) + characters);
  };
  const seed = entries => {
    for (const entry of Array.isArray(entries) ? entries : []) {
      const date = Date.parse(entry?.date || ""), characters = Number(entry?.usage?.characters);
      if (!Number.isFinite(date) || !Number.isSafeInteger(characters) || characters < 0) continue;
      const day = dayKey(date), month = monthKey(date);
      usedDays.set(day, (usedDays.get(day) || 0) + characters);
      usedMonths.set(month, (usedMonths.get(month) || 0) + characters);
    }
  };
  const snapshot = () => {
    const date = now(), day = dayKey(date), month = monthKey(date);
    return {dailyLimit:daily, monthlyLimit:monthly, dayUsed:dayTotal(day, month), monthUsed:monthTotal(month), reservations:reservations.size};
  };
  return Object.freeze({admit, settle, seed, snapshot});
}

module.exports = {createVoiceBudget};
