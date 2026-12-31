/* BeyondRep meal plans: daily targets for a chosen plan type, optional carb cycling, and meals with portions built
   from the on-device food table. Pure functions; nothing here saves anything or calls AI.

   Sources for the numbers (estimates for healthy adults, not medical advice):
   - Resting energy: Mifflin-St Jeor (1990). Activity multipliers are the usual 1.2-1.725 range.
   - Contest prep: Helms, Aragon & Fitschen 2014 (J Int Soc Sports Nutr 11:20, PMID 24864135): lose ~0.5-1% of body
     weight a week; protein 2.3-3.1 g/kg lean mass; fat 15-30% of calories; carbohydrate the rest. Updated physique
     review (Roberts et al. 2020, PMC7052702): <=0.5%/week preferred for lean athletes, fat 10-25% (not very low for
     long), protein 1.8-2.7 g/kg; women: keep energy at or above ~30 kcal/kg lean mass when possible.
   - Diets and body composition: ISSN position stand 2017 (PMID 28630601): many macro splits work; a sustained
     deficit or surplus drives the change; higher protein helps keep muscle in a deficit.
   - Carb cycling (more carbohydrate on hard training days, less on rest days) has few controlled trials; here the
     weekly calories and protein stay the same, so it changes when carbohydrate is eaten, not the weekly balance.
   The app's floor of 1,200 kcal a day applies to every plan and day; contest prep is for adults only. */
