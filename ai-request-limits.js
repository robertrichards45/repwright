'use strict';

const DAY_MS = 86400000;
const SETTINGS = Object.freeze({
  RW_AI_MAX_CONCURRENT: [0, 1000],
  RW_AI_DAILY_REQUEST_LIMIT: [0, 1000000],
  RW_AI_PRIORITY_RESERVED: [0, 1000],
});

function configFrom(env) {
  const invalid = [];
  const setting = name => {
    const raw = String(env[name] ?? '').trim();
    if (!raw) return 0;
    const n = Number(raw), [min, max] = SETTINGS[name];
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n < min || n > max) {
      invalid.push(name); return 0;
    }
    return n;
  };
  const maxConcurrent = setting('RW_AI_MAX_CONCURRENT'), dailyLimit = setting('RW_AI_DAILY_REQUEST_LIMIT');
  // Elite priority: when the server is busy, the last few concurrent slots are kept for priority (Elite) requests.
  // Default: 1 slot once there are at least 4; never the whole server, so everyone else always keeps a slot.
  const reservedRaw = String(env.RW_AI_PRIORITY_RESERVED ?? '').trim();
  const reservedSetting = reservedRaw ? setting('RW_AI_PRIORITY_RESERVED') : (maxConcurrent >= 4 ? 1 : 0);
  const priorityReserved = maxConcurrent ? Math.min(reservedSetting, Math.max(0, maxConcurrent - 1)) : 0;
  const switchSetting = String(env.RW_AI_PAUSED ?? '').trim().toLowerCase();
  if (switchSetting && !/^(?:true|false|0|1)$/.test(switchSetting)) invalid.push('RW_AI_PAUSED');
  return {maxConcurrent, dailyLimit, priorityReserved, paused:invalid.length > 0 || switchSetting === 'true' || switchSetting === '1', invalid};
}

function createRequestGate(env = {}, {clock = Date.now} = {}) {
  const {maxConcurrent, dailyLimit, priorityReserved, paused, invalid} = configFrom(env);
  let inflight = 0, accepted = 0, day = Number.NEGATIVE_INFINITY;
  const acquire = ({priority = false} = {}) => {
    if (paused) return {ok:false, code:'paused'};
    const now = clock();
    if (!Number.isFinite(now) || now < 0) return {ok:false, code:'paused'};
    const currentDay = Math.floor(now / DAY_MS);
    if (currentDay > day) { day = currentDay; accepted = 0; }
    if (dailyLimit && accepted >= dailyLimit)
      return {ok:false, code:'daily', retryAfter:Math.max(1, Math.min(86400, Math.ceil(((day+1)*DAY_MS-now)/1000)))};
    const ceiling = maxConcurrent ? maxConcurrent - (priority === true ? 0 : priorityReserved) : 0;
    if (maxConcurrent && inflight >= ceiling) return {ok:false, code:'busy', retryAfter:5};
    inflight++;
    if (dailyLimit) accepted++;
    let released = false;
    return {ok:true, release(){ if (!released) { released = true; inflight--; } }};
  };
  // Owner diagnostics uses the admission counter, not the rolling usage ledger.
  // Reading the counter never admits a request or moves the UTC bucket backwards.
  function status() {
    const now = clock();
    if (!Number.isFinite(now) || now < 0) return {dailyRequests:null, dailyLimit, paused:true, scope:"process_utc_day"};
    const currentDay = Math.floor(now / DAY_MS);
    return {dailyRequests:dailyLimit ? (currentDay > day ? 0 : accepted) : null, dailyLimit, paused, scope:"process_utc_day"};
  }
  return Object.freeze({acquire, status, paused, dailyLimit, priorityReserved, invalid:Object.freeze([...invalid])});
}
function createRouteWindow({requests = 20, windowMs = 60000, maxClients = 8192, clock = () => performance.now()} = {}) {
  if (![requests,windowMs,maxClients].every(value => Number.isSafeInteger(value) && value > 0))
    throw new RangeError("Expected positive route limit settings");
  const clients = new Map();
  let lastTime = 0;
  return function allow(key) {
    if (typeof key !== "string" || !key || key.length > 256) return false;
    const sample = clock();
    if (!Number.isFinite(sample) || sample < 0) return false;
    const now = lastTime = Math.max(lastTime, sample);
    const cutoff = now - windowMs;

    // Ordered by each client's last admission. Rejected requests never keep a bucket alive.
    for (const [client, times] of clients) {
      if (times.at(-1) > cutoff) break;
      clients.delete(client);
    }
    const times = clients.get(key);
    if (!times && clients.size >= maxClients) return false;

    const recent = times ? times.filter(time => time > cutoff) : [];
    if (recent.length >= requests) return false;
    recent.push(now);
    clients.delete(key);
    clients.set(key, recent);
    return true;
  };
}

module.exports = {createRequestGate,createRouteWindow};
