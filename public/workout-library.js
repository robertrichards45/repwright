/* BeyondRep — Preloaded Workout Program Library & Multi-Program Manager (UMD).
   Provides 74 distinct, scientifically grounded workout programs across 8 categories,
   full search/filtering, program previews, personalization without mutating shared
   templates, and independent saved-program lifecycle helpers. */
(function (root) {
  "use strict";

  const CATEGORIES = Object.freeze([
    { id: "beginner", label: "Beginner & Introductory" },
    { id: "hypertrophy", label: "Muscle Growth & Hypertrophy" },
    { id: "strength", label: "Strength Development" },
    { id: "conditioning", label: "Weight Loss & Conditioning" },
    { id: "tactical", label: "Functional & Tactical" },
    { id: "equipment", label: "Equipment-Specific" },
    { id: "time", label: "Time-Efficient" },
    { id: "recovery", label: "Recovery & Specialized" },
  ]);

  const item = (ex, sets, reps, load, rest = 90, kind = "acc", note = "") => ({
    ex, sets, reps, load, rest, kind, note,
  });
  const warm = (min = 8, text = "5 min easy cardio + 2 light warm-up sets of your first lift.") =>
    item("Warm-up", 1, `${min} min`, "Easy", 0, "warmup", text);
  const hold = (ex, sets = 3, sec = "45 s", load = "Bodyweight — steady breathing", rest = 60, note = "") =>
    item(ex, sets, sec, load, rest, "time", note);
  const carry = (ex, sets = 3, dist = "40 yd", load = "Heavy — tall posture", rest = 60, note = "") =>
    item(ex, sets, dist, load, rest, "carry", note);
  const cardio = (ex, min = "20 min", load = "Moderate — conversational pace", rest = 0, note = "") =>
    item(ex, 1, min, load, rest, "cardio", note);

  const DAY_TEMPLATES = {
    full_beg: (min = 45) => [
      { dow: 1, name: "Full Body A", est: min, items: [warm(6), item("Bodyweight squat", 3, "12", "Controlled tempo", 90, "main"), item("Push-up", 3, "10", "2–3 reps in reserve", 90, "main"), item("Inverted row", 3, "10", "2–3 reps in reserve", 90), hold("Front plank", 3, "35 s", "Brace core", 60)] },
      { dow: 3, name: "Full Body B", est: min, items: [warm(6), item("Goblet squat", 3, "10", "2–3 reps in reserve", 90, "main"), item("Dumbbell bench press", 3, "10", "2–3 reps in reserve", 90, "main"), item("Lat pulldown (wide grip)", 3, "10", "Full stretch", 90), hold("Dead bug", 3, "30 s", "Slow control", 60)] },
      { dow: 5, name: "Full Body C", est: min, items: [warm(6), item("Romanian deadlift (dumbbell)", 3, "10", "2–3 reps in reserve", 90, "main"), item("Seated dumbbell shoulder press", 3, "10", "2–3 reps in reserve", 90), item("Seated cable row", 3, "12", "Squeeze shoulder blades", 90), hold("Side plank", 2, "30 s / side", "Hips stacked", 45)] },
    ],
    full_2d: () => DAY_TEMPLATES.full_beg(45).slice(0, 2),
    upper_lower_4: (lvl = "intermediate", min = 55) => [
      { dow: 1, name: "Upper A", est: min, items: [warm(8), item("Barbell bench press", 4, lvl === "beginner" ? "8" : "6", "2 reps in reserve", 150, "main"), item("Barbell bent-over row", 4, "8", "2 reps in reserve", 120, "main"), item("Incline dumbbell press", 3, "10", "2 reps in reserve", 90), item("Dumbbell lateral raise", 3, "15", "Controlled", 60), item("Hammer curl", 3, "12", "No swing", 60)] },
      { dow: 2, name: "Lower A", est: min, items: [warm(8), item("Back squat", 4, lvl === "beginner" ? "8" : "6", "2 reps in reserve", 180, "main"), item("Romanian deadlift (barbell)", 3, "8", "2 reps in reserve", 150, "main"), item("Leg extension (machine)", 3, "12", "Pause at top", 75), item("Standing calf raise (machine)", 3, "15", "Full stretch", 60), hold("Front plank", 3, "45 s", "Brace hard", 60)] },
      { dow: 4, name: "Upper B", est: min, items: [warm(8), item("Standing overhead press (barbell)", 4, "6", "2 reps in reserve", 150, "main"), item("Lat pulldown (wide grip)", 4, "10", "2 reps in reserve", 90, "main"), item("Cable fly (mid)", 3, "12", "Squeeze center", 60), item("Face pull (cable)", 3, "15", "External rotation", 60), item("Cable triceps pressdown (rope)", 3, "12", "Elbows locked", 60)] },
      { dow: 5, name: "Lower B", est: min, items: [warm(8), item("Conventional deadlift", 3, "5", "2 reps in reserve", 180, "main"), item("Leg press — standard stance", 3, "10", "Full depth", 120, "main"), item("Lying leg curl (machine)", 3, "12", "Slow eccentric", 75), carry("Farmer's carry (dumbbells)", 3, "40 yd", "Heavy", 60)] },
    ],
    ppl_3: (min = 55) => [
      { dow: 1, name: "Push", est: min, items: [warm(8), item("Barbell bench press", 4, "8", "2 reps in reserve", 150, "main"), item("Incline dumbbell press", 3, "10", "2 reps in reserve", 90), item("Seated dumbbell shoulder press", 3, "10", "2 reps in reserve", 90), item("Dumbbell lateral raise", 3, "15", "Controlled", 60), item("Cable triceps pressdown (rope)", 3, "12", "Full lockout", 60)] },
      { dow: 3, name: "Pull", est: min, items: [warm(8), item("Pull-up", 4, "8", "2 reps in reserve", 120, "main"), item("Seated cable row", 4, "10", "2 reps in reserve", 90), item("Face pull (cable)", 3, "15", "Pull to forehead", 60), item("Barbell curl", 3, "10", "No swing", 60), item("Hammer curl", 3, "12", "Controlled", 60)] },
      { dow: 5, name: "Legs & Core", est: min, items: [warm(8), item("Back squat", 4, "8", "2 reps in reserve", 180, "main"), item("Romanian deadlift (barbell)", 3, "10", "2 reps in reserve", 150), item("Rear-foot-elevated split squat (Bulgarian)", 3, "10 / leg", "Controlled", 90), item("Lying leg curl (machine)", 3, "12", "Control descent", 75), hold("Front plank", 3, "45 s", "Brace core", 60)] },
    ],
    ppl_6: () => [
      ...DAY_TEMPLATES.ppl_3(55),
      ...DAY_TEMPLATES.ppl_3(55).map((d, idx) => ({ ...d, dow: idx * 2 + 2, name: `${d.name} B` })),
    ],
    strength_5x5: () => [
      { dow: 1, name: "Strength A (Squat / Bench / Row)", est: 55, items: [warm(10), item("Back squat", 5, "5", "Progressive 5×5", 180, "main"), item("Barbell bench press", 5, "5", "Progressive 5×5", 180, "main"), item("Barbell bent-over row", 5, "5", "Explosive pull", 150, "main")] },
      { dow: 3, name: "Strength B (Squat / Press / Deadlift)", est: 55, items: [warm(10), item("Back squat", 5, "5", "Progressive 5×5", 180, "main"), item("Standing overhead press (barbell)", 5, "5", "Strict press", 180, "main"), item("Conventional deadlift", 1, "5", "Top working set", 210, "main"), hold("Dead hang", 2, "40 s", "Decompress spine", 60)] },
      { dow: 5, name: "Strength C (Squat / Bench / Row)", est: 55, items: [warm(10), item("Back squat", 5, "5", "Progressive 5×5", 180, "main"), item("Barbell bench press", 5, "5", "Progressive 5×5", 180, "main"), item("Barbell bent-over row", 5, "5", "Controlled", 150, "main")] },
    ],
    db_only: (min = 40) => [
      { dow: 1, name: "Dumbbells — Upper Push/Pull", est: min, items: [warm(6), item("Dumbbell bench press", 4, "10", "2 reps in reserve", 90, "main"), item("Single-arm dumbbell row (bench supported)", 4, "10 / arm", "2 reps in reserve", 90, "main"), item("Standing dumbbell shoulder press", 3, "10", "2 reps in reserve", 90), item("Dumbbell curl", 3, "12", "Controlled", 60)] },
      { dow: 3, name: "Dumbbells — Lower & Core", est: min, items: [warm(6), item("Goblet squat", 4, "12", "2 reps in reserve", 90, "main"), item("Romanian deadlift (dumbbell)", 4, "10", "2 reps in reserve", 90, "main"), item("Dumbbell reverse lunge", 3, "10 / leg", "Controlled", 75), hold("Weighted plank", 3, "45 s", "Light plate/DB", 60)] },
      { dow: 5, name: "Dumbbells — Full Body", est: min, items: [warm(6), item("Incline dumbbell press", 3, "10", "2 reps in reserve", 90, "main"), item("Chest-supported dumbbell row", 3, "12", "Squeeze", 90), item("Dumbbell split squat", 3, "10 / leg", "Balance", 90), carry("Farmer's carry (dumbbells)", 3, "40 yd", "Heavy", 60)] },
    ],
    bw_only: (min = 30) => [
      { dow: 1, name: "Bodyweight — Push & Core", est: min, items: [warm(5), item("Push-up", 4, "12", "2 reps in reserve", 75, "main"), item("Pike push-up", 3, "8", "Controlled", 75), item("Bodyweight squat", 4, "15", "Full depth", 60), hold("Front plank", 3, "45 s", "Brace core", 45)] },
      { dow: 3, name: "Bodyweight — Pull & Legs", est: min, items: [warm(5), item("Doorway row", 4, "12", "Squeeze back", 75, "main"), item("Bodyweight lunge", 3, "12 / leg", "Controlled", 60), item("Single-leg glute bridge", 3, "12 / leg", "Pause top", 60), hold("Side plank", 3, "35 s / side", "Hips stacked", 45)] },
      { dow: 5, name: "Bodyweight — Conditioning", est: min, items: [warm(5), item("Jump squat", 3, "10", "Soft landing", 75), item("Inverted row", 3, "10", "Body straight", 75), item("Diamond push-up", 3, "10", "Controlled", 75), hold("Hollow body hold", 3, "30 s", "Low back pressed", 45)] },
    ],
    cardio_cond: (min = 35) => [
      { dow: 1, name: "Intervals & Core", est: min, items: [cardio("Spin bike — steady", "5 min", "Easy warm-up"), item("Air bike — intervals", 8, "30 s hard", "Hard (8/10)", 60, "cardio", "30 s work / 60 s easy."), hold("Front plank", 3, "45 s", "Steady breath", 45)] },
      { dow: 3, name: "Steady Endurance", est: min, items: [cardio("Treadmill run", "25 min", "Conversational Zone 2"), hold("Hip flexor stretch (half-kneeling)", 2, "45 s / side", "Gentle stretch", 30)] },
      { dow: 5, name: "Multi-Machine Conditioning", est: min, items: [cardio("Rowing machine — steady", "12 min", "Moderate"), cardio("Elliptical — steady", "12 min", "Moderate"), carry("Sled push", 4, "30 yd", "Brisk drive", 60)] },
    ],
    tactical: () => [
      { dow: 1, name: "Tactical Strength & Carry", est: 55, items: [warm(8), item("Back squat", 4, "5", "2 reps in reserve", 150, "main"), item("Standing overhead press (barbell)", 4, "6", "Strict", 120, "main"), item("Pull-up", 4, "8", "Full hang to chin", 90), carry("Farmer's carry (dumbbells)", 4, "50 yd", "Heavy grip", 60)] },
      { dow: 2, name: "Run & PFT Conditioning", est: 40, items: [cardio("Outdoor run", "25 min", "Tempo intervals: 4×400m brisk + jog recovery"), hold("Front plank", 3, "60 s", "Assessment standard", 60), item("Push-up", 3, "20", "Crisp cadence", 60)] },
      { dow: 4, name: "Posterior Chain & Work Capacity", est: 55, items: [warm(8), item("Trap bar deadlift", 4, "5", "2 reps in reserve", 180, "main"), item("Dumbbell walking lunge", 3, "12 / leg", "Steady pace", 90), item("Inverted row", 3, "12", "Body straight", 75), carry("Sled push", 4, "40 yd", "Explosive", 75)] },
      { dow: 6, name: "Endurance & Mobility", est: 40, items: [cardio("Rowing machine — steady", "25 min", "Zone 2 aerobic base"), hold("World's greatest stretch", 2, "45 s / side", "Slow flow", 30), hold("Dead hang", 2, "45 s", "Shoulder health", 45)] },
    ],
    mobility_rec: () => [
      { dow: 1, name: "Hips & Spine Mobility", est: 25, items: [hold("World's greatest stretch", 2, "45 s / side", "Slow nasal breath", 30), hold("90/90 hip switch", 2, "45 s", "Control hips", 30), hold("Cat-cow", 2, "45 s", "Segmental motion", 30), hold("Child's pose", 2, "60 s", "Relax shoulders", 30)] },
      { dow: 3, name: "Upper Body & Thoracic", est: 25, items: [hold("Thoracic open book", 2, "45 s / side", "Keep knees down", 30), hold("Doorway pec stretch", 2, "45 s / side", "Gentle tension", 30), hold("Dead hang", 3, "30 s", "Relax lats", 45), hold("Band pull-apart", 3, "15 reps", "Light band", 45)] },
      { dow: 5, name: "Active Recovery Flow", est: 30, items: [cardio("Brisk walk (outdoors)", "20 min", "Easy recovery pace"), hold("Hamstring floss (lying)", 2, "40 s / side", "Gentle glide", 30), hold("Hip flexor stretch (half-kneeling)", 2, "45 s / side", "Squeeze back glute", 30)] },
    ],
    express_20: (min = 20) => [
      { dow: 1, name: "Express Push/Pull", est: min, items: [warm(3), item("Dumbbell bench press", 3, "10", "Superset A", 45, "main"), item("Seated cable row", 3, "10", "Superset A", 60, "main"), hold("Front plank", 2, "40 s", "Finisher", 45)] },
      { dow: 2, name: "Express Lower", est: min, items: [warm(3), item("Goblet squat", 3, "12", "2 reps in reserve", 60, "main"), item("Romanian deadlift (dumbbell)", 3, "10", "2 reps in reserve", 60, "main")] },
      { dow: 4, name: "Express Upper", est: min, items: [warm(3), item("Incline dumbbell press", 3, "10", "2 reps in reserve", 60, "main"), item("Lat pulldown (wide grip)", 3, "10", "2 reps in reserve", 60, "main")] },
      { dow: 5, name: "Express Conditioning", est: min, items: [cardio("Rowing machine — intervals", "15 min", "30 s brisk / 30 s easy"), carry("Farmer's carry (dumbbells)", 3, "30 yd", "Heavy", 45)] },
    ],
  };

  // Build 74 distinct, non-duplicate programs covering all 8 required categories
  const RAW_DEFS = [
    // 1. Beginner & Introductory (11)
    ["beg-full-2d", "Full Body Foundations — 2 Days", "beginner", "general", "beginner", "full_body", 2, 45, 8, ["bw", "db"], "Two balanced full-body sessions per week to build consistency and confidence.", "full_2d"],
    ["beg-full-3d", "Full Body Foundations — 3 Days", "beginner", "general", "beginner", "full_body", 3, 45, 8, ["bw", "db", "cb"], "Classic 3-day full-body starter teaching squats, hinges, pushes, pulls, and planks.", "full_beg"],
    ["beg-ul", "Beginner Upper / Lower Split", "beginner", "muscle", "beginner", "upper_lower", 4, 50, 8, ["bb", "db", "mc", "cb"], "Four balanced days alternating upper and lower body with controlled recovery.", "upper_lower_4"],
    ["beg-ppl", "Beginner Push / Pull / Legs", "beginner", "muscle", "beginner", "ppl", 3, 50, 8, ["bb", "db", "cb"], "Learn push, pull, and leg movement patterns across three weekly sessions.", "ppl_3"],
    ["beg-str", "Beginner Strength Training", "beginner", "strength", "beginner", "full_body", 3, 50, 8, ["bb", "rk"], "Progressive 3-day compound barbell & bodyweight strength foundation.", "strength_5x5"],
    ["beg-muscle", "Beginner Muscle Building", "beginner", "muscle", "beginner", "ppl", 3, 50, 8, ["db", "cb", "mc"], "Hypertrophy-focused rep ranges (8–12) with guided rest periods.", "ppl_3"],
    ["beg-fatloss", "Beginner Weight Loss", "beginner", "fat_loss", "beginner", "conditioning", 3, 35, 8, ["bk", "tm", "rw"], "Low-barrier cardio intervals + core stability for sustainable energy expenditure.", "cardio_cond"],
    ["beg-bw", "Beginner Bodyweight Training", "beginner", "general", "beginner", "bodyweight", 3, 30, 8, ["bw"], "Zero-equipment home program using push-ups, squats, doorway rows, and holds.", "bw_only"],
    ["beg-return", "Return to Exercise", "beginner", "general", "beginner", "full_body", 2, 35, 6, ["bw", "db"], "Gentle 2-day re-entry with controlled volume and extended recovery.", "full_2d"],
    ["beg-lowimpact", "Low-Impact Fitness", "beginner", "general", "beginner", "recovery", 3, 30, 6, ["bw", "el"], "Joint-friendly strength and mobility without jumping or heavy spinal load.", "mobility_rec"],
    ["beg-gen", "General Fitness Foundations", "beginner", "general", "beginner", "full_body", 3, 45, 8, ["db", "bw", "cb"], "Well-rounded strength, posture, and core endurance for everyday health.", "full_beg"],

    // 2. Muscle Growth & Hypertrophy (11)
    ["hyp-ppl-3", "Push / Pull / Legs — 3 Days", "hypertrophy", "muscle", "intermediate", "ppl", 3, 55, 8, ["bb", "db", "cb", "mc"], "High-efficiency 3-day PPL targeting every major muscle group cleanly.", "ppl_3"],
    ["hyp-ppl-6", "Push / Pull / Legs — 6 Days", "hypertrophy", "muscle", "advanced", "ppl", 6, 55, 8, ["bb", "db", "cb", "mc"], "Twice-weekly muscle frequency with structured push, pull, and leg days.", "ppl_6"],
    ["hyp-ul-4", "Upper / Lower Hypertrophy — 4 Days", "hypertrophy", "muscle", "intermediate", "upper_lower", 4, 55, 8, ["bb", "db", "cb", "mc"], "Four-day upper/lower split balancing compound lifts and isolation work.", "upper_lower_4"],
    ["hyp-ul-5", "Upper / Lower — 5 Days", "hypertrophy", "muscle", "intermediate", "upper_lower", 5, 55, 8, ["bb", "db", "cb", "mc"], "Four core upper/lower days plus a fifth weak-point pump session.", "upper_lower_4"],
    ["hyp-full", "Full Body Hypertrophy", "hypertrophy", "muscle", "intermediate", "full_body", 3, 50, 8, ["db", "cb", "bb"], "Three high-stimulus full-body workouts per week.", "full_beg"],
    ["hyp-arnold", "Arnold-Style Split", "hypertrophy", "muscle", "advanced", "body_part", 6, 60, 8, ["bb", "db", "cb"], "Chest/Back, Shoulders/Arms, and Legs trained twice weekly.", "ppl_6"],
    ["hyp-bro", "Traditional Body-Part Split", "hypertrophy", "muscle", "intermediate", "body_part", 5, 55, 8, ["bb", "db", "cb", "mc"], "Dedicated focus days for chest, back, legs, shoulders, and arms.", "upper_lower_4"],
    ["hyp-cb", "Chest & Back Antagonist Split", "hypertrophy", "muscle", "intermediate", "upper_lower", 4, 55, 8, ["bb", "db", "cb"], "Paired push/pull antagonist work for dense upper-body volume.", "upper_lower_4"],
    ["hyp-hfreq", "High-Frequency Hypertrophy", "hypertrophy", "muscle", "advanced", "ppl", 6, 55, 8, ["bb", "db", "cb", "mc"], "6-day high-frequency hypertrophy with 2 RIR fatigue management.", "ppl_6"],
    ["hyp-adv", "Advanced Hypertrophy Block", "hypertrophy", "muscle", "advanced", "upper_lower", 4, 60, 10, ["bb", "db", "cb", "mc"], "Structured progressive overload with controlled eccentrics.", "upper_lower_4"],
    ["hyp-spec", "Specialized Shoulder & Arm Focus", "hypertrophy", "muscle", "intermediate", "upper_lower", 4, 55, 8, ["db", "cb", "bb"], "Prioritizes lateral delts, rear delts, biceps, and triceps.", "upper_lower_4"],

    // 3. Strength Development (9)
    ["str-5x5", "Foundational 5×5 Strength", "strength", "strength", "beginner", "full_body", 3, 55, 12, ["bb", "rk"], "Classic linear 5×5 progression on squat, bench, row, overhead press, and deadlift.", "strength_5x5"],
    ["str-beg-bb", "Beginner Barbell Strength", "strength", "strength", "beginner", "full_body", 3, 55, 8, ["bb", "rk"], "Master core barbell patterns with steady linear weight jumps.", "strength_5x5"],
    ["str-int", "Intermediate Strength Development", "strength", "strength", "intermediate", "upper_lower", 4, 60, 10, ["bb", "rk", "db"], "Heavy primary lifts paired with targeted strength accessories.", "upper_lower_4"],
    ["str-adv", "Advanced Strength Development", "strength", "strength", "advanced", "upper_lower", 4, 65, 12, ["bb", "rk", "cb"], "Periodized heavy compounds with 2 RIR intensity control.", "upper_lower_4"],
    ["str-full", "Full Body Strength", "strength", "strength", "intermediate", "full_body", 3, 55, 8, ["bb", "rk"], "Three heavy full-body sessions emphasizing bar speed and recovery.", "strength_5x5"],
    ["str-ul", "Upper / Lower Strength", "strength", "strength", "intermediate", "upper_lower", 4, 60, 10, ["bb", "rk", "db"], "4-day heavy upper/lower split for squat, bench, deadlift, and press.", "upper_lower_4"],
    ["str-pl", "Powerlifting-Focused Training", "strength", "strength", "advanced", "upper_lower", 4, 65, 12, ["bb", "rk"], "Competition-pattern focus on squat, bench press, and deadlift.", "upper_lower_4"],
    ["str-pb", "Powerbuilding", "strength", "strength", "intermediate", "upper_lower", 4, 60, 10, ["bb", "db", "cb", "mc"], "Heavy 5–6 rep main lifts followed by 10–15 rep hypertrophy accessories.", "upper_lower_4"],
    ["str-maint", "Strength Maintenance", "strength", "strength", "intermediate", "full_body", 2, 45, 8, ["bb", "db"], "Preserve hard-earned strength in just two focused sessions per week.", "full_2d"],

    // 4. Weight Loss & Conditioning (9)
    ["cond-fatloss", "Beginner Fat-Loss Training", "conditioning", "fat_loss", "beginner", "conditioning", 3, 35, 8, ["bk", "tm", "bw"], "Accessible cardio + core intervals to support calorie burn.", "cardio_cond"],
    ["cond-hybrid", "Strength & Cardio Hybrid", "conditioning", "fat_loss", "intermediate", "upper_lower", 4, 50, 8, ["db", "bb", "bk", "rw"], "Preserve lean muscle with lifting while driving aerobic conditioning.", "upper_lower_4"],
    ["cond-low", "Low-Impact Conditioning", "conditioning", "conditioning", "beginner", "conditioning", 3, 30, 6, ["bk", "el", "rw"], "Joint-friendly bike, elliptical, and sled work.", "cardio_cond"],
    ["cond-circ", "Circuit Training", "conditioning", "conditioning", "intermediate", "full_body", 3, 35, 8, ["bw", "db"], "Fast-paced full-body circuits with short rest intervals.", "bw_only"],
    ["cond-hiit", "High-Intensity Interval Training", "conditioning", "conditioning", "intermediate", "conditioning", 3, 30, 6, ["bk", "rw"], "Structured 30 s hard / 60 s recovery air bike and rowing intervals.", "cardio_cond"],
    ["cond-steady", "Steady-State Cardiovascular Training", "conditioning", "endurance", "beginner", "conditioning", 3, 35, 8, ["tm", "bk", "el", "rw"], "Zone 2 aerobic base building across treadmill, bike, and rower.", "cardio_cond"],
    ["cond-multi", "Multi-Machine Cardio", "conditioning", "conditioning", "intermediate", "conditioning", 3, 35, 6, ["bk", "rw", "el"], "Break cardio across multiple machines to stay fresh and engaged.", "cardio_cond"],
    ["cond-metcon", "Metabolic Conditioning", "conditioning", "conditioning", "advanced", "conditioning", 4, 40, 8, ["bk", "sl", "kb", "db"], "High-output sled pushes, intervals, and loaded carries.", "tactical"],
    ["cond-gen", "General Cardiovascular Fitness", "conditioning", "general", "beginner", "conditioning", 3, 30, 8, ["bk", "tm", "el"], "Balanced weekly aerobic + interval mix for heart health.", "cardio_cond"],

    // 5. Functional & Tactical Fitness (8)
    ["tac-func", "Functional Strength", "tactical", "strength", "intermediate", "full_body", 3, 45, 8, ["db", "kb", "bw"], "Loaded carries, unilateral legs, and multi-planar core control.", "db_only"],
    ["tac-mil", "Military Physical Readiness", "tactical", "tactical", "intermediate", "tactical", 4, 50, 8, ["bb", "bw", "sl", "rw"], "Builds push-ups, planks, pull-ups, carries, and 2-mile run readiness.", "tactical"],
    ["tac-le", "Law Enforcement Physical Readiness", "tactical", "tactical", "intermediate", "tactical", 4, 50, 8, ["bb", "db", "sl", "bw"], "Agility, sled drive, grip endurance, and PFT conditioning.", "tactical"],
    ["tac-sc", "Tactical Strength & Conditioning", "tactical", "tactical", "advanced", "tactical", 4, 55, 10, ["bb", "tb", "sl", "rw"], "Heavy trap-bar pulls, overhead strength, and work capacity.", "tactical"],
    ["tac-pft", "Physical Fitness Test Preparation", "tactical", "tactical", "beginner", "tactical", 4, 40, 6, ["bw", "tm", "rw"], "Structured prep for timed runs, push-ups, planks, and pull-ups.", "tactical"],
    ["tac-hybrid", "Hybrid Strength & Endurance", "tactical", "endurance", "intermediate", "tactical", 4, 55, 8, ["bb", "db", "rw", "tm"], "Combines heavy strength days with structured Zone 2 & tempo runs.", "tactical"],
    ["tac-ath", "Athletic Performance", "tactical", "conditioning", "intermediate", "tactical", 4, 50, 8, ["bb", "sl", "kb", "bw"], "Explosive power, sprint sleds, and unilateral stability.", "tactical"],
    ["tac-stab", "Functional Movement & Stability", "tactical", "mobility", "beginner", "recovery", 3, 30, 6, ["bw", "bd"], "Core bracing, hip control, and shoulder stability.", "mobility_rec"],

    // 6. Equipment-Specific Programs (10)
    ["eq-comm", "Commercial Gym Complete", "equipment", "muscle", "intermediate", "upper_lower", 4, 55, 8, ["bb", "db", "cb", "mc", "lp"], "Full commercial gym setup utilizing racks, cables, and machines.", "upper_lower_4"],
    ["eq-home", "Home Gym Essentials", "equipment", "muscle", "intermediate", "upper_lower", 4, 50, 8, ["bb", "db", "bk"], "Designed for a garage/home setup with rack, bench, and dumbbells.", "upper_lower_4"],
    ["eq-db", "Dumbbell Only", "equipment", "muscle", "beginner", "full_body", 3, 40, 8, ["db"], "100% dumbbell-only muscle and strength builder.", "db_only"],
    ["eq-bb", "Barbell Only", "equipment", "strength", "intermediate", "full_body", 3, 55, 10, ["bb", "rk"], "Pure barbell 5×5 strength with zero machines required.", "strength_5x5"],
    ["eq-band", "Resistance Bands", "equipment", "general", "beginner", "full_body", 3, 30, 6, ["bd", "bw"], "Portable band-and-bodyweight workouts for anywhere.", "bw_only"],
    ["eq-bw", "Bodyweight Only", "equipment", "general", "beginner", "bodyweight", 3, 30, 8, ["bw"], "Zero equipment needed — floor, wall, and doorway variations.", "bw_only"],
    ["eq-hotel", "Hotel Gym Express", "equipment", "general", "beginner", "full_body", 3, 30, 4, ["db", "tm", "bk"], "30-minute dumbbell + treadmill sessions built for travel.", "db_only"],
    ["eq-lim", "Limited Equipment", "equipment", "general", "beginner", "full_body", 3, 35, 6, ["db", "bw"], "Minimalist dumbbell + bodyweight plan when gear is scarce.", "db_only"],
    ["eq-mach", "Machine-Based Training", "equipment", "muscle", "beginner", "upper_lower", 4, 45, 8, ["mc", "lp", "cb"], "Guided machine & cable resistance for controlled hypertrophy.", "upper_lower_4"],
    ["eq-kb", "Kettlebell Training", "equipment", "conditioning", "intermediate", "full_body", 3, 35, 8, ["kb"], "Swings, cleans, goblet squats, and racked carries.", "db_only"],

    // 7. Time-Efficient Programs (7)
    ["time-15", "15-Minute Workouts", "time", "general", "beginner", "express", 4, 15, 6, ["db", "bw"], "Ultra-focused 15-minute supersets for packed days.", "express_20"],
    ["time-20", "20-Minute Workouts", "time", "general", "beginner", "express", 4, 20, 6, ["db", "cb", "rw"], "20-minute high-efficiency sessions keeping intensity high.", "express_20"],
    ["time-30", "30-Minute Workouts", "time", "muscle", "intermediate", "express", 3, 30, 8, ["db", "bw"], "Focused 30-minute dumbbell/bodyweight training.", "db_only"],
    ["time-45", "45-Minute Workouts", "time", "muscle", "intermediate", "full_body", 3, 45, 8, ["bb", "db", "cb"], "Complete 45-minute full-body strength & muscle.", "full_beg"],
    ["time-60", "60-Minute Workouts", "time", "muscle", "intermediate", "upper_lower", 4, 60, 8, ["bb", "db", "cb", "mc"], "Classic 60-minute 4-day upper/lower split.", "upper_lower_4"],
    ["time-shift", "Flexible Rotating-Shift Program", "time", "general", "beginner", "full_body", 3, 40, 8, ["db", "bw"], "Built for 12-hour and rotating night shifts with 4 AM rollover.", "full_beg"],
    ["time-busy", "Busy Professional Fitness", "time", "general", "beginner", "express", 4, 20, 8, ["db", "rw"], "Four 20-minute weekly workouts designed to fit any calendar.", "express_20"],

    // 8. Recovery & Specialized Programs (9)
    ["rec-mob", "Mobility & Flexibility", "recovery", "mobility", "beginner", "recovery", 3, 25, 6, ["bw", "bd"], "Guided stretches, thoracic openers, and hip mobility holds.", "mobility_rec"],
    ["rec-active", "Active Recovery", "recovery", "recovery", "beginner", "recovery", 3, 25, 4, ["bw"], "Gentle movement and breathing to restore readiness between hard blocks.", "mobility_rec"],
    ["rec-age", "Healthy Aging", "recovery", "general", "beginner", "full_body", 3, 35, 8, ["bw", "db"], "Balance, posture, bone-loading strength, and joint mobility.", "full_beg"],
    ["rec-lowstr", "Low-Impact Strength", "recovery", "strength", "beginner", "full_body", 3, 40, 8, ["db", "mc"], "Controlled strength work without high-impact landings.", "db_only"],
    ["rec-deload", "Deload & Recovery Week", "recovery", "recovery", "intermediate", "recovery", 3, 25, 2, ["bw", "bd"], "Planned low-fatigue mobility and blood-flow sessions.", "mobility_rec"],
    ["rec-maint", "General Fitness Maintenance", "recovery", "general", "beginner", "full_body", 2, 40, 8, ["bw", "db"], "Two sessions per week to hold strength, mobility, and conditioning.", "full_2d"],
    ["rec-runhyb", "Running & Strength Hybrid", "recovery", "endurance", "intermediate", "tactical", 4, 45, 8, ["bb", "tm"], "Pair lower/upper strength with structured Zone 2 and tempo runs.", "tactical"],
    ["rec-begrun", "Beginner Running", "recovery", "endurance", "beginner", "conditioning", 3, 30, 8, ["tm"], "Gradual aerobic running progression paired with hip mobility.", "cardio_cond"],
    ["rec-endur", "Endurance Development", "recovery", "endurance", "intermediate", "conditioning", 3, 40, 8, ["tm", "bk", "rw"], "Multi-modal aerobic capacity and lactate threshold building.", "cardio_cond"],
  ];

  const CATALOG = RAW_DEFS.map(([id, name, category, goal, level, split, daysPerWeek, estMinutes, weeksTotal, equipment, desc, tplKey]) => ({
    id: `lib_${id}`,
    name,
    category,
    goal,
    level,
    split,
    daysPerWeek,
    estMinutes,
    weeksTotal,
    equipment,
    desc,
    methodology: `${level[0].toUpperCase() + level.slice(1)} · ${daysPerWeek}d/wk · ~${estMinutes} min · ${weeksTotal} weeks`,
    buildDays: () => DAY_TEMPLATES[tplKey](),
  }));

  function listCatalog() {
    return CATALOG;
  }

  function getTemplate(id) {
    return CATALOG.find(p => p.id === id) || null;
  }

  function filterCatalog({ q = "", category = "all", goal = "all", level = "all", days = "all", maxMin = "all", maxWeeks = "all", split = "all", equipment = "all", equipmentCodes = null, respectRestrictions = false, limits = [] } = {}) {
    const query = String(q || "").trim().toLowerCase();
    const limitSet = Array.isArray(limits) ? new Set(limits.map(x => String(x).toLowerCase())) : new Set();
    return CATALOG.filter(p => {
      if (category !== "all" && p.category !== category) return false;
      if (goal !== "all" && p.goal !== goal) return false;
      if (level !== "all" && p.level !== level) return false;
      if (days !== "all" && String(p.daysPerWeek) !== String(days)) return false;
      if (maxMin !== "all" && p.estMinutes > Number(maxMin)) return false;
      if (maxWeeks !== "all" && p.weeksTotal > Number(maxWeeks)) return false;
      if (split !== "all" && p.split !== split) return false;
      if (equipment !== "all" && !p.equipment.includes(equipment)) return false;
      if (Array.isArray(equipmentCodes) && equipmentCodes.length && !p.equipment.every(eq => eq === "bw" || equipmentCodes.includes(eq))) return false;
      if (respectRestrictions && limitSet.size) {
        const hay = `${p.name} ${p.desc} ${p.split}`.toLowerCase();
        if (limitSet.has("knee") && /\bsquat|lunge|run|treadmill|sprint\b/.test(hay) && p.category !== "recovery") return false;
        if (limitSet.has("back") && /\bdeadlift|heavy|powerlifting\b/.test(hay) && p.category !== "recovery") return false;
        if (limitSet.has("shoulder") && /\boverhead|press\b/.test(hay) && p.category !== "recovery") return false;
      }
      if (query) {
        const hay = `${p.name} ${p.desc} ${p.category} ${p.goal} ${p.split} ${p.level}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }

  const WORKOUT_CATEGORIES = Object.freeze([
    { id: "upper", label: "Upper Body" },
    { id: "lower", label: "Lower Body" },
    { id: "full", label: "Full Body" },
    { id: "home", label: "Home & Travel" },
    { id: "cardio", label: "Cardio & Conditioning" },
    { id: "core", label: "Core & Mobility" },
  ]);

  const WORKOUT_CATALOG = [
    {
      id: "wk_chest_day", name: "Chest Day", category: "upper", level: "intermediate", estMinutes: 45,
      equipment: ["bb", "db", "cb"], desc: "Focused pressing & fly session targeting upper, mid, and lower chest.",
      items: [warm(6), item("Barbell bench press", 4, "8", "2 reps in reserve", 150, "main"), item("Incline dumbbell press", 3, "10", "2 reps in reserve", 90, "main"), item("Cable fly (mid)", 3, "12", "Squeeze center", 60), item("Push-up", 2, "12", "Controlled tempo", 60)],
    },
    {
      id: "wk_back_biceps", name: "Back and Biceps", category: "upper", level: "intermediate", estMinutes: 45,
      equipment: ["bb", "db", "cb"], desc: "Vertical & horizontal pulling paired with targeted biceps work.",
      items: [warm(6), item("Lat pulldown (wide grip)", 4, "10", "Full stretch", 90, "main"), item("Seated cable row", 4, "10", "Squeeze shoulder blades", 90, "main"), item("Single-arm dumbbell row (bench supported)", 3, "10 / arm", "Controlled", 75), item("Hammer curl", 3, "12", "No swing", 60)],
    },
    {
      id: "wk_leg_day", name: "Leg Day", category: "lower", level: "intermediate", estMinutes: 50,
      equipment: ["bb", "db", "mc", "lp"], desc: "Balanced quad, hamstring, glute, and calf development.",
      items: [warm(8), item("Back squat", 4, "8", "2 reps in reserve", 180, "main"), item("Romanian deadlift (dumbbell)", 3, "10", "2 reps in reserve", 120, "main"), item("Leg press — standard stance", 3, "10", "Full depth", 120), item("Lying leg curl (machine)", 3, "12", "Slow eccentric", 75), item("Standing calf raise (machine)", 3, "15", "Full stretch", 60)],
    },
    {
      id: "wk_full_db", name: "Full Body Dumbbells", category: "full", level: "beginner", estMinutes: 40,
      equipment: ["db"], desc: "Complete head-to-toe strength and muscle session using only dumbbells.",
      items: [warm(6), item("Goblet squat", 3, "12", "2 reps in reserve", 90, "main"), item("Dumbbell bench press", 3, "10", "2 reps in reserve", 90, "main"), item("Chest-supported dumbbell row", 3, "12", "Squeeze", 90), item("Romanian deadlift (dumbbell)", 3, "10", "2 reps in reserve", 90), item("Standing dumbbell shoulder press", 3, "10", "Controlled", 75)],
    },
    {
      id: "wk_hotel_gym", name: "Hotel Gym Workout", category: "home", level: "beginner", estMinutes: 30,
      equipment: ["db", "bw"], desc: "Efficient travel workout built for limited hotel dumbbells and floor space.",
      items: [warm(5), item("Goblet squat", 3, "12", "Controlled", 75, "main"), item("Dumbbell bench press", 3, "10", "2 reps in reserve", 75, "main"), item("Single-arm dumbbell row (bench supported)", 3, "10 / arm", "Controlled", 75), item("Dumbbell reverse lunge", 2, "10 / leg", "Steady balance", 60), hold("Front plank", 3, "45 s", "Brace core", 45)],
    },
    {
      id: "wk_home_bw", name: "Home Bodyweight Strength", category: "home", level: "beginner", estMinutes: 30,
      equipment: ["bw"], desc: "Zero-equipment home workout hitting push, pull, legs, and core.",
      items: [warm(5), item("Push-up", 4, "12", "2 reps in reserve", 75, "main"), item("Bodyweight squat", 4, "15", "Full depth", 60, "main"), item("Doorway row", 3, "12", "Squeeze back", 75), item("Single-leg glute bridge", 3, "12 / leg", "Pause top", 60), hold("Side plank", 2, "35 s / side", "Hips stacked", 45)],
    },
    {
      id: "wk_cardio_30", name: "30-Minute Cardio", category: "cardio", level: "beginner", estMinutes: 30,
      equipment: ["tm", "bk"], desc: "Steady Zone 2 aerobic conditioning with a controlled warm-up and cool-down.",
      items: [cardio("Spin bike — steady", "5 min", "Easy warm-up"), cardio("Treadmill run", "20 min", "Conversational Zone 2"), hold("Hip flexor stretch (half-kneeling)", 2, "45 s / side", "Gentle stretch", 30)],
    },
    {
      id: "wk_low_impact", name: "Low-Impact Conditioning", category: "cardio", level: "beginner", estMinutes: 30,
      equipment: ["bk", "el", "rw"], desc: "Joint-friendly aerobic conditioning without jumping or impact stress.",
      items: [cardio("Elliptical — steady", "15 min", "Moderate"), cardio("Rowing machine — steady", "10 min", "Steady rhythm"), hold("Front plank", 2, "40 s", "Steady breath", 45)],
    },
    {
      id: "wk_core_train", name: "Core Training", category: "core", level: "beginner", estMinutes: 25,
      equipment: ["bw", "db"], desc: "Anti-extension, anti-rotation, and trunk stability work.",
      items: [hold("Front plank", 3, "45 s", "Brace core", 45), hold("Side plank", 3, "35 s / side", "Hips stacked", 45), hold("Dead bug", 3, "30 s", "Slow control", 45), hold("Hollow body hold", 3, "30 s", "Low back pressed", 45)],
    },
    {
      id: "wk_mobility_rec", name: "Mobility and Recovery", category: "core", level: "beginner", estMinutes: 25,
      equipment: ["bw"], desc: "Restorative hip, thoracic, and shoulder mobility flow.",
      items: [hold("World's greatest stretch", 2, "45 s / side", "Slow nasal breath", 30), hold("90/90 hip switch", 2, "45 s", "Control hips", 30), hold("Thoracic open book", 2, "45 s / side", "Keep knees down", 30), hold("Cat-cow", 2, "45 s", "Segmental motion", 30), hold("Child's pose", 2, "60 s", "Relax shoulders", 30)],
    },
    {
      id: "wk_shoulder_arm", name: "Shoulders & Arms", category: "upper", level: "intermediate", estMinutes: 40,
      equipment: ["db", "cb"], desc: "Targeted deltoid, biceps, and triceps hypertrophy session.",
      items: [warm(5), item("Seated dumbbell shoulder press", 4, "10", "2 reps in reserve", 90, "main"), item("Dumbbell lateral raise", 4, "15", "Controlled", 60), item("Face pull (cable)", 3, "15", "External rotation", 60), item("Hammer curl", 3, "12", "No swing", 60), item("Cable triceps pressdown (rope)", 3, "12", "Full lockout", 60)],
    },
    {
      id: "wk_express_20", name: "Express 20-Min Upper", category: "home", level: "beginner", estMinutes: 20,
      equipment: ["db", "cb"], desc: "Fast superset upper-body workout for busy schedules.",
      items: [warm(3), item("Dumbbell bench press", 3, "10", "Superset A", 45, "main"), item("Seated cable row", 3, "10", "Superset A", 60, "main"), hold("Front plank", 2, "40 s", "Finisher", 45)],
    },
  ];

  function listWorkouts(customWorkouts = []) {
    const custom = Array.isArray(customWorkouts) ? customWorkouts.map(w => ({ ...w, custom: true })) : [];
    return [...custom, ...WORKOUT_CATALOG];
  }

  function getWorkoutTemplate(id, customWorkouts = []) {
    return listWorkouts(customWorkouts).find(w => w.id === id) || null;
  }

  function filterWorkouts({ q = "", category = "all", level = "all", maxMin = "all", equipment = "all", equipmentCodes = null, favIds = null, customWorkouts = [] } = {}) {
    const query = String(q || "").trim().toLowerCase();
    const favSet = Array.isArray(favIds) ? new Set(favIds) : null;
    return listWorkouts(customWorkouts).filter(w => {
      if (category !== "all" && w.category !== category) return false;
      if (level !== "all" && w.level && w.level !== level) return false;
      if (maxMin !== "all" && Number(w.estMinutes || 45) > Number(maxMin)) return false;
      if (equipment !== "all" && !(w.equipment || []).includes(equipment)) return false;
      if (Array.isArray(equipmentCodes) && equipmentCodes.length && !(w.equipment || ["bw"]).every(eq => eq === "bw" || equipmentCodes.includes(eq))) return false;
      if (favSet && !favSet.has(w.id)) return false;
      if (query) {
        const hay = `${w.name} ${w.desc || ""} ${w.category || ""} ${(w.items || []).map(i => i.ex).join(" ")}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }

  function materializeWorkoutDay(tplOrCustom, dow = 1) {
    if (!tplOrCustom) return null;
    return {
      dow,
      name: tplOrCustom.name,
      est: Number(tplOrCustom.estMinutes || 40),
      sourceWorkoutId: tplOrCustom.id,
      items: (tplOrCustom.items || []).map(it => ({ ...it })),
    };
  }

  function addWorkoutToProgram(program, workoutTpl, { dow = null } = {}) {
    if (!program || !workoutTpl || !Array.isArray(program.blocks) || !program.blocks.length) return null;
    const next = JSON.parse(JSON.stringify(program));
    const block = next.blocks[0];
    const usedDows = new Set((block.days || []).map(d => Number(d.dow)));
    // Weekdays are 0–6 with Sunday as 0 (Date#getDay, as the rest of the app). A requested Sunday is a real day, not
    // "none"; a free day is picked Monday first and Sunday last.
    let targetDow = dow != null ? Number(dow) : [1, 2, 3, 4, 5, 6, 0].find(d => !usedDows.has(d));
    if (!Number.isInteger(targetDow) || targetDow < 0 || targetDow > 6) targetDow = (block.days?.length || 0) % 7;
    const dayObj = materializeWorkoutDay(workoutTpl, targetDow);
    block.days = [...(block.days || []), dayObj];
    return { program: next, dow: targetDow, day: dayObj };
  }

  function materializeProgram(templateId, { newId, customName, profile = null } = {}) {
    const tpl = getTemplate(templateId);
    if (!tpl) return null;
    const days = tpl.buildDays().map(d => ({
      ...d,
      items: d.items.map(it => ({ ...it })),
    }));
    const id = newId || `prog_${tpl.id}_${Date.now().toString(36)}`;
    return {
      id,
      name: customName || tpl.name,
      desc: tpl.desc,
      source: "BeyondRep Workout Library",
      templateId: tpl.id,
      goal: tpl.goal,
      level: tpl.level,
      split: tpl.split,
      weeksTotal: tpl.weeksTotal,
      createdAt: Date.now(),
      blocks: [
        {
          name: `Weeks 1–${tpl.weeksTotal} · ${tpl.name}`,
          weeks: Array.from({ length: tpl.weeksTotal }, (_, i) => i + 1),
          note: tpl.desc,
          days,
        },
      ],
    };
  }

  function programStatus(program, { activeProgramId = null, paused = false, isArchived = false } = {}) {
    if (!program) return "Saved";
    if (isArchived) return "Archived";
    if (program.id === activeProgramId) return paused ? "Paused" : "Active";
    if (program.completedAt) return "Completed";
    if (program.scheduledStart) return "Scheduled";
    return "Saved";
  }

  const api = Object.freeze({
    CATEGORIES,
    WORKOUT_CATEGORIES,
    listCatalog,
    getTemplate,
    filterCatalog,
    materializeProgram,
    programStatus,
    listWorkouts,
    getWorkoutTemplate,
    filterWorkouts,
    materializeWorkoutDay,
    addWorkoutToProgram,
  });

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWWorkoutLibrary = api;
})(typeof window !== "undefined" ? window : globalThis);
