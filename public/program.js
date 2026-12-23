/* Starter program: Spine-Friendly Strength, Muscle & Fat Loss (12 weeks, home gym) */
window.RW = window.RW || {};
RW.makeStarterProgram = function () {
  const WARM = {ex:"Warm-up", sets:1, reps:"10 min", load:"Easy", rest:0, note:"5 min easy spin bike, then 2 light sets of your first exercise (about 10 reps, then 5 reps).", kind:"warmup"};
  const blocks = [
    {name:"Weeks 1–3 · Foundation", weeks:[1,2,3], note:"Learn the movements and find weights that feel good for your back. When all sets feel easy, add a little weight next time.",
     ms:4, mr:"8", mg:"Could lift 10–11 times (stop with 2–3 left)", a:3, ag:"Could do 2 more reps", cardio:"15 min", bike:6},
    {name:"Week 4 · Easy week", weeks:[4], note:"Fewer sets and lighter weight so your body (and back) recover. Don't push hard.",
     ms:2, mr:"8", mg:"Lighter — could lift 12+ times", a:2, ag:"Lighter — easy, smooth reps", cardio:"10 min", bike:4},
    {name:"Weeks 5–7 · Build", weeks:[5,6,7], note:"Heavier weights, fewer reps. When you get all sets with good form, add a little weight next time.",
     ms:4, mr:"6", mg:"Heavier — could lift 8 times", a:3, ag:"Could do 1–2 more reps", cardio:"20 min", bike:8},
    {name:"Week 8 · Easy week", weeks:[8], note:"Recover before the heaviest weeks.",
     ms:2, mr:"6", mg:"Lighter — could lift 10+ times", a:2, ag:"Lighter — easy, smooth reps", cardio:"10 min", bike:4},
    {name:"Weeks 9–11 · Strength", weeks:[9,10,11], note:"Heaviest weeks. Still stop every set with 1–2 good reps left — never grind.",
     ms:5, mr:"5", mg:"Heaviest — could lift 7 times", a:3, ag:"Could do 1–2 more reps", cardio:"20 min", bike:8}
  ].map(b => {
    const main = (ex, note) => ({ex, sets:b.ms, reps:b.mr, load:b.mg, rest:150, note, kind:"main"});
    const acc = (ex, reps, note, rest = 90, sets) => ({ex, sets:sets || b.a, reps, load:b.ag, rest, note});
    const cardio = {ex:"Spin bike — steady", sets:1, reps:b.cardio, load:"Moderate — breathing hard but can talk", rest:0, note:"Spin bike or elliptical. Always AFTER lifting.", kind:"cardio"};
    const intervals = {ex:"Spin bike — intervals", sets:b.bike, reps:"30 s hard", load:"Hard (8/10)", rest:60, note:"30 s hard, 60 s easy pedaling.", kind:"cardio"};
    const dbug = {ex:"Weighted dead bug", sets:b.a, reps:"8 / side", load:"One dumbbell held over chest", rest:60, note:""};
    return {name:b.name, weeks:b.weeks, note:b.note, days:[
      {dow:1, name:"Legs A", est:65, items:[WARM,
        main("Leg press — feet high and wide","Lower until just before your lower back starts to lift. Push up hard, with control."),
        acc("Single-leg leg press","10 / leg","One foot in the middle of the plate. Same depth rule."),
        acc("Leg curl attachment (cable tower)","10","No pad? Standing cable curl with an ankle strap."),
        acc("Leg extension (cable or ankle strap)","12","Squeeze at the top, lower slowly."),
        acc("Calf raise on the leg press","12","Pause at the top. Safety stops set.",60),
        {ex:"Suitcase carry (one dumbbell)", sets:b.a, reps:"30 steps / hand", load:"Heavy, good posture", rest:60, note:"Walk tall, don't lean."}]},
      {dow:2, name:"Chest, Back & Arms", est:75, items:[WARM,
        main("Barbell bench press","Safety arms just below chest height. Feet flat, no big arch."),
        acc("Chest-supported dumbbell row","8","Chest stays on the pad.",120,b.a+1),
        acc("Lat pulldown (wide grip)","10","Don't lean back."),
        acc("Cable fly (mid)","12","Squeeze the chest.",60),
        acc("Seated dumbbell lateral raise","15","Back supported. Lower slowly.",60),
        acc("Cable triceps pressdown (rope)","12","Elbows still.",60),
        acc("Dumbbell curl","12","No swinging.",60),
        cardio]},
      {dow:3, name:"Cardio", est:40, items:[
        {ex:"Spin bike — steady", sets:1, reps:"5 min", load:"Easy", rest:0, note:"Warm-up", kind:"cardio"},
        intervals,
        {ex:"Brisk walk (outdoors)", sets:1, reps:"20 min", load:"Brisk", rest:0, note:"Or elliptical.", kind:"cardio"}]},
      {dow:4, name:"Legs B", est:65, items:[WARM,
        main("Leg press — feet low and close","Same depth rule. Push up hard, with control."),
        acc("Dumbbell split squat","10 / leg","Dumbbells at sides, stay upright."),
        acc("Barbell glute bridge","10","Squeeze glutes; no arching at the top."),
        acc("Leg curl attachment (cable tower)","12","Same as Monday.",60),
        acc("Calf raise on the leg press","15","Pause at the top.",60),
        {ex:"Half-kneeling Pallof press (cable)", sets:b.a, reps:"10 / side", load:"Light–moderate", rest:60, note:"Don't let it twist you."}]},
      {dow:5, name:"Shoulders, Back, Chest & Arms", est:75, items:[WARM,
        main("Incline dumbbell press","Bench at 30°. Back flat."),
        acc("Lat pulldown (neutral grip)","8","Pull to upper chest.",120,b.a+1),
        acc("Half-kneeling landmine press","10 / arm","Squeeze the down-side glute; no arching."),
        acc("Seated cable row","10","Sit tall, don't round."),
        acc("Cable lateral raise","15","One arm at a time.",60),
        acc("Rear-delt dumbbell fly (chest on incline bench)","15","Or face pulls.",60),
        acc("Lying dumbbell triceps extension","12","Lower beside your head.",60),
        acc("Hammer curl","12","No swinging.",60),
        dbug, cardio]},
      {dow:6, name:"Cardio", est:40, items:[
        {ex:"Spin bike — steady", sets:1, reps:"5 min", load:"Easy", rest:0, note:"Warm-up", kind:"cardio"},
        intervals,
        {ex:"Elliptical — steady", sets:1, reps:"20 min", load:"Moderate", rest:0, note:"Extra fat burn.", kind:"cardio"}]}
    ]};
  });
  const TEST = "Warm up, then add a little weight each set until you find the heaviest you can lift 5 times with good form. 4–5 tries max. Stop if your back complains.";
  blocks.push({name:"Week 12 · Easy + Test", weeks:[12], note:"Mon/Tue easy. Thu/Fri test your 5-rep bests, weigh in and measure your waist.", days:[
    {dow:1, name:"Easy legs", est:40, items:[WARM,
      {ex:"Leg press — feet high and wide", sets:2, reps:"5", load:"Light — could do 12+", rest:120, note:""},
      {ex:"Single-leg leg press", sets:2, reps:"8 / leg", load:"Light", rest:90, note:""},
      {ex:"Suitcase carry (one dumbbell)", sets:2, reps:"30 steps / hand", load:"Moderate", rest:60, note:""}]},
    {dow:2, name:"Easy upper", est:40, items:[WARM,
      {ex:"Barbell bench press", sets:2, reps:"5", load:"Light — could do 12+", rest:120, note:"Safety arms set."},
      {ex:"Lat pulldown (wide grip)", sets:2, reps:"8", load:"Light", rest:90, note:""},
      {ex:"Weighted dead bug", sets:2, reps:"8 / side", load:"Light", rest:60, note:""}]},
    {dow:4, name:"TEST — Legs", est:50, items:[WARM,
      {ex:"Leg press — feet high and wide", sets:"Work up", reps:"5", load:"Heaviest 5", rest:180, note:TEST, kind:"test"},
      {ex:"Leg press — feet low and close", sets:"Work up", reps:"5", load:"Heaviest 5", rest:180, note:TEST, kind:"test"}]},
    {dow:5, name:"TEST — Upper", est:50, items:[WARM,
      {ex:"Barbell bench press", sets:"Work up", reps:"5", load:"Heaviest 5", rest:180, note:TEST+" Safety arms set.", kind:"test"},
      {ex:"Incline dumbbell press", sets:"Work up", reps:"5", load:"Heaviest 5", rest:180, note:TEST, kind:"test"},
      {ex:"Lat pulldown (wide grip)", sets:"Work up", reps:"5", load:"Heaviest 5", rest:180, note:TEST, kind:"test"},
      {ex:"Chest-supported dumbbell row", sets:"Work up", reps:"5", load:"Heaviest 5", rest:180, note:TEST, kind:"test"}]}
  ]});
  return {id:"robert-12wk", name:"Spine-Friendly Strength, Muscle & Fat Loss", source:"Built with Claude",
    desc:"12 weeks · 4 lifting + 2 cardio days · home gym · emphasizes supported movements and controlled loading.",
    weeksTotal:12, blocks};
};