(function (root) {
  "use strict";
  const LB = 0.45359237, FLOOR = 1200;
  const PLAN_TYPES = {
    fatloss:    {label:"Fat loss", blurb:"A steady deficit that keeps muscle: high protein, moderate fat.",
                 rate:-0.0075, proteinBw:2.0, proteinLbm:2.4, fatPct:.30},
    maintain:   {label:"Maintain", blurb:"Eat at maintenance with balanced macros.", rate:0, proteinBw:1.6, proteinLbm:2.0, fatPct:.30},
    gain:       {label:"Lean muscle gain", blurb:"A small surplus to build muscle with little fat gain.",
                 rate:.0025, proteinBw:1.8, proteinLbm:2.2, fatPct:.25},
    recomp:     {label:"Recomposition", blurb:"Slightly under maintenance with very high protein, to lose fat while building muscle.",
                 rate:null, calFactor:.95, proteinBw:2.0, proteinLbm:2.6, fatPct:.30},
    contest:    {label:"Contest prep", blurb:"Bodybuilding or physique prep: slow loss, very high protein, lower fat, carbs for training.",
                 rate:-0.005, proteinBw:2.3, proteinLbm:2.7, fatPct:.22, adultOnly:true},
    performance:{label:"Performance", blurb:"Fuel hard training: maintenance calories with more carbohydrate.",
                 rate:0, proteinBw:1.6, proteinLbm:2.0, fatPct:.25},
  };
  const RATES = {contest:[.005, .0075, .01], fatloss:[.005, .0075, .01]};
  const ACTIVITY = {sedentary:1.2, light:1.375, moderate:1.55, high:1.725};
  const r5 = n => Math.round(n / 5) * 5, r1 = n => Math.round(n);

  // Profile in the app's units: weightLb, heightIn, age, trainingSex, activity, daysPerWeek, bodyFatPct, goalWeightLb.
  function missingFor(p) {
    const out = [];
    if (!(Number(p?.weightLb) >= 70 && Number(p.weightLb) <= 700)) out.push("weight");
    if (!(Number(p?.heightIn) >= 48 && Number(p.heightIn) <= 96)) out.push("height");
    if (!(Number(p?.age) >= 13 && Number(p.age) <= 100)) out.push("age");
    return out;
  }
  function maintenance(p, measured) {
    if (Number.isFinite(measured) && measured >= FLOOR && measured <= 7000) return {kcal:r5(measured), source:"logged"};
    const kg = p.weightLb * LB, cm = p.heightIn * 2.54, sexAdj = p.trainingSex === "male" ? 5 : p.trainingSex === "female" ? -161 : -78;
    const bmr = 10 * kg + 6.25 * cm - 5 * p.age + sexAdj;
    // Daily activity outside workouts, plus a little per training day (capped), as the usual multiplier range.
    const days = Math.max(0, Math.min(7, Number(p.daysPerWeek) || 0));
    const factor = Math.min(1.9, (ACTIVITY[p.activity] || 1.375) + .025 * days);
    return {kcal:r5(bmr * factor), bmr:r5(bmr), factor:Math.round(factor * 1000) / 1000, source:"estimate"};
  }
  const leanKg = p => Number(p.bodyFatPct) >= 3 && Number(p.bodyFatPct) <= 60 ? p.weightLb * LB * (1 - p.bodyFatPct / 100) : null;

  // Daily targets for a plan type. opts: {rate (fraction of body weight per week, for fat loss or contest), measuredTdee,
  // style ("any"|"lowcarb"|"keto")}. Returns {ok, targets:{cal,protein,carbs,fat}, notes[], warnings[], ...} or {ok:false}.
  function targetsFor(type, profile, opts = {}) {
    const plan = PLAN_TYPES[type];
    if (!plan) return {ok:false, reason:"type"};
    const p = {...profile, weightLb:Number(profile?.weightLb), heightIn:Number(profile?.heightIn), age:Number(profile?.age), bodyFatPct:Number(profile?.bodyFatPct)};
    const missing = missingFor(p);
    if (missing.length) return {ok:false, reason:"missing", missing};
    if (p.age < 18 && (plan.adultOnly || plan.rate < 0)) return {ok:false, reason:"minor",
      message:"Fat-loss and contest-prep plans are for adults. Under 18, work from a doctor's or registered dietitian's targets."};
    const notes = [], warnings = [];
    const base = maintenance(p, opts.measuredTdee);
    const kg = p.weightLb * LB, lbm = leanKg(p);
    let rate = plan.rate;
    if (RATES[type] && RATES[type].includes(opts.rate)) rate = -opts.rate;
    let cal;
    if (plan.calFactor) cal = base.kcal * plan.calFactor;
    else {
      // 3,500 kcal per pound is a rough planning figure; the plan is adjusted from real weigh-ins later.
      const daily = rate * p.weightLb * 3500 / 7;
      cal = base.kcal + Math.max(-base.kcal * .25, Math.min(base.kcal * .15, daily));
    }
    if (type === "performance") cal = base.kcal * 1.05;
    let floor = FLOOR;
    if (p.trainingSex === "female" && lbm && rate < 0) {
      // Energy availability: ~30 kcal per kg lean mass after exercise, with a rough allowance for training days.
      const ea = 30 * lbm + (Number(p.daysPerWeek) || 3) * 300 / 7;
      if (cal < ea) { floor = Math.max(floor, ea); warnings.push("Raised to keep energy at about 30 kcal per kg of lean mass; lower intakes are linked to missed periods and lost bone."); }
    }
    if (cal < floor) { if (floor === FLOOR) warnings.push(`Kept at ${FLOOR.toLocaleString()} kcal, the app's lowest daily target; go lower only with a doctor or dietitian.`); cal = floor; }
    cal = r5(cal);
    // Protein from lean mass when body fat is known, else body weight (capped so a heavy frame doesn't over-shoot).
    const refKg = lbm ? null : Math.min(kg, Number(profile?.goalWeightLb) > 0 && Number(profile.goalWeightLb) < p.weightLb ? Math.max(Number(profile.goalWeightLb) * LB, kg * .8) : kg);
    let protein = lbm ? plan.proteinLbm * lbm : plan.proteinBw * refKg;
    protein = r5(Math.min(protein, 300, cal * .4 / 4));
    let fat = cal * plan.fatPct / 9;
    const minFat = .5 * kg;   // very low fat for long periods is advised against
    if (fat < minFat) fat = Math.min(minFat, cal * .35 / 9);
    if (opts.style === "keto") fat = (cal - protein * 4 - 25 * 4) / 9;
    else if (opts.style === "lowcarb") fat = Math.max(fat, (cal - protein * 4 - Math.min(130, (cal - protein * 4) / 4) * 4) / 9);
    fat = r1(Math.max(0, fat));
    let carbs = r5(Math.max(0, (cal - protein * 4 - fat * 9) / 4));
    if (opts.style === "keto") carbs = Math.min(carbs, 30);
    const kcal = r5(protein * 4 + carbs * 4 + fat * 9);
    if (base.source === "estimate") notes.push(`Starting estimate: about ${base.kcal.toLocaleString()} kcal to maintain (Mifflin-St Jeor × ${base.factor}). Weigh in a few times a week; the target is updated from what really happens.`);
    else notes.push(`Based on your logged food and weigh-ins: about ${base.kcal.toLocaleString()} kcal a day maintains your weight.`);
    if (rate < 0) notes.push(`Aims for about ${(Math.abs(rate) * 100).toFixed(rate * 100 % 1 ? 2 : 1).replace(/0$/, "")}% of body weight a week (${(Math.abs(rate) * p.weightLb).toFixed(1)} lb).`);
    if (rate > 0) notes.push(`Aims for about ${(rate * p.weightLb).toFixed(1)} lb gained a week.`);
    if (type === "contest") {
      notes.push(`Protein ${lbm ? `${plan.proteinLbm} g per kg of lean mass` : `${plan.proteinBw} g per kg of body weight (add body fat % to your profile to use lean mass)`}, fat ${Math.round(fat * 9 / kcal * 100)}% of calories, carbs the rest (Helms et al. 2014).`);
      warnings.push("Contest prep is hard on body and mind. Work with a coach or dietitian you trust, and get help early if food or your body starts to feel all-consuming.");
    }
    return {ok:true, type, label:plan.label, rate, maintenance:base, targets:{cal:kcal, protein, carbs, fat}, leanMassKg:lbm ? Math.round(lbm * 10) / 10 : null, notes, warnings};
  }

  // Carb cycling over the week. trainingDays: [{dow, sets}] (sets = planned working sets, used to find the hardest days).
  // High days: the two hardest training days (one if training 1-3 days); medium: other training days; low: rest days.
  // Weekly carbohydrate and protein stay the same; fat is a little higher on low days (about 10 g), lower on high days.
  // Every day keeps the app's floor: when the full swing would take a day under it, the swing is made smaller (down
  // to none, which is the plain daily target), and each day's calories come from its own final macros.
  function carbCycle(t, trainingDays, {highDays = null} = {}) {
    const days = [...new Map((trainingDays || []).filter(d => Number.isInteger(d?.dow) && d.dow >= 0 && d.dow <= 6).map(d => [d.dow, d])).values()];
    if (!days.length) return {ok:false, reason:"no-training-days", message:"Carb cycling follows your training days. Activate a plan or set training days per week first."};
    const ranked = days.slice().sort((a, b) => (b.sets || 0) - (a.sets || 0) || a.dow - b.dow);
    const nHigh = highDays ?? (days.length <= 3 ? 1 : 2);
    const high = new Set(ranked.slice(0, nHigh).map(d => d.dow)), train = new Set(days.map(d => d.dow));
    const byDow = Array.from({length:7}, (_, dow) => high.has(dow) ? "high" : train.has(dow) ? "medium" : "low");
    const count = k => byDow.filter(x => x === k).length, kinds = ["high", "medium", "low"].filter(k => count(k));
    const build = swing => {
      const w = {high:1 + .5 * swing, medium:1, low:1 - .5 * swing}, fatShift = {high:-10 * swing, medium:0, low:10 * swing};
      const unit = t.carbs * 7 / kinds.reduce((s, k) => s + count(k) * w[k], 0);
      const fatAdj = -kinds.reduce((s, k) => s + count(k) * fatShift[k], 0) / 7;   // keeps the weekly fat equal
      const types = {};
      for (const k of kinds) {
        const carbs = r5(unit * w[k]), fat = Math.max(0, r1(t.fat + fatShift[k] + fatAdj));
        types[k] = {type:k, protein:t.protein, carbs, fat, cal:r5(t.protein * 4 + carbs * 4 + fat * 9)};
      }
      return types;
    };
    let swing = 1, types = build(1);
    while (swing > 0 && kinds.some(k => types[k].cal < FLOOR)) { swing = Math.round((swing - .25) * 100) / 100; types = build(swing); }
    if (kinds.some(k => types[k].cal < FLOOR)) return {ok:false, reason:"floor",
      message:`These targets are too close to the app's lowest daily target (${FLOOR.toLocaleString()} kcal) to cycle carbs. Keep one daily target instead.`};
    const weekKcal = byDow.reduce((s, k) => s + types[k].cal, 0);
    return {ok:true, byDow, types, swing, weekAverage:{cal:r5(weekKcal / 7), carbs:r5(byDow.reduce((s, k) => s + types[k].carbs, 0) / 7)}};
  }
  // The day's targets: the carb-cycle day when cycling is on and all four saved goals still match the plan's, else
  // the saved goals (a goal changed by hand or by Coach turns the cycle's day targets off).
  function dayTargets(saved, plan, dow) {
    const cycle = plan?.carbCycle, t = plan?.targets || {};
    const same = ["cal", "protein", "carbs", "fat"].every(k => Number(saved?.[k]) === Number(t[k]));
    if (!cycle?.on || !Array.isArray(cycle.byDow) || !cycle.types || !same) return {...saved, dayType:null};
    const k = cycle.byDow[dow], d = cycle.types[k];
    return d ? {cal:d.cal, protein:d.protein, carbs:d.carbs, fat:d.fat, dayType:k} : {...saved, dayType:null};
  }

  // ---- Meals with portions from the food table ----
  // [table name, role, meals it suits ("b" breakfast, "m" main, "s" snack), diet ("vegan"|"vegetarian"|"pescatarian"|"meat"),
  //  allergens (RW.FOOD_EXCLUSIONS names), step (portion step in the food's own unit), max]
  const CATALOG = [
    ["Egg", "protein", "b", "vegetarian", ["eggs"], 1, 4], ["Liquid egg whites", "protein", "b", "vegetarian", ["eggs"], .25, 1.5],
    ["Greek yogurt, nonfat", "protein", "bs", "vegetarian", ["milk"], .25, 2], ["Cottage cheese, 2%", "protein", "bs", "vegetarian", ["milk"], .25, 1.5],
    ["Whey protein", "protein", "bs", "vegetarian", ["milk"], .5, 2], ["Turkey bacon", "protein", "b", "meat", [], 1, 4],
    ["Chicken breast, cooked", "protein", "m", "meat", [], .5, 10], ["Ground turkey, cooked", "protein", "m", "meat", [], .5, 8],
    ["Ground beef 90/10, cooked", "protein", "m", "meat", [], .5, 8], ["Steak (sirloin), cooked", "protein", "m", "meat", [], .5, 9],
    ["Salmon, cooked", "protein", "m", "pescatarian", ["fish"], .5, 8], ["Tilapia, cooked", "protein", "m", "pescatarian", ["fish"], .5, 9],
    ["Shrimp, cooked", "protein", "m", "pescatarian", ["shellfish"], .5, 9], ["Tuna, canned in water", "protein", "ms", "pescatarian", ["fish"], .5, 6],
    ["Pork chop, cooked", "protein", "m", "meat", [], .5, 8], ["Turkey breast, deli", "protein", "s", "meat", [], .5, 6],
    ["Tofu, firm", "protein", "m", "vegan", ["soy"], .5, 10], ["Lentils, cooked", "protein", "m", "vegan", [], .25, 2],
    ["Black beans, cooked", "carb", "m", "vegan", [], .25, 1.5], ["Chickpeas, cooked", "carb", "m", "vegan", [], .25, 1.5],
    ["Oatmeal, cooked", "carb", "b", "vegan", ["oats", "gluten"], .25, 2.5], ["Whole wheat toast", "carb", "b", "vegan", ["wheat", "gluten"], 1, 3],
    ["English muffin", "carb", "b", "vegan", ["wheat", "gluten"], 1, 2], ["Bagel", "carb", "b", "vegan", ["wheat", "gluten"], .5, 1],
    ["White rice, cooked", "carb", "m", "vegan", [], .25, 3], ["Brown rice, cooked", "carb", "m", "vegan", [], .25, 3],
    ["Quinoa, cooked", "carb", "m", "vegan", [], .25, 2.5], ["Pasta, cooked", "carb", "m", "vegan", ["wheat", "gluten"], .25, 3],
    ["Whole-wheat pasta, cooked", "carb", "m", "vegan", ["wheat", "gluten"], .25, 3], ["Baked potato", "carb", "m", "vegan", [], .5, 2],
    ["Sweet potato", "carb", "m", "vegan", [], .5, 2], ["Corn tortilla", "carb", "m", "vegan", [], 1, 4],
    ["Banana", "carb", "bs", "vegan", [], .5, 2], ["Apple", "carb", "s", "vegan", [], 1, 2], ["Blueberries", "carb", "bs", "vegan", [], .25, 1.5],
    ["Strawberries", "carb", "bs", "vegan", [], .5, 2], ["Orange", "carb", "s", "vegan", [], 1, 2],
    ["Broccoli, cooked", "veg", "m", "vegan", [], .5, 2], ["Green beans", "veg", "m", "vegan", [], .5, 2], ["Spinach, raw", "veg", "bm", "vegan", [], 1, 3],
    ["Bell pepper", "veg", "m", "vegan", [], .5, 1], ["Carrot", "veg", "ms", "vegan", [], 1, 2], ["Cucumber", "veg", "ms", "vegan", [], .5, 1],
    ["Olive oil", "fat", "m", "vegan", [], .5, 3], ["Avocado", "fat", "bm", "vegan", [], .25, 1], ["Almonds", "fat", "s", "vegan", ["tree nuts"], .5, 2],
    ["Walnuts", "fat", "bs", "vegan", ["tree nuts"], .5, 2], ["Peanut butter", "fat", "bs", "vegan", ["peanuts"], .5, 3],
    ["Cheddar cheese", "fat", "m", "vegetarian", ["milk"], .5, 2], ["Pumpkin seeds", "fat", "s", "vegan", [], .5, 2],
  ];
  const DIET_OK = {any:["vegan", "vegetarian", "pescatarian", "meat"], vegetarian:["vegan", "vegetarian"], vegan:["vegan"], pescatarian:["vegan", "vegetarian", "pescatarian"]};
  // Seeded choice so "Build another" gives a different plan and the same seed gives the same plan.
  function rng(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  function pick(list, rand, avoid = new Set()) { const fresh = list.filter(x => !avoid.has(x.n)); const from = fresh.length ? fresh : list; return from.length ? from[Math.floor(rand() * from.length)] : null; }

  // Which meals are snacks: 4 a day is breakfast, meal, snack, meal; 5 adds a mid-morning snack; 6 an evening one.
  const SLOTS = {1:["m"], 2:["b", "m"], 3:["b", "m", "m"], 4:["b", "m", "s", "m"], 5:["b", "s", "m", "s", "m"], 6:["b", "s", "m", "s", "m", "s"]};
  const slotOf = (i, n) => (SLOTS[n] || SLOTS[3])[i] || "m";
  // One meal's targets: a snack gets about 60% of a meal; carbs weighted toward the meal around training.
  function mealTargets(day, count, {trainingMeal = null} = {}) {
    const size = Array.from({length:count}, (_, i) => slotOf(i, count) === "s" ? .6 : 1);
    const carbW = size.map((x, i) => x * (trainingMeal == null ? 1 : i === trainingMeal || i === trainingMeal + 1 ? 1.4 : .8));
    const total = a => a.reduce((x, y) => x + y, 0), S = total(size), C = total(carbW);
    return size.map((x, i) => ({protein:day.protein * x / S, carbs:day.carbs * carbW[i] / C, fat:day.fat * x / S}));
  }
  // Build meals for one day. table: (name) => {n, base, per:[kcal, p, c, f, fiber]}. Returns {meals:[{items, totals}], totals}.
  function buildDay(day, {count = 3, diet = "any", exclusions = [], avoid = [], seed = 1, table, used = new Set(), style = "any"} = {}) {
    const rand = rng(seed), banned = new Set(exclusions), words = avoid.map(a => String(a).toLowerCase()).filter(Boolean);
    const foods = CATALOG.map(([n, role, slots, kind, allergens, step, max]) => ({n, role, slots, kind, allergens, step, max, t:table(n)}))
      .filter(f => f.t && DIET_OK[diet || "any"].includes(f.kind) && !f.allergens.some(a => banned.has(a)) && !words.some(w => f.n.toLowerCase().includes(w)))
      .filter(f => style !== "keto" || f.role !== "carb");
    const of = (role, slot) => { const here = foods.filter(f => f.role === role && f.slots.includes(slot)); return here.length ? here : foods.filter(f => f.role === role); };
    const MACRO = {protein:1, carbs:2, fat:3}, ROLE = {protein:"protein", carbs:"carb", fat:"fat"};
    const targets = mealTargets(day, count, {trainingMeal:count >= 3 ? SLOTS[count]?.indexOf("m") ?? 1 : null});
    const sumOf = (items, k) => items.reduce((s, x) => s + x.food.t.per[k] * x.amount, 0);
    const units = (f, grams, k) => { const per = f.t.per[k]; if (!(per > 0)) return 0; return Math.min(f.max, Math.max(f.step, Math.round(grams / per / f.step) * f.step)); };
    const built = [];
    for (let i = 0; i < count; i++) {
      const slot = slotOf(i, count), want = targets[i], items = [];
      const add = (f, amount) => { if (f && amount > 0) { items.push({food:f, amount}); used.add(f.n); } };
      const protein = pick(of("protein", slot), rand, used);
      if (protein) add(protein, units(protein, want.protein * .85, 1));
      const carb = style === "keto" ? null : pick(of("carb", slot), rand, used);
      if (carb) add(carb, units(carb, Math.max(0, want.carbs - sumOf(items, 2)), 2));
      if (slot === "m") { const veg = pick(of("veg", "m"), rand, used); if (veg) add(veg, Math.min(veg.max, veg.step * 2)); }
      const fatLeft = want.fat - sumOf(items, 3);
      if (fatLeft > 4) { const fat = pick(of("fat", slot), rand, used); if (fat) add(fat, units(fat, fatLeft, 3)); }
      built.push({slot, items, want});
    }
    // Top up across the day, one portion step at a time: protein first, then carbs, then fat. A food at its usual
    // most gets company: a second food of that kind in the meal that has the least of it.
    const slack = {protein:8, carbs:12, fat:5};
    for (const k of ["protein", "carbs", "fat"]) {
      if (k === "carbs" && style === "keto") continue;
      for (let guard = 0; guard < 60; guard++) {
        const short = day[k] - built.reduce((s, m) => s + sumOf(m.items, MACRO[k]), 0);
        if (short <= slack[k]) break;
        const grow = built.flatMap(m => m.items.filter(x => x.food.role === ROLE[k] && x.amount + x.food.step <= x.food.max).map(x => ({m, x})))
          .sort((a, b) => sumOf(a.m.items, MACRO[k]) - sumOf(b.m.items, MACRO[k]))[0];
        if (grow) { grow.x.amount = Math.round((grow.x.amount + grow.x.food.step) * 100) / 100; continue; }
        const meal = built.slice().sort((a, b) => sumOf(a.items, MACRO[k]) - sumOf(b.items, MACRO[k]))[0];
        const have = new Set(meal.items.map(x => x.food.n));
        const extra = pick(of(ROLE[k], meal.slot).filter(f => !have.has(f.n)), rand, used);
        if (!extra) break;
        meal.items.push({food:extra, amount:units(extra, Math.min(short, day[k] / count), MACRO[k])}); used.add(extra.n);
      }
    }
    // Starches, dairy and nuts bring protein too: over by more than 10%, trim the protein foods back a step at a time.
    for (let guard = 0; guard < 40; guard++) {
      if (built.reduce((s, m) => s + sumOf(m.items, 1), 0) <= day.protein * 1.1) break;
      const cut = built.flatMap(m => m.items.filter(x => x.food.role === "protein" && x.amount - x.food.step >= x.food.step))
        .sort((a, b) => b.food.t.per[1] * b.amount - a.food.t.per[1] * a.amount)[0];
      if (!cut) break;
      cut.amount = Math.round((cut.amount - cut.food.step) * 100) / 100;
    }
    // Over by more than 8% of calories: trim the biggest starch or fat portions back.
    for (let guard = 0; guard < 40; guard++) {
      const cal = built.reduce((s, m) => s + sumOf(m.items, 0), 0);
      if (cal <= day.cal * 1.08) break;
      const cut = built.flatMap(m => m.items.filter(x => (x.food.role === "carb" || x.food.role === "fat") && x.amount - x.food.step >= x.food.step))
        .sort((a, b) => b.food.t.per[0] * b.amount - a.food.t.per[0] * a.amount)[0];
      if (!cut) break;
      cut.amount = Math.round((cut.amount - cut.food.step) * 100) / 100;
    }
    const meals = built.map(({slot, items, want}) => {
      const sum = k => sumOf(items, k);
      return {slot, items:items.map(x => ({name:x.food.n, amount:Math.round(x.amount * 100) / 100, unit:x.food.t.base})),
        totals:{cal:r1(sum(0)), protein:r1(sum(1)), carbs:r1(sum(2)), fat:r1(sum(3))}, target:{protein:r1(want.protein), carbs:r1(want.carbs), fat:r1(want.fat)}};
    });
    const totals = ["cal", "protein", "carbs", "fat"].reduce((o, k) => ({...o, [k]:r1(meals.reduce((s, m) => s + m.totals[k], 0))}), {});
    return {meals, totals};
  }
  // A whole plan: one day per day type when carb cycling, else `days` days, each with different foods where possible.
  function buildPlan(targetsOrCycle, opts = {}) {
    const used = new Set(), seed = Number(opts.seed) || 1;
    if (targetsOrCycle?.types) {
      const out = {};
      for (const [k, d] of Object.entries(targetsOrCycle.types)) if (targetsOrCycle.byDow.includes(k)) out[k] = buildDay(d, {...opts, seed:seed + k.length * 7919, used});
      return {byType:out};
    }
    const days = Math.max(1, Math.min(14, Math.trunc(Number(opts.days) || 1)));
    return {days:Array.from({length:days}, (_, i) => buildDay(targetsOrCycle, {...opts, seed:seed + i * 7919, used:i % 3 ? used : (used.clear(), used)}))};
  }
  function schedulePortions(plan, {days, startDow, cycle, targets}={}) {
    if (!Number.isInteger(days) || days < 1 || days > 14) return null;
    if (plan?.byType && cycle?.byDow?.length===7 && Number.isInteger(startDow) && startDow>=0 && startDow<=6) {
      const ordered=Array.from({length:days},(_,i)=>{
        const kind=cycle.byDow[(startDow+i)%7], day=plan.byType[kind];
        return day && {...day, kind, target:cycle.types[kind]};
      });
      return ordered.every(Boolean)?ordered:null;
    }
    return plan?.days?.length===days?plan.days.map(day=>({...day,target:targets})):null;
  }
  const portionEligible = (name,unit,{diet="any",exclusions=[],avoid=[]}={},table) => {
    const food=CATALOG.find(c=>c[0]===name), entry=table?.(name);
    if(!food||!entry||entry.base!==unit||!DIET_OK[diet]?.includes(food[3]))return false;
    const banned=new Set(exclusions), words=avoid.map(a=>String(a).toLowerCase()).filter(Boolean);
    return !food[4].some(a=>banned.has(a))&&!words.some(w=>name.toLowerCase().includes(w));
  };
  // Persist only a complete, bounded plan, using the exact foods and quantities from its preview.
  function validPortionDays(days, dayCount, mealCount, table, preferences) {
    const macro = t => t && ["cal","protein","carbs","fat"].every(k=>Number.isFinite(t[k])&&t[k]>=0&&t[k]<=20000);
    return Array.isArray(days)&&days.length===dayCount&&days.every(d=>
      macro(d?.totals)&&macro(d?.target)&&(!d.kind||["high","medium","low"].includes(d.kind))&&
      Array.isArray(d.meals)&&d.meals.length===mealCount&&d.meals.every(m=>
        ["b","m","s"].includes(m?.slot)&&macro(m.totals)&&Array.isArray(m.items)&&m.items.length>0&&m.items.length<=60&&
        m.items.every(i=>typeof i?.name==="string"&&typeof i.unit==="string"&&Number.isFinite(i.amount)&&i.amount>0&&i.amount<=100&&
          portionEligible(i.name,i.unit,preferences,table))));
  }
  const api = {PLAN_TYPES, RATES, FLOOR, targetsFor, maintenance, carbCycle, dayTargets, buildDay, buildPlan, schedulePortions, validPortionDays, CATALOG, missingFor};
  if (typeof module === "object" && module.exports) module.exports = api; else root.RWMealPlan = api;
})(typeof window !== "undefined" ? window : globalThis);
