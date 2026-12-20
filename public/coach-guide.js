// BeyondRep Interactive Guide Registry & Search (UMD).
// Covers all core workflows, platform limitations (such as iOS foreground wake-word
// rules), and non-repetitive tutorial dismissal state.
(function (root) {
  "use strict";

  const TOPICS = Object.freeze([
    { id: "getting_started", title: "Getting started", route: "#today", summary: "Set your goals, equipment, and schedule in Fitness Profile or Build a Plan with Coach." },
    { id: "create_workouts", title: "Creating workouts", route: "#build/manual", summary: "Start a blank workout anytime on Today, or use Workout for today for a quick session." },
    { id: "create_programs", title: "Creating training programs", route: "#build", summary: "Use Coach Builder or Manual Builder to generate multi-week strength, hypertrophy, or conditioning plans." },
    { id: "ai_coach", title: "Using AI Coach", route: "#coach", summary: "Type or speak naturally to ask questions, adjust weights, swap exercises, or review training." },
    { id: "hands_free", title: "Activating hands-free Coach", route: "#settings/coach", summary: "Enable Hey Coach in Settings → Coach. On iOS, on-device wake listening works while BeyondRep is open in the foreground; use Watch or notifications when locked." },
    { id: "coach_name", title: "Customizing the Coach name", route: "#settings/coach", summary: "Change Coach's name in Settings → Coach; the wake phrase automatically updates to Hey <Name>." },
    { id: "workout_music", title: "Using music during workouts", route: "#train", summary: "Play Apple Music, Spotify, or local files. Coach ducks music briefly while speaking and restores playback afterward." },
    { id: "logging_sets", title: "Logging sets", route: "#train", summary: "Tap sets directly, speak them hands-free, or tap Log Set from your Apple Watch." },
    { id: "changing_exercises", title: "Changing exercises", route: "#plan", summary: "Swap, add, remove, or reorder exercises manually in Plan or by asking Coach." },
    { id: "schedules", title: "Managing workout schedules", route: "#settings/reminders", summary: "Configure fixed days, rotating shifts, quiet sleep hours, or pause for travel." },
    { id: "nutrition", title: "Tracking nutrition", route: "#fuel", summary: "Log meals by typing, scanning barcodes, or telling Coach what you ate." },
    { id: "progress", title: "Understanding progress", route: "#review", summary: "Track strength trends, personal records, training volume, and weekly/monthly consistency." },
    { id: "apple_health", title: "Connecting Apple Health", route: "#connect", summary: "Import outside workouts and Watch heart rate or save finished BeyondRep sessions to Apple Health." },
    { id: "apple_watch", title: "Using Apple Watch", route: "#settings", summary: "View live sets, rest timers, heart rate, and log sets from your wrist—even offline when out of iPhone range." },
    { id: "subscriptions", title: "Managing subscriptions", route: "#settings", summary: "View Essential, Pro, and Elite tiers, restore purchases, or manage Family Sharing in Settings." },
    { id: "rollover", title: "Changing workout-day rollover", route: "#settings/reminders", summary: "Set Workout day starts (e.g. 04:00 AM) so late-night or overnight workouts stay on the right training day." },
    { id: "report_problem", title: "Reporting problems", route: "#help", summary: "Use Report a problem in Help & status; diagnostics exclude private chat and health notes." },
  ]);

  function searchTopics(query = "") {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return [...TOPICS];
    return TOPICS.filter(t => t.title.toLowerCase().includes(q) || t.summary.toLowerCase().includes(q));
  }

  function unseenTopics(dismissedIds = []) {
    const seen = new Set(Array.isArray(dismissedIds) ? dismissedIds : []);
    return TOPICS.filter(t => !seen.has(t.id));
  }

  const api = Object.freeze({ TOPICS, searchTopics, unseenTopics });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWInteractiveGuide = api;
})(typeof window !== "undefined" ? window : globalThis);