RW.FITNESS_GOALS = {general:"General health and fitness", fatloss:"Fat loss", muscle:"Build muscle", bodybuilding:"Bodybuilding", strength:"Get stronger", powerlifting:"Powerlifting", conditioning:"Endurance and conditioning", consistency:"Build a routine"};
RW.FOOD_STYLES = {any:"No specific style", vegetarian:"Vegetarian", vegan:"Vegan", pescatarian:"Pescatarian"};
RW.FOOD_EXCLUSIONS = ["milk","eggs","fish","shellfish","peanuts","tree nuts","wheat","soy","sesame","oats","gluten"];
RW.TRAINING_LEVELS = {new:"Beginner", returning:"Returning after a break", intermediate:"Intermediate", experienced:"Experienced", advanced:"Advanced", competitive:"Competitive amateur", professional:"Professional"};
RW.TRAINING_SEX = {"":"Prefer not to say", female:"Female", male:"Male", another:"Another or unspecified"};
RW.ACTIVITY_TYPES = {cycling:"Cycling", intervals:"Interval or circuit workouts", bands:"Resistance band workouts", bodyweight:"Bodyweight strength", weights:"Weights and strength machines", cardio:"Other cardio"};
RW.DEFAULT_PROFILE = {
  age:"", heightIn:"", weightLb:"", goalWeightLb:"", bodyFatPct:"", activity:"", goals:["general"],
  experience:"new", daysPerWeek:3, sessionMin:45, equipment:[], limits:[], limitNotes:"", noBodyweight:false,
};

