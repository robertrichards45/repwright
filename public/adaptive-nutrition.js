// Adaptive nutrition: estimate daily energy expenditure from what the person logged and how their weight moved,
// then suggest a calorie target for their goal. Pure functions; nothing here saves anything. A suggestion is only a
// proposal: the app saves a new target only after the person reviews and confirms it.
//
// Method (the energy-balance approach adaptive trackers use): over the last 21 days, average intake on
// well-logged days, fit a straight line through the weigh-ins, and convert the weight change to energy at about
// 3,500 kcal per pound. Expenditure = average intake − (weight change per day × 3,500).
(function (root) {
  "use strict";
  const KCAL_PER_LB = 3500;
  const DAY = 864e5;
  const FLOOR = 1200;            // Same floor as Coach target changes; lower needs a doctor or dietitian.
  const MAX_STEP = 300;          // One suggestion never moves the target more than this; adjust gradually.
  const validDay = d => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
  const dayNum = d => Math.round(Date.parse(d + "T12:00:00Z") / DAY);
  const num = v => (v === null || v === "" || v === undefined) ? NaN : Number(v);

  // food: {"YYYY-MM-DD":[entries]}, body: [{date, weight (lb)}], today: "YYYY-MM-DD" (excluded: still in progress).
  function estimate(food, body, today, windowDays = 21) {
    if (!validDay(today)) return {ok:false, reason:"date"};
    const end = dayNum(today), start = end - windowDays;
    const days = [];
    for (const [day, items] of Object.entries(food || {})) {
      if (!validDay(day) || !Array.isArray(items) || !items.length) continue;
      const n = dayNum(day);
      if (n < start || n >= end) continue;
      let cal = 0, known = 0;
      for (const f of items) { const c = num(f?.cal); if (Number.isFinite(c) && c >= 0) { cal += c; known++; } }
      if (known) days.push({day, cal});
    }
    // Days far below the person's usual logging are usually partly logged; leave them out of the average.
    const sorted = days.map(d => d.cal).sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    const kept = days.filter(d => d.cal >= median * 0.5 && d.cal >= 500);
    const weighIns = (Array.isArray(body) ? body : [])
      .filter(b => validDay(b?.date) && Number.isFinite(num(b.weight)) && num(b.weight) >= 20 && num(b.weight) <= 1500)
      .map(b => ({x:dayNum(b.date), y:num(b.weight)})).filter(p => p.x >= start && p.x <= end);
    const span = weighIns.length ? Math.max(...weighIns.map(p => p.x)) - Math.min(...weighIns.map(p => p.x)) : 0;
    const needs = {days:Math.max(0, 10 - kept.length), weighIns:Math.max(0, 4 - weighIns.length), spanDays:Math.max(0, 10 - span)};
    if (needs.days || needs.weighIns || needs.spanDays)
      return {ok:false, reason:"data", needs, loggedDays:kept.length, weighIns:weighIns.length, spanDays:span};
    const mx = weighIns.reduce((a, p) => a + p.x, 0) / weighIns.length, my = weighIns.reduce((a, p) => a + p.y, 0) / weighIns.length;
    const sxx = weighIns.reduce((a, p) => a + (p.x - mx) ** 2, 0);
    const slope = sxx ? weighIns.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / sxx : 0; // lb per day
    const avgIntake = kept.reduce((a, d) => a + d.cal, 0) / kept.length;
    const tdee = avgIntake - slope * KCAL_PER_LB;
    if (!(tdee >= 1000 && tdee <= 6000))
      return {ok:false, reason:"fit", loggedDays:kept.length, weighIns:weighIns.length, spanDays:span,
        avgIntake:Math.round(avgIntake), ratePerWeekLb:Math.round(slope * 7 * 10) / 10};
    const confidence = kept.length >= 18 && weighIns.length >= 8 && span >= 17 ? "high"
      : kept.length >= 13 && weighIns.length >= 5 && span >= 12 ? "medium" : "low";
    return {ok:true, tdee:Math.round(tdee / 10) * 10, avgIntake:Math.round(avgIntake), ratePerWeekLb:Math.round(slope * 7 * 10) / 10,
      loggedDays:kept.length, weighIns:weighIns.length, spanDays:span, confidence, windowDays};
  }

  function goalOf(goals) {
    const list = Array.isArray(goals) ? goals : [];
    if (list.includes("fatloss")) return "lose";
    if (list.includes("muscle") || list.includes("bodybuilding")) return "gain";
    return "maintain";
  }

  // current: today's calorie target (0 = none). Returns {target, label, change} or {none:reason}.
  function suggest(est, {goals, current = 0, age} = {}) {
    if (!est?.ok) return {none:"estimate"};
    const years = Number(age);
    if (Number.isFinite(years) && years > 0 && years < 18) return {none:"age"};
    const goal = goalOf(goals);
    const offset = goal === "lose" ? -Math.min(500, Math.round(est.tdee * 0.2)) : goal === "gain" ? 250 : 0;
    let target = est.tdee + offset;
    const cur = Number(current) > 0 ? Number(current) : 0;
    if (cur) target = Math.max(cur - MAX_STEP, Math.min(cur + MAX_STEP, target));
    target = Math.max(FLOOR, Math.round(target / 50) * 50);
    const label = goal === "lose" ? "fat loss (about 20% below your estimated burn, at most 500 kcal)"
      : goal === "gain" ? "muscle gain (about 250 kcal above your estimated burn)" : "maintaining your weight";
    if (cur && Math.abs(target - cur) < 75) return {none:"onTrack", target:cur, goal, label};
    return {target, goal, label, change:cur ? target - cur : null, limited:cur ? Math.abs(est.tdee + offset - cur) > MAX_STEP : false};
  }

  // Coach questions about expenditure or adjusting the calorie target. Returns {kind:"burn"|"adjust"} or null.
  function parseEnergyQuestion(text) {
    const t = String(text || "").toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
    if (t.length > 160 || /\b(set|change|make|put)\b.*\b(to|at)\s*\d/.test(t)) return null; // explicit numbers go to target changes
    if (/\b(tdee|maintenance calories|calories (do|did) i burn|how (much|many calories) (do|did) i burn|my (daily )?(burn|expenditure)|energy (estimate|expenditure))\b/.test(t)) return {kind:"burn"};
    if (/\b(should i|do i need to|is it time to) (change|adjust|raise|lower|increase|decrease|update) my (calorie|calories|calorie target|calorie goal|intake)\b/.test(t)
      || /\b(am i eating (enough|too much)|what should my calories be|how many calories should i (eat|have))\b/.test(t)) return {kind:"adjust"};
    return null;
  }

  const api = {estimate, suggest, goalOf, parseEnergyQuestion, KCAL_PER_LB, FLOOR, MAX_STEP};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWAdaptive = api;
})(typeof window !== "undefined" ? window : globalThis);
