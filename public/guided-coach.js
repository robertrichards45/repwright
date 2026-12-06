(function(root) {
  const smallNumbers = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
  const readNumber = value => /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : smallNumbers.indexOf(value);

  function parse(input) {
    const text = input.trim().toLowerCase().replace(/^[\s]*(?:okay|ok|hey) coach[,.:]?\s+/, "").replace(/[.!?]+$/, "").replaceAll("’", "'");
    if (/^(?:confirm|confirm set|confirm weight|confirm change|save that weight|yes save it)$/.test(text)) return {type:"confirm"};
    if (/^(?:cancel|keep the current weight|never mind)$/.test(text)) return {type:"cancel"};
    if (/^(?:next|what(?:'s| is) next|next set)$/.test(text)) return {type:"next"};
    if (/^(?:that (?:was|felt) |it (?:was|felt) )?(?:too )?(?:easy|hard)$/.test(text)) return {type:"effort", easy:text.endsWith("easy")};
    if (/^(?:that (?:was|felt) )?(?:about right|just right)$/.test(text)) return {type:"effort", easy:null};
    const duration = /^(?:i did |log |finished )?(\d+(?:\.\d+)?|[a-z]+) minutes?(?: of cardio)?$/.exec(text);
    if (duration && readNumber(duration[1]) > 0 && readNumber(duration[1]) <= 300) return {type:"cardio", minutes:readNumber(duration[1])};
    const set = /^(?:(?:i finish(?:ed)? (?:my|the) set[,.]?\s*)?(?:i did |i got |log )|set complete[,.]?\s*)(\d+|[a-z]+)(?: reps?)?(?: (?:at |with )?(\d+(?:\.\d+)?|[a-z]+)\s*(pounds?|lbs?|kg|kilograms?)| (body ?weight))?$/.exec(text);
    if (set) {
      const reps = readNumber(set[1]), load = set[2] ? readNumber(set[2]) : null;
      if (Number.isInteger(reps) && reps > 0 && reps <= 100 && (load === null || (load >= 0 && load <= 2000))) {
        return {type:"set", reps, load, unit:set[3] ? (/^k/.test(set[3]) ? "kg" : "lb") : null, bodyweight:!!set[4]};
      }
    }
    return {type:"question", text:input.trim()};
  }

  function loadProposal(set, easy, camera) {
    const current = Number(set?.w);
    const reps = Number(set?.r);
    if (!(current > 0) || !(reps > 0) || !["lb","kg"].includes(set.u)) return null;
    const effort = Number(set.rpe);
    if (easy && (effort >= 8 || camera?.slowing === true)) return null;
    const step = set.u === "kg" ? (current >= 100 ? 5 : 2.5) : (current >= 220 ? 10 : 5);
    if (step > current * .1 || current - step <= 0) return null;
    return {weight:Math.round((current + (easy ? step : -step)) * 100) / 100, unit:set.u, step};
  }

  function cameraEvidence(summary) {
    if (!(summary?.trackedPct >= 85)) return null;
    const reps = (summary.reps || []).filter(r => !r.lowConf && Number.isFinite(r.ascent) && r.ascent > 0);
    if (reps.length < 4) return null;
    const first = (reps[0].ascent + reps[1].ascent) / 2;
    const last = (reps.at(-1).ascent + reps.at(-2).ascent) / 2;
    return {slowing:last > first * 1.35 && last - first > .2, reps:reps.length};
  }

  const prompts = {
    calm:["Take a breath and reset.", "Set your position before you move.", "Stay smooth through the whole rep.", "One clean rep at a time.", "Find your rhythm again.", "Keep the pace you can control."],
    motivational:["Good work. Let’s build on it.", "Back in at your pace. Make this one count.", "Bring that same focus to the next set.", "You’re putting the work in. Stay with it.", "Reset and give me a clean first rep.", "Good rhythm. Keep it going."],
    intense:["Lock in! Make that first rep count!", "Let’s go! Own every inch of this set!", "Get tight! Give me a strong first rep!", "Plant your feet and drive!", "Stay on it! One clean rep at a time!", "Bring the heat! Keep those reps clean!"],
    gymBro:["Alright, we’re back. Smooth first rep.", "Let’s go. Set up like you mean it.", "Good work. Bring it back around.", "Keep that rhythm. You’ve got this.", "Dial in the setup. One clean rep.", "You’re doing the work. Stay with me."],
  };
  function encouragement(style, index) {
    const lines = Object.hasOwn(prompts, style) ? prompts[style] : prompts.motivational;
    return lines[index % lines.length];
  }

  const voices = ["marin", "cedar", "coral"];

  function preferredVoice(settings) {
    if (voices.includes(settings.voiceEngine)) return settings.voiceEngine;
    if (!settings.voiceEngine && voices.includes(settings.liveCoachVoice)) return settings.liveCoachVoice;
    return "marin";
  }

  const api = {parse, loadProposal, cameraEvidence, encouragement, voices, preferredVoice};
  if (typeof module !== "undefined") module.exports = api;
  else root.RWGuided = api;
})(typeof window !== "undefined" ? window : globalThis);
