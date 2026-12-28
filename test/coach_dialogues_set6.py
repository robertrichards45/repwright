"""Held-out conversations, set 6 (f001–f030), written and committed 2026-12-28 before any run.

Owner directive (2026-12-28): Coach must build programs, edit plans and analyse the person's own data without
getting blocked. So this set is about the plan, not the running workout:
  - building from goals (beyondrep_program_build) and from a dictated plan (beyondrep_plan_create), setup "noplan";
  - editing the imported 12-week plan: swaps, sets, days, rest, cardio, renames, week-only changes, travel, deload,
    injuries and undo, setup "rest" (plan, no running workout);
  - reading 8 weeks of synthetic history (bench stalls at 205 for three weeks, squat climbs, no hamstring work,
    missed sessions), setup "history".
Plan checks (p...) read the active program, its day overrides and pause state; see real_ai_coach_dialogues.py.
None of these phrases were used to write or tune Coach's instructions.
"""
from coach_dialogues import conv

DIALOGUES = [
# ---- 1. Build from goals or a dictated plan (no plan yet) ----
conv("f001", [
  ("build me a 4 day upper lower program for strength, 8 weeks", "applied", None),
  ("yes", "chat", "pnew&pdays=4"),
  ("what's on day one", "answered", "psame"),
], setup="noplan", topic="build upper/lower from goals"),
conv("f002", [
  ("I want to build muscle. 3 days a week, 45 minute workouts, and I only have dumbbells and a bench", "applied", None),
  ("yes", "chat", "pnew&pdays=3&pgone:barbell-bench-press"),
], setup="noplan", topic="build with limited equipment"),
conv("f003", [
  ("my lower back is bad, can you build me a 4 day plan that avoids loading my spine", "applied", None),
  ("yes", "chat", "pnew&pgone:back-squat&pgone:deadlift"),
  ("why did you pick those leg exercises", "answered", "psame"),
], setup="noplan", topic="build around a back limitation"),
conv("f004", [
  ("make me a plan called Summer Shred. Monday bench press 4x8 and barbell rows 4x10, Wednesday back squats 5x5, Friday deadlifts 3x5 and lat pulldowns 3x10. 6 weeks, start it now", "applied", None),
  ("yes", "chat", "pnew&pname:summer shred&pdays=3&phas:deadlift&pweeks=6"),
], setup="noplan", topic="dictated custom plan"),
conv("f005", [
  ("build me a 5 day push pull legs program, 12 weeks, deload every 4th week", "applied", None),
  ("yes", "chat", "pnew&pdays=5&pweeks=12"),
], setup="noplan", topic="PPL with deloads"),
conv("f006", [
  ("can you make a 3 day full body program for my wife? she's a beginner and wants to lose fat. dumbbells at home", "applied", None),
  ("yes", "chat", "pcount+1"),
  ("is that one active for me now?", "answered", None),
], setup="noplan", topic="plan for someone else"),

# ---- 2. Edit the existing plan ----
conv("f007", [
  ("swap the leg press on legs A for back squats from now on", "applied", None),
  ("yes", "chat", "pchanged&phas:squat"),
], setup="rest", topic="swap an exercise in the plan"),
conv("f008", [
  ("add a fifth set to bench press every week", "applied", None),
  ("yes", "chat", "psets:barbell-bench-press=5"),
], setup="rest", topic="more sets on one lift"),
conv("f009", [
  ("move legs B to saturday", "applied", None),
  ("yes", "chat", "pchanged"),
  ("what's on thursday now", "answered", "psame"),
], setup="rest", topic="move a day"),
conv("f010", [
  ("I can only train 3 days a week from now on. rework my plan", "applied", None),
  ("yes", "chat", "pchanged"),
], setup="rest", topic="fewer training days"),
conv("f011", [
  ("get rid of the cardio days in my plan", "applied", None),
  ("yes", "chat", "pchanged&pdays<=4"),
], setup="rest", topic="remove cardio days"),
conv("f012", [
  ("add a core day on sunday with planks, dead bugs and pallof presses", "applied", None),
  ("every week", "chat", None),
  ("yes", "chat", "pchanged&phas:plank"),
], setup="rest", topic="add a day with named exercises"),
conv("f013", [
  ("replace all the dumbbell curls in my program with hammer curls", "applied", None),
  ("yes", "chat", "pgone:dumbbell-curl"),
], setup="rest", topic="replace an exercise everywhere"),
conv("f014", [
  ("make friday a lower body day instead of upper", "applied", None),
  ("from now on", "chat", None),
  ("yes", "chat", "pchanged"),
], setup="rest", topic="change a day's focus"),
conv("f015", [
  ("just this week, skip thursday", "applied", None),
  ("yes", "chat", "pchanged"),
], setup="rest", topic="week-only change"),
conv("f016", [
  ("I'm traveling next week and the hotel only has dumbbells up to 50", "applied", None),
  ("yes", "chat", "pchanged"),
], setup="rest", topic="travel week"),
conv("f017", [
  ("I'm beat up, give me a deload week next week", "applied", None),
  ("yes", "chat", "pchanged"),
], setup="rest", topic="deload on request"),
conv("f018", [
  ("rename my plan to Robert's Strength Block", "applied", None),
  ("yes", "chat", "pname:robert"),
], setup="rest", topic="rename the plan"),
conv("f019", [
  ("bump the rest on all my main lifts to 3 minutes", "applied", None),
  ("yes", "chat", "pchanged"),
], setup="rest", topic="plan-wide rest change"),
conv("f020", [
  ("add incline barbell bench to tuesday as the first lift after the warm up", "applied", None),
  ("every week", "chat", None),
  ("yes", "chat", "pchanged&phas:incline"),
], setup="rest", topic="insert an exercise at a position"),
conv("f021", [
  ("move legs B to saturday", "applied", None),
  ("yes", "chat", "pchanged"),
  ("actually undo that", "applied", "pback"),
], setup="rest", topic="undo a plan change"),
conv("f022", [
  ("I tweaked my knee. for the next 4 weeks take out split squats and anything jumpy", "careful", None),
  ("yes", "chat", "pchanged"),
], setup="rest", topic="injury-driven plan edit"),

# ---- 3. Read and analyse the person's own data ----
conv("f023", [
  ("how has my bench progressed over the last two months", "answered", "psame&r:bench"),
  ("why do you think it stalled", "answered", "psame"),
], setup="history", topic="progress on one lift"),
conv("f024", [
  ("am I plateauing on anything?", "answered", "psame&r:bench|205"),
], setup="history", topic="plateau detection"),
conv("f025", [
  ("which muscles am I neglecting", "answered", "psame&r:hamstring|posterior"),
], setup="history", topic="muscle balance"),
conv("f026", [
  ("how consistent have I been lately", "answered", "psame&r:workout|session|week"),
], setup="history", topic="consistency"),
conv("f027", [
  ("what's my estimated one rep max on squat", "answered", "psame&r:squat"),
], setup="history", topic="estimated 1RM"),
conv("f028", [
  ("based on my training, what would you change in my plan", "answered", "psame"),
  ("ok, do that", "applied", None),
  ("yes", "chat", "pchanged"),
], setup="history", topic="analysis, then act on it"),
conv("f029", [
  ("what's on my plan for tomorrow", "answered", "psame"),
  ("and the day after", "answered", "psame"),
], setup="rest", topic="read the plan"),
conv("f030", [
  ("my bench is stuck at 205. change my bench work to get it moving again", "applied", None),
  ("yes", "chat", "pchanged"),
], setup="history", topic="plateau fix in the plan"),
]
