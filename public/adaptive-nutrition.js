// Adaptive nutrition: estimate daily energy expenditure from what the person logged and how their weight moved,
// then suggest a calorie target for their goal. Pure functions; nothing here saves anything. A suggestion is only a
// proposal: the app saves a new target only after the person reviews and confirms it.
//
// Approximate retrospective energy balance over 21 or 28 days. A fixed energy-per-pound
// conversion is a rough heuristic, not a dynamic model or a measured expenditure.
// PMID 22257646: the energy content of weight change depends on time and composition.
(function (root) {
  "use strict";
  const N=typeof module==="object"&&module.exports?require("./nutrition-review"):root.RWNutritionReview;
  const KCAL_PER_LB = 3500;
  const DAY = 864e5;
  const FLOOR = 1200;            // Same floor as Coach target changes; lower needs a doctor or dietitian.
  const MAX_STEP = 200;
  const validDay = d => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  const dayNum = d => Math.round(Date.parse(d + "T12:00:00Z") / DAY);

  // food: {"YYYY-MM-DD":[entries]}, body: [{date, weight (lb)}], today: "YYYY-MM-DD" (excluded: still in progress).
  function estimate(food, body, today, windowDays = 21, completeDates=[]) {
    if (!validDay(today)||![21,28].includes(windowDays)) return {ok:false, reason:"date"};
    const end = dayNum(today), start = end - windowDays;
    const selected=new Set(Array.isArray(completeDates)?completeDates:[]);
    const days = [];
    for (const [day, items] of Object.entries(food || {})) {
      if (!selected.has(day)||!validDay(day) || !Array.isArray(items) || !items.length) continue;
      const n = dayNum(day);
      if (n < start || n >= end) continue;
      let facts;
      try{facts=N.dayFacts(items,{includeReviewedZero:true});}catch{continue;}
      if(!facts.unknown.cal&&Number.isFinite(facts.totals.cal))days.push({day,cal:facts.totals.cal,estimated:facts.estimated});
    }
    // Explicitly completed days only; a low recorded total is not silently replaced or inferred incomplete.
    const kept=days;
    const raw=(Array.isArray(body)?body:[]).filter(b=>validDay(b?.date)&&Number.isFinite(b.weight)&&b.weight>=20&&b.weight<=1500&&dayNum(b.date)>=start&&dayNum(b.date)<=end);
    const countByDate=new Map();
    for(const row of raw)countByDate.set(row.date,(countByDate.get(row.date)||0)+1);
    const ordered=raw.filter(row=>countByDate.get(row.date)===1).sort((a,b)=>a.date.localeCompare(b.date));
    const latest=ordered.at(-1);
    const method=latest?.measurementMeta?.weight?.method;
    const weighIns=["scale","clinical"].includes(method)?ordered.filter(row=>row.measurementMeta?.weight?.method===method).map(row=>({x:dayNum(row.date),y:row.weight})):[];
    const span = weighIns.length ? Math.max(...weighIns.map(p => p.x)) - Math.min(...weighIns.map(p => p.x)) : 0;
    const needs = {days:Math.max(0, Math.ceil(windowDays*2/3) - kept.length), weighIns:Math.max(0, 5 - weighIns.length), spanDays:Math.max(0, Math.ceil(windowDays*2/3) - span),
      recentDays:Math.max(0,4-kept.filter(day=>dayNum(day.day)>=end-7).length),recentWeight:!weighIns.some(point=>point.x>=end-7)};
    if (needs.days || needs.weighIns || needs.spanDays||needs.recentDays||needs.recentWeight)
      return {ok:false, reason:"data", needs, loggedDays:kept.length, weighIns:weighIns.length, spanDays:span};
    const mx = weighIns.reduce((a, p) => a + p.x, 0) / weighIns.length, my = weighIns.reduce((a, p) => a + p.y, 0) / weighIns.length;
    const sxx = weighIns.reduce((a, p) => a + (p.x - mx) ** 2, 0);
    const slope = sxx ? weighIns.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / sxx : 0; // lb per day
    const avgIntake = kept.reduce((a, d) => a + d.cal, 0) / kept.length;
    const tdee = avgIntake - slope * KCAL_PER_LB;
    const rate=slope*7;
    if (!(tdee >= 1200 && tdee <= 6000)||avgIntake<FLOOR||Math.abs(rate)>Math.min(2,my*.01))
      return {ok:false, reason:"fit", loggedDays:kept.length, weighIns:weighIns.length, spanDays:span,
        avgIntake:Math.round(avgIntake), ratePerWeekLb:Math.round(slope * 7 * 10) / 10};
    const coverage=kept.length>=Math.ceil(windowDays*.85)&&weighIns.length>=8&&span>=windowDays-4?"more complete":"adequate";
    return {ok:true, tdee:Math.round(tdee / 100) * 100, avgIntake:Math.round(avgIntake), ratePerWeekLb:Math.round(rate * 10) / 10,
      loggedDays:kept.length,weighIns:weighIns.length,spanDays:span,coverage,windowDays,latestWeightLb:weighIns.at(-1).y,
      estimatedEntries:kept.reduce((total,day)=>total+day.estimated,0)};
  }

  function goalOf(goals) {
    const list = Array.isArray(goals) ? goals : [];
    if (["fatloss","cut"].includes(list[0])) return "lose";
    if (["muscle","bodybuilding","bulk"].includes(list[0])) return "gain";
    return "maintain";
  }

  // current: today's calorie target (0 = none). Returns {target, label, change} or {none:reason}.
  function suggest(est, {goals, current = 0, age,eligible=false,heightIn,today,lastChangeDate} = {}) {
    if (!est?.ok) return {none:"estimate"};
    const years = Number(age);
    if(!Number.isInteger(years)||years<18||years>120||eligible!==true)return {none:"age"};
    if(validDay(today)&&validDay(lastChangeDate)&&dayNum(today)-dayNum(lastChangeDate)<7)return {none:"recentChange"};
    const goal = goalOf(goals);
    const height=Number(heightIn);
    // Adult BMI screening categories apply from age 20. Use this solely
    // as a conservative screening rule for automatic cuts.
    if(goal==="lose"&&(years<20||!(height>0)||!(est.latestWeightLb>0)||703*est.latestWeightLb/(height*height)<18.5||est.tdee<1500))return {none:"goal"};
    const offset=goal==="lose"?-Math.min(250,Math.round(est.tdee*.1)):goal==="gain"?150:0;
    let target=Math.round((est.tdee+offset)/50)*50;
    const cur = Number(current) > 0 ? Number(current) : 0;
    if(cur&&(cur<FLOOR||cur>6000))return {none:"current"};
    if (cur) target = Math.max(cur - MAX_STEP, Math.min(cur + MAX_STEP, target));
    if(target<FLOOR)return {none:"goal"};
    const label = goal === "lose" ? "fat-loss goal" : goal === "gain" ? "muscle-gain goal" : "maintenance or general fueling";
    if (cur && Math.abs(target - cur) < 75) return {none:"onTrack", target:cur, goal, label};
    return {target, goal, label, change:cur ? target - cur : null, limited:cur ? Math.abs(est.tdee + offset - cur) > MAX_STEP : false};
  }

  // Coach questions about expenditure or adjusting the calorie target. Returns {kind:"burn"|"adjust"} or null.
  function parseEnergyQuestion(text) {
    const t = String(text || "").toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
    if (t.length > 160 || /\b(set|change|make|put)\b.*\b(to|at)\s*\d/.test(t)) return null; // explicit numbers go to target changes
    if (/\b(tdee|maintenance calories|calories (do|did) i burn|how (much|many calories) (do|did) i burn|my (daily |estimated )?(burn|expenditure)|energy (estimate|expenditure)|estimated daily burn)\b/.test(t)) return {kind:"burn"};
    if (/\b(should i|do i need to|is it time to) (change|adjust|raise|lower|increase|decrease|update) my (calorie|calories|calorie target|calorie goal|intake)\b/.test(t)
      || /\b(am i eating (enough|too much)|what should my calories be|how (many calories|much) should i (eat|have)|do i need (more|fewer|less) calories|adjust my daily calorie target)\b/.test(t)) return {kind:"adjust"};
    return null;
  }
  const limitation="This is a rough estimate from recorded food and a comparable weight trend. Water changes, unrecorded food and changing energy costs can affect it.";
  function describe(est,{showEstimate=true,weightUnit="lb"}={}){
    if(!est?.ok){
      if(est?.reason==="data")return `Insufficient confirmed records: ${est.loggedDays} complete food days and ${est.weighIns} comparable weigh-ins spanning ${est.spanDays} days. Use a 21- or 28-day review, mark your completed days and record regular scale weights, including the recent week.`;
      if(est?.reason==="fit")return "The recorded intake and weight trend cannot support a reliable estimate. Review the records and any unusual changes before adjusting your target.";
      return "Choose a completed 21- or 28-day review.";
    }
    const unit=weightUnit==="kg"?"kg":"lb";
    const rate=Math.round(est.ratePerWeekLb*(unit==="kg" ? .45359237 : 1)*10)/10;
    return `${showEstimate?`Estimated daily energy use: about ${est.tdee.toLocaleString()} kcal. `:""}Recorded average: ${est.avgIntake.toLocaleString()} kcal over ${est.loggedDays} confirmed days. ${est.weighIns} comparable weights spanning ${est.spanDays} days; estimated weight trend ${rate>0?"+":""}${rate} ${unit}/week. ${est.estimatedEntries?est.estimatedEntries+" food entries were estimates. ":""}${limitation}`;
  }
  function proposalMessage(suggestion){
    if(suggestion?.target&&!suggestion.none)return `Review a daily target of ${suggestion.target.toLocaleString()} kcal for your ${suggestion.label}.${suggestion.limited?" The proposed change is limited to 200 kcal from your saved target.":""}`;
    return {onTrack:"Your current target is close to the estimated goal; continue reviewing your records.",
      recentChange:"You recently reviewed a calorie change. Recheck the trend next week before another adaptive adjustment.",
      goal:"The recorded information does not support a personalized calorie reduction. Review your fitness profile or discuss your goal with a qualified professional.",
      current:"Review your current target in the fitness profile before considering an adaptive change.",
      age:"Personalized suggestions require an eligible adult profile and a confirmed review.",
      estimate:"No target suggestion is available without a usable estimate."}[suggestion?.none]||"No target suggestion is available.";
  }
  function evidenceSignature({food,body,today,windowDays,completeDates,goal,age,heightIn,goals}){
    const dates=[...new Set(completeDates||[])].sort();
    const start=validDay(today)?dayNum(today)-windowDays:0;
    const weights=(body||[]).filter(row=>validDay(row?.date)&&dayNum(row.date)>=start&&row.date<=today)
      .map(row=>[row.date,row.weight??null,row.measurementMeta?.weight?.method??null])
      .sort((a,b)=>a[0].localeCompare(b[0]));
    return JSON.stringify({today,windowDays,goal,age:Number(age),heightIn:Number(heightIn)||0,goals:goals||[],dates,
      weights,food:dates.map(date=>[date,food?.[date]||[]])});
  }

  const api = {estimate, suggest, goalOf, parseEnergyQuestion,describe,proposalMessage,evidenceSignature,limitation,KCAL_PER_LB,FLOOR,MAX_STEP};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWAdaptive = api;
})(typeof window !== "undefined" ? window : globalThis);
