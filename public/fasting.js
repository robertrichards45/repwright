/* BeyondRep fasting timer (optional, off unless the person turns it on). Stored on this device (kv "fasting").
   Times are absolute timestamps, so a fast that crosses midnight or a night shift just works. Safeguards: no fast
   is started longer than 36 hours, anything past 24 hours needs an explicit confirmation in the app, a running fast
   can always be ended, and the app never extends or restarts one by itself. Pure functions only. */
(function (root) {
  "use strict";
  const H = 3600e3, MAX_HOURS = 36, CONFIRM_ABOVE = 24, KEEP = 90;
  const PROTOCOLS = [["12:12", 12], ["14:10", 14], ["16:8", 16], ["18:6", 18]];
  const okTime = t => Number.isFinite(t) && t > 0;

  function clean(state) {
    const s = state && typeof state === "object" && state.v === 1 ? state : {};
    const a = s.active;
    const active = a && okTime(a.start) && Number.isFinite(a.hours) && a.hours > 0 && a.hours <= MAX_HOURS ? {start:a.start, hours:a.hours, protocol:String(a.protocol || "").slice(0, 12)} : null;
    const history = Array.isArray(s.history) ? s.history.filter(f => f && okTime(f.start) && okTime(f.end) && f.end > f.start && Number.isFinite(f.hours)).slice(-KEEP) : [];
    return {v:1, active, history};
  }
  function start(state, now, hours, protocol = "") {
    const s = clean(state);
    if (s.active) throw Error("A fast is already running. End it first.");
    if (!Number.isFinite(hours) || hours < 1 || hours > MAX_HOURS) throw Error(`Choose a fast from 1 to ${MAX_HOURS} hours.`);
    return {...s, active:{start:now, hours:Math.round(hours * 4) / 4, protocol:String(protocol).slice(0, 12)}};
  }
  // Ending records the fast as it was: how long it actually ran and the goal it had.
  function stop(state, now) {
    const s = clean(state);
    if (!s.active) return {state:s, ended:null};
    const ended = {start:s.active.start, end:Math.max(now, s.active.start + 1), hours:s.active.hours, protocol:s.active.protocol};
    return {state:{...s, active:null, history:[...s.history, ended].slice(-KEEP)}, ended};
  }
  function status(state, now) {
    const s = clean(state), last = s.history.at(-1);
    if (!s.active) return {active:false, sinceLastMs:last ? Math.max(0, now - last.end) : null, last};
    const elapsed = Math.max(0, now - s.active.start), target = s.active.hours * H;
    return {active:true, elapsedMs:elapsed, targetMs:target, pct:Math.min(1, elapsed / target), reached:elapsed >= target,
      endsAt:s.active.start + target, protocol:s.active.protocol, hours:s.active.hours};
  }
  // The last 7 finished fasts, newest first, with whether each reached its goal.
  function recent(state, n = 7) {
    return clean(state).history.slice(-n).reverse().map(f => ({...f, ranHours:(f.end - f.start) / H, reached:f.end - f.start >= f.hours * H}));
  }
  const clock = ms => { const m = Math.floor(ms / 60e3); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
  function merge(local, backup) {
    const a = clean(local), b = clean(backup), seen = new Set(a.history.map(f => f.start));
    const history = [...a.history, ...b.history.filter(f => !seen.has(f.start))].sort((x, y) => x.start - y.start).slice(-KEEP);
    return {v:1, active:a.active, history};
  }
  const api = {clean, start, stop, status, recent, clock, merge, PROTOCOLS, MAX_HOURS, CONFIRM_ABOVE};
  if (typeof module === "object" && module.exports) module.exports = api; else root.RWFasting = api;
})(typeof window === "undefined" ? globalThis : window);
