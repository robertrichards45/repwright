/* Spoken set check (2026-12-22, taking over Dot's voice set-logging fix). Coach may only log a set with numbers the
   person actually said or typed: the AI reads the request, but its reps and weight are checked here against the
   person's own words before anything is saved. This is validation of values, not language understanding: the AI
   still decides what the request means.
   Rules for a set the AI wants to log or correct:
   - every rep or weight number it gives must appear in the words (digits or number words, "175", "one seventy five");
   - every load-like number in the words must be used (a dropped "6" would otherwise save the planned reps);
   - a spoken unit (lb / kg) must agree with the unit used.
   Numbers that name a set, RIR/RPE or a time ("set 3", "2 RIR", "90 seconds") are not reps or weight.
   Works in the browser (window.RWSpokenNumbers) and in node (require). */
(function (root) {
  "use strict";
  const ONES = {zero:0, oh:0, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, eleven:11,
    twelve:12, thirteen:13, fourteen:14, fifteen:15, sixteen:16, seventeen:17, eighteen:18, nineteen:19};
  const TENS = {twenty:20, thirty:30, forty:40, fourty:40, fifty:50, sixty:60, seventy:70, eighty:80, ninety:90};
  const NOT_LOAD_BEFORE = /^(?:set|sets|rir|rpe|round|rounds|week|day|number|no|#)$/;
  const NOT_LOAD_AFTER = /^(?:rir|rpe|sets?|seconds?|secs?|s|minutes?|mins?|min|hours?|hrs?|percent|%|rounds?|in|reps?\s+in\s+reserve)$/;
  const UNIT = {lb:"lb", lbs:"lb", pound:"lb", pounds:"lb", kg:"kg", kgs:"kg", kilo:"kg", kilos:"kg", kilogram:"kg", kilograms:"kg"};

  function tokens(text) {
    return String(text || "").toLowerCase().normalize("NFKC")
      .replace(/(\d),(\d{3})/g, "$1$2")
      .replace(/(\d)\s*(lbs?|kgs?)\b/g, "$1 $2")
      .replace(/(\d)(x)(\d)/g, "$1 x $3")
      .replace(/[^a-z0-9.%#\s-]/g, " ").replace(/-/g, " ")
      .split(/\s+/).filter(Boolean);
  }

  // Reads number words starting at i: "six", "twenty two", "one hundred seventy five", "one seventy five",
  // "a hundred", "and a half". Returns {value, end} or null.
  function wordNumber(t, i) {
    let j = i, value = null;
    const take = () => {
      let v = null;
      if (t[j] === "a" && t[j + 1] === "hundred") { j += 2; return 100; }
      if (ONES[t[j]] !== undefined) { v = ONES[t[j]]; j++; }
      else if (TENS[t[j]] !== undefined) { v = TENS[t[j]]; j++; if (ONES[t[j]] !== undefined && ONES[t[j]] < 10) { v += ONES[t[j]]; j++; } }
      else return null;
      if (t[j] === "hundred") { j++; v *= 100; if (t[j] === "and") j++;
        const rest = take2(); if (rest !== null) v += rest; }
      return v;
    };
    const take2 = () => {
      if (ONES[t[j]] !== undefined && ONES[t[j]] > 0) { const v = ONES[t[j]]; j++; return v; }
      if (TENS[t[j]] !== undefined) { let v = TENS[t[j]]; j++; if (ONES[t[j]] !== undefined && ONES[t[j]] > 0 && ONES[t[j]] < 10) { v += ONES[t[j]]; j++; } return v; }
      return null;
    };
    value = take();
    if (value === null) return null;
    // "one seventy five" = 175, "two twenty five" = 225: a single digit followed by a tens word.
    if (value >= 1 && value <= 9 && j === i + 1 && (TENS[t[j]] !== undefined || (ONES[t[j]] >= 10))) {
      const save = j; const rest = take2();
      if (rest !== null && rest >= 10) value = value * 100 + rest; else j = save;
    }
    if (t[j] === "and" && t[j + 1] === "a" && t[j + 2] === "half") { value += 0.5; j += 3; }
    else if (t[j] === "point" && ONES[t[j + 1]] !== undefined && ONES[t[j + 1]] < 10) { value += ONES[t[j + 1]] / 10; j += 2; }
    return {value, end: j};
  }

  // Every number in the words, with whether it can be reps or weight, and any unit right after it.
  function numbers(text) {
    const t = tokens(text), out = [];
    for (let i = 0; i < t.length;) {
      let value = null, end = i + 1;
      const m = /^(\d+(?:\.\d+)?)(%)?$/.exec(t[i]);
      if (m) {
        value = Number(m[1]);
        if (m[2]) { out.push({value, load: false}); i = end; continue; }
        if (t[i + 1] === "and" && t[i + 2] === "a" && t[i + 3] === "half") { value += 0.5; end = i + 4; }
      } else {
        const w = wordNumber(t, i);
        if (w) { value = w.value; end = w.end; }
      }
      if (value === null) { i++; continue; }
      const before = t[i - 1] || "", after = t[end] || "", after2 = `${t[end] || ""} ${t[end + 1] || ""} ${t[end + 2] || ""}`.trim();
      const load = !NOT_LOAD_BEFORE.test(before) && !NOT_LOAD_AFTER.test(after) && !/^reps? in reserve/.test(after2);
      out.push({value, load, unit: UNIT[after] || undefined});
      i = end;
    }
    return out;
  }

  const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.01;

  // value: {reps?, weight?, unit?} the AI wants to save; words: what the person said or typed.
  // setUnit: the unit the set is in now (used when the AI gives no unit).
  // Returns {ok:true, reps?, weight?, unit?} (the values to save, as said) or {ok:false, say}.
  function checkSet(value, words, {setUnit} = {}) {
    const text = String(words || "").trim();
    if (!text) return {ok: true};
    const said = numbers(text);
    const loads = said.filter(n => n.load);
    const used = [], fixed = {};
    for (const [field, v] of [["reps", value?.reps], ["weight", value?.weight]]) {
      if (v === undefined || v === null || v === "") continue;
      // Reps must be the number said. A weight within half a unit of a number said is that number (the person's
      // own value is saved, never the AI's rounding of it).
      const hit = loads.find(n => !used.includes(n) && near(n.value, v)) ||
        (field === "weight" ? loads.find(n => !used.includes(n) && Math.abs(n.value - Number(v)) <= 0.5) : null);
      if (!hit) return {ok: false, say: `I didn’t hear ${field === "reps" ? `${v} reps` : `${v}`} in what you said, so nothing was logged. Say the set again, like “8 at 175”.`};
      used.push(hit);
      fixed[field] = hit.value;
    }
    const left = loads.filter(n => !used.includes(n));
    if (left.length) return {ok: false, say: `I heard ${left.map(n => n.value).join(" and ")} but couldn’t tell where ${left.length > 1 ? "they go" : "it goes"}, so nothing was logged. Say the reps and weight again, like “8 at 175”.`};
    const spokenUnit = said.find(n => n.unit && used.some(u => u === n))?.unit || said.find(n => n.unit)?.unit;
    const unit = value?.unit || setUnit;
    if (spokenUnit && value?.weight != null && unit && spokenUnit !== unit)
      return {ok: false, say: `That set is in ${unit}, but I heard ${spokenUnit}. Nothing was logged. Say the weight in ${unit}, or change the set’s unit on your iPhone.`};
    return {ok: true, ...fixed, ...(spokenUnit && value?.weight != null && !value?.unit ? {unit: spokenUnit} : {})};
  }

  // Free text (a set as the AI retold it) against the person's own words: the same reps/weight numbers, same units.
  function sameNumbers(retold, heard) {
    const a = numbers(retold).filter(n => n.load), b = numbers(heard).filter(n => n.load);
    if (a.length !== b.length) return false;
    const left = b.slice();
    for (const n of a) {
      const i = left.findIndex(m => near(m.value, n.value) && (!n.unit || !m.unit || n.unit === m.unit));
      if (i < 0) return false;
      left.splice(i, 1);
    }
    return true;
  }

  const api = {numbers, checkSet, sameNumbers};
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root && typeof root === "object") root.RWSpokenNumbers = api;
})(typeof window !== "undefined" ? window : undefined);