(function () {
  const weightWords = /\b(?:lift(?:ing|s)?(?: free)? weights?|weight[ -]?lifting|weight training|free weights?|weights?|dumbbells?|barbells?|strength machines?)\b|\blifting(?=\s*(?:[,.!?;]|$))/;
  // Explicit specialized programming needs have separate evidence and eligibility.
  RW.automaticProgramScope = function (profile,requested,intake) {
    const age=Number(profile?.age);
    const notes=[profile?.limitNotes,intake?.history,intake?.sexNotes,intake?.outcome,intake?.activityNotes]
      .filter(value=>typeof value==="string").join("\n").toLowerCase().replaceAll("’","'")
      .replace(/\b(?:not|no longer)\s+(?:currently\s+)?(?:pregnant|postpartum)\b/g,"");
    if(Number.isFinite(age)&&age>0&&age<18||
        /\b(?:i am|i'm) (?:[5-9]|1[0-7]) years? old\b|\bfor (?:my|an?) (?:[5-9]|1[0-7])-year-old\b/.test(notes))
      return "Automatic program design currently supports adults. A qualified youth fitness professional can guide a plan for this age.";
    const labels={pregnancy:"pregnancy or postpartum training",rehab:"injury rehabilitation",medical:"medically supervised training"};
    let scope=Object.hasOwn(labels,requested)?requested:null;
    if(!scope&&/\b(?:currently (?:pregnant|postpartum)|i(?: am|'m) (?:pregnant|postpartum)|pregnancy training|prenatal training|postpartum training)\b/.test(notes))scope="pregnancy";
    if(!scope&&/\b(?:injury rehab(?:ilitation)?|rehabilitation (?:after|for) (?:a |my )?(?:recent |new )?(?:injury|surgery)|post[- ]surgery rehab|recovering from (?:a |my )?(?:recent |new )?(?:injury|surgery)|i (?:just|recently) had (?:\w+ )?surgery)\b/.test(notes))scope="rehab";
    if(!scope&&/\b(?:clinician[- ]directed training|medically supervised training)\b/.test(notes))scope="medical";
    return scope?`Automatic design does not cover ${labels[scope]}. Review your program with the qualified professional guiding your care.`:"";
  };

  RW.withActivityPreferences = function (cfg) {
    const note = (cfg.activityNotes || "").toLowerCase().replaceAll("’", "'");
    const negative = /\b(?:don'?t (?:like|want|do|enjoy)|doesn'?t (?:like|want|do|enjoy)|hate|dislike|avoid|never|no|without|skip)\b[^,.!?;]*(?=[,.!?;]|$)/g;
    const clauses = note.split(/\b(?:but|however|although|and(?=\s+(?:(?:i|she|he|they)\s+)?(?:like|love|prefer|enjoy)s?\b))\b/);
    const denied = clauses.flatMap(clause=>clause.match(negative) || []);
    const positive = clauses.map(clause=>clause.replace(negative," ")).join(" ");
    const noWeights = cfg.noWeights || denied.some(clause=>weightWords.test(clause) || /\bresistance training\b/.test(clause));
    const only = cfg.onlyActivities || /\bonly\s+(?:(?:like|want|prefer)\s+|(?:do|train|lift)\b|(?:resistance|weights?|weight[ -]?lifting|cycling|cardio|bodyweight|intervals?|bands?)\b)/.test(positive);
    const modes = new Set(cfg.activities || []);
    if (/\b(?:cycling|bik(?:e|es|ing)|bicycle|spinning)\b/.test(positive)) modes.add("cycling");
    if (/\b(?:hiit|insanity|circuits?|intervals?)\b/.test(positive)) modes.add("intervals");
    if (/\b(?:bands?|banded|resistance training)\b/.test(positive)) modes.add("bands");
    if (/\b(?:body[ -]?weight|calisthenics|resistance training)\b/.test(positive)) modes.add("bodyweight");
    if (weightWords.test(positive)) modes.add("weights");
    if (/\b(?:walk(?:ing)?|running|jogging|swimming|elliptical|rowing|cardio)\b/.test(positive)) modes.add("cardio");
    if (only && /\bcardio\b/.test(positive) && !/\bstrength\b/.test(positive)) { modes.add("cycling"); modes.add("intervals"); }
    const avoided = denied.join(" ");
    const excludedActivities = [noWeights ? "weights" : "",
      /\b(?:cycling|bik(?:e|es|ing)|bicycle|spinning)\b/.test(avoided) ? "cycling" : "",
      /\b(?:hiit|insanity|circuits?|intervals?)\b/.test(avoided) ? "intervals" : "",
      /\b(?:bands?|banded|resistance training)\b/.test(avoided) ? "bands" : "",
      /\b(?:body[ -]?weight|calisthenics|resistance training)\b/.test(avoided) ? "bodyweight" : ""].filter(Boolean);
    return {...cfg,activities:[...modes].filter(mode=>Object.hasOwn(RW.ACTIVITY_TYPES,mode) && !excludedActivities.includes(mode)),
      onlyActivities:only,noWeights,excludedActivities};
  };
  RW.exerciseModes = function (x, gear = []) {
    if (x.p === "cardio") {
      const cycling = /(?:^|[+|])(?:bk|ab|cy)(?:$|[+|])/.test(x.e);
      if (/interval|circuit/i.test(x.n)) return cycling ? ["cycling","intervals"] : ["intervals"];
      return cycling ? ["cycling"] : ["cardio"];
    }
    const gearModes = x.e.split("|").filter(part=>part.split("+").every(key=>!key || key === "bw" || gear.includes(key)));
    if (gearModes.some(part=>part.split("+").includes("bd"))) return ["bands"];
    if (!/\b(?:weighted|barbell|dumbbell|cable|machine|kettlebell)\b/i.test(x.n) &&
        gearModes.some(part=>part.split("+").every(key=>["","bw","pb","bn","dp","tr"].includes(key)))) return ["bodyweight"];
    return ["weights"];
  };
  RW.activityAllowed = function (exercise, equipment, rules) {
    const choices = RW.exerciseModes(exercise, equipment);
    return rules.every(rule => !choices.some(mode => rule.excludedActivities.includes(mode)) &&
      (!rule.onlyActivities || choices.some(mode => rule.activities.includes(mode))));
  };
})();
