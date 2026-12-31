# Coach capability registry

Generated from `public/coach-capabilities.js` by `node test/coach-capabilities.test.cjs --write`. Do not edit by hand.

81 application functions: 77 supported, 2 partial, 0 missing, 2 excluded on purpose.

| Domain | Function | Read | Write | Verify | Undo | How Coach reaches it | Risk | Status |
|---|---|---|---|---|---|---|---|---|
| Workout | See the workout in progress (sets, weights, targets, rest) | yes | — | — | — | context | routine | supported |
| Workout | Log a set (reps, weight, effort) | yes | yes | yes | yes | tool:set | routine | supported |
| Workout | Correct the set just logged | yes | yes | yes | yes | tool:set | routine | supported |
| Workout | Swap, add, remove, reorder lifts; sets, reps, weight and rest for today | yes | yes | yes | yes | change+tool:workout_edit | routine | supported |
| Workout | Start, skip, pause or extend the rest timer | yes | yes | yes | yes | tool:timer | routine | supported |
| Workout | Warm-up and cool-down: start, skip, done | yes | yes | yes | yes | tool:workout | routine | supported |
| Workout | Finish the workout | yes | yes | yes | — | tool:workout | confirm | supported |
| Workout | Discard the workout in progress | — | — | — | — | ui | excluded | excluded (irreversible; Train screen only) |
| Program | See the plan, this week and upcoming days | yes | — | — | — | context+read:plan | routine | supported |
| Program | Swap exercises, prescriptions, days per week, minutes, deload | yes | yes | yes | yes | change+tool:workout_edit | confirm | supported |
| Program | Move or copy a whole planned workout to another day (one week or every week) | yes | yes | yes | yes | tool:schedule | confirm | supported (typed tool resolved against the saved plan; validated by the scheduling handler (done, running, past and occupied days)) |
| Program | Skip a planned day this week | yes | yes | yes | yes | tool:schedule | confirm | supported |
| Program | Swap two planned days | yes | yes | yes | yes | tool:schedule | confirm | supported |
| Program | Add, change or remove timed cardio blocks, repeated blocks and intervals on a planned day | yes | yes | yes | yes | change | confirm | supported (minutes/count blocks; occurrence targets one copy) |
| Program | Build a new plan (Builder, reviewed before saving) | — | yes | yes | — | change | confirm | supported |
| Program | General plan editor: add a day with any exercises or cardio, replace or append to any day's contents, make days rest days, rename days or the plan (one week, one phase or every week from now on) | yes | yes | yes | yes | tool:plan_edit | confirm | supported (days not listed are never touched; past weeks never rewritten; whole edit or nothing; saved through the verified program write) |
| Program | Create a brand-new plan exactly as dictated (any days, exercises, phases and length, for the user or someone else) and start it now, next Monday or later | — | yes | yes | yes | tool:plan_create | confirm | supported |
| Program | Create an exercise that isn't in the library while adding it to a plan or a logged workout | — | yes | yes | — | tool:plan_edit | confirm | supported |
| Program | Add a training day (repeats a planned workout there) | yes | yes | yes | yes | tool:schedule | confirm | supported |
| Program | Change every planned weight at once (by an amount or a percentage) | yes | yes | yes | yes | tool:workout_edit | confirm | supported |
| Program | Make the planned weeks harder or easier, for the program or one week | yes | yes | yes | yes | tool:workout_edit | confirm | supported |
| Program | Move one planned lift to another weekday, with its sets, reps and weights | yes | yes | yes | yes | tool:workout_edit | confirm | supported |
| Program | Add work for a muscle group: one more set on its exercises for the rest of the program | yes | yes | yes | yes | tool:workout_edit | confirm | supported |
| Program | Rename a planned workout in every week | yes | yes | yes | yes | tool:schedule | confirm | supported |
| Program | Move a planned lift first, last, or before or after another, or trade two lifts' places | yes | yes | yes | yes | tool:workout_edit | confirm | supported |
| Program | Pair two planned lifts as a superset, or take them apart | yes | yes | yes | yes | tool:workout_edit | confirm | supported |
| Program | Supersets, circuits, ramps, pyramids, drop sets, AMRAP sets, tempo and intervals, in a new plan or on one exercise, section or day of the current one | yes | yes | yes | yes | tool:plan_edit | confirm | supported |
| Program | Move every planned workout onto the weekdays named, in order, from next week | yes | yes | yes | yes | tool:schedule | confirm | supported |
| Program | Make every Nth week of the program a lighter deload week, from this week on | yes | yes | yes | yes | tool:schedule | confirm | supported |
| Program | Make one week of the program a lighter deload week | yes | yes | yes | yes | tool:schedule | confirm | supported |
| Program | Name the rest weekdays; the other weekdays become the training days from next week | yes | yes | yes | yes | tool:schedule | confirm | supported |
| Program | Move every planned workout one or two days later or earlier from next week | yes | yes | yes | yes | tool:schedule | confirm | supported |
| Program | Review a missed workout or schedule a missed exercise or session on an open day | yes | yes | yes | — | tool:schedule | confirm | supported |
| History | Past workouts by date or exercise | yes | — | — | — | read:history | routine | supported |
| History | Daily calendar recap with every workout, recorded nutrition totals and hydration | yes | — | — | — | read:history | routine | supported (Use {calendarDay:true,date:YYYY-MM-DD}.) |
| History | Progress and bests for an exercise | yes | — | — | — | read:exercise | routine | supported |
| History | Whole training history summarized for a personal strategy | yes | — | — | — | read:athlete_history | routine | supported |
| History | Correct a past set or add a missed set | yes | yes | yes | yes | tool:set | confirm | supported |
| History | Fix anything in a logged workout: sets, weights, reps, RIR, add/remove/replace exercises, name, note, date, time, duration | yes | yes | yes | yes | tool:history_edit | confirm | supported (whole edit or nothing; records recalculated; one guarded write) |
| History | Delete a past workout | yes | yes | yes | yes | tool:history_edit | confirm | supported (Undo restores it) |
| History | Log a workout that wasn't recorded | — | yes | yes | yes | tool:history_edit | confirm | supported |
| Nutrition | A day's food diary and selected nutrient totals (with recorded-food coverage) | yes | — | — | — | read:nutrition | routine | supported |
| Nutrition | Read the saved meal plan grocery lists, full duration, quantities when measured, and how to share or print | yes | — | — | — | read:nutrition | routine | supported (Use {grocery:true}; never combine alternative plans or invent missing quantities.) |
| Nutrition | Log food from a description (Coach's estimate, reviewed) | — | yes | yes | yes | tool:nutrition | confirm | supported |
| Nutrition | Restaurant menu nutrition (published values) and what to order | yes | — | — | — | read:restaurant | routine | supported (Chick-fil-A verified; other chains pending) |
| Nutrition | Log a previously saved portion again | — | yes | yes | yes | tool:nutrition | confirm | supported |
| Nutrition | Correct any diary entry on any day (name, calories, macros, built-in or custom nutrients) or remove it | yes | yes | yes | yes | tool:food_edit | confirm | supported |
| Nutrition | Change, remove or move a diary entry | yes | yes | yes | yes | tool:nutrition | confirm | supported |
| Nutrition | Copy yesterday's food diary into today, or clear today's or yesterday's diary | yes | yes | yes | yes | tool:nutrition | confirm | supported |
| Nutrition | Daily calorie and macro targets | yes | yes | yes | yes | read:nutrition+tool:nutrition | confirm | partial (Coach sets and uses them; not yet shown on the Nutrition screen (Dot's area)) |
| Body | Body weight and measurements | yes | — | — | — | read:body | routine | supported |
| Body | Log, correct or remove any body measurement on any day (weight, body fat, waist, chest, arms, neck, hips, thighs, calves) | yes | yes | yes | yes | tool:body | confirm | supported |
| Body | Log weight, waist or body fat | — | yes | yes | yes | tool:body | confirm | supported |
| Program | Plan around a trip: hotel versions of planned workouts, a pause, or keep the plan | yes | yes | yes | — | tool:schedule | confirm | supported |
| Recovery | Daily recovery check-in (fatigue, soreness, stress, sleep, pain), readiness status, and easier-today adjustments | yes | yes | yes | yes | tool:body+tool:schedule | routine | supported |
| Profile | Goals, experience, equipment, days and minutes | yes | — | — | — | context | routine | supported |
| Profile | Change goals, goal weight, experience, equipment, movement limits or exercises to avoid | yes | yes | yes | yes | tool:profile | confirm | supported |
| Equipment | Per-exercise machine setup and weight jumps (seat, grip, attachment, note, smallest weight increment) | yes | yes | yes | yes | tool:profile | confirm | supported |
| Workout | Pinned per-exercise notes shown before the first set | yes | yes | yes | — | tool:profile | routine | supported |
| Workout | Custom display names for any exercise | yes | yes | yes | yes | tool:profile | confirm | supported |
| Preferences | Coach memory notes | yes | — | — | — | read:memory | routine | supported |
| Preferences | Remember or forget a preference | yes | yes | yes | — | tool:memory | confirm | supported |
| Preferences | Remember something for a limited time (it stops applying after the date) | yes | yes | yes | — | tool:memory | confirm | supported |
| Settings | App settings | yes | — | — | — | read:settings | routine | supported |
| Settings | Units, default rest, RPE, sounds, vibration, voice cues, workout-day start, auto-apply, features | yes | yes | yes | yes | tool:settings | confirm | supported |
| Settings | Any app setting, several at once: appearance, accent color, text size, layout, plates and bar, Coach name, Guided Coach behavior, nutrition and Today cards | yes | yes | yes | yes | tool:settings | confirm | supported (one schema of every user-facing setting; consent, permissions, purchases and account security excluded) |
| Settings | Coach voice, style, intensity and frequency | yes | yes | yes | yes | tool:settings | confirm | supported |
| Settings | AI consent, sync, sign-in and backups | — | — | — | — | ui | excluded | excluded (consent stays with the person) |
| Reminders | Workout reminder window and days | yes | — | — | — | read:reminders | routine | supported |
| Reminders | Change workout reminders | yes | yes | yes | — | tool:reminders | routine | supported |
| Hydration | Log, correct and check daily water intake | yes | yes | yes | yes | tool:hydration | routine | supported |
| Hydration | Change the daily water target | yes | yes | yes | — | tool:hydration | routine | supported |
| Equipment | List and switch saved gym environments | yes | yes | yes | — | tool:gym | routine | supported |
| Settings | Set Coaching autonomy (recommend, adaptive, advanced) | yes | yes | yes | — | tool:autonomy | routine | supported |
| Coach | Execute multiple coordinated actions with per-step verification | yes | yes | yes | — | tool:batch | routine | supported |
| Equipment | Equipment available today / at a named gym | yes | yes | yes | yes | tool:gym | confirm | supported |
| Equipment | Record an equipment weight limit for today's workout or one saved gym, with ways to keep training around it | yes | yes | yes | yes | tool:gym | confirm | supported |
| Fitness tests | Fitness test attempts and readings | yes | — | — | — | read:tests | routine | supported |
| Fitness tests | Record a fitness test attempt | — | — | — | — | ui | routine | partial (protocol confirmation stays on the Fitness test screen) |
| App help | Open an app screen without reading its private contents | — | — | — | — | tool:navigate | routine | supported |
| App help | Explain how to use a BeyondRep feature and link to its screen (verified Learning Center guides) | yes | — | — | — | read:help | routine | supported (typed "how do I…" questions are answered on the device; voice and Watch Coach read them through beyondrep_read {kind:"help"}) |

## Gaps to close

- **Daily calorie and macro targets** (partial): Coach sets and uses them; not yet shown on the Nutrition screen (Dot's area)
- **Record a fitness test attempt** (partial): protocol confirmation stays on the Fitness test screen
