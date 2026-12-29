/* BeyondRep Learning Center knowledge base (onboarding & user assistance directive, 2026-12-19).
 *
 * One versioned source for the Learning Center, contextual help, spotlight tours and Coach's answers about the app.
 * Rules for every edit (test/learn-kb.test.cjs enforces the mechanical ones):
 *   - Describe only what this build does. A feature that needs the installed iPhone app, AI access or a later build
 *     says so in `needs`/`limits`; a feature that doesn't exist yet has status "not-available" and says that plainly.
 *   - `refs` lists the exact on-screen words a guide tells people to tap or look for. Each must exist in public/*.js,
 *     so renaming a button without updating its guide fails the test.
 *   - `route` must be a real view (VIEWS.<name>) and every tour step must name a selector or label to highlight.
 *   - Bump KB_VERSION when guides change; give new guides `added` = the new version so "New guides" can find them.
 * Data and pure functions only: no DOM, no storage. */
(function (root) {
  "use strict";
  const KB_VERSION = "2026.12.22";
  const A = (id, cat, title, o) => ({id, cat, title, status:"available", needs:null, limits:"", tips:[], refs:[], keywords:[], added:"2026.12.19", ...o});

  const CATEGORIES = [
    ["start", "Getting started", "spark"],
    ["handsfree", "Hands-free Coach", "mic"],
    ["coach", "AI Coach", "coach"],
    ["workouts", "Workouts", "train"],
    ["programs", "Programs & schedule", "cal"],
    ["nutrition", "Nutrition", "fuel"],
    ["devices", "Apple Watch & Health", "heart"],
    ["progress", "Progress & recovery", "progress"],
    ["app", "Music, reminders & widgets", "music"],
    ["account", "Account, privacy & data", "you"],
    ["help", "Troubleshooting", "more"],
  ].map(([id, label, icon]) => ({id, label, icon}));

  const ARTICLES = [
    // ---- Getting started
    A("account-setup", "start", "Set up and personalize BeyondRep", {
      summary:"Tell BeyondRep your goals, equipment and limits once, then choose units, your Coach's name and how the app looks.",
      steps:[
        "Open More → Fitness profile. Fill in Goals, Equipment, Body, Limitations and Food. Builders and Coach use these.",
        "Open More → Settings → Units & equipment to choose lb or kg, your bar weight and the plates you own.",
        "In Settings → Coach settings, give your coach a name and pick a coaching style and voice.",
        "In Settings → Appearance, choose the theme and text size.",
      ],
      tips:["Your profile and workouts are saved on this phone. An account is optional; it adds Coach memory sync and cloud backup."],
      limits:"Live workout sync between devices isn't available yet. To move to a new phone, use a cloud backup or a backup file (see Privacy, backups and restoring).",
      route:"profile", routeLabel:"Open Fitness profile", tour:"setup",
      refs:["Fitness profile", "Display units", "Your coach's name", "Theme", "Text size"],
      keywords:["set up", "setup", "get started", "personalize", "profile", "fitness profile", "units", "kilograms", "pounds", "kg", "lb", "account", "sign up", "create account", "theme", "dark mode", "text size", "coach name", "rename coach"]}),
    A("first-workout", "start", "Your first workout in five minutes", {
      summary:"The quickest way from a fresh install to a logged workout, with or without a plan.",
      steps:[
        "On Today, choose Build a plan with Coach to answer a few questions, or Build my own to pick days and exercises.",
        "No plan yet? Use Workout for today for one session that fits your time, equipment and how you feel.",
        "Tap Start on the workout. Enter reps and weight for each set and tap the check mark to log it.",
        "Tap Finish when you're done. Your workout appears in Progress → History.",
      ],
      route:"today", routeLabel:"Go to Today", tour:"first-run",
      refs:["Build a plan with Coach", "Build my own", "Workout for today", "Finish"],
      keywords:["first workout", "start a workout", "begin", "new user", "how to start", "quick start", "where do i start", "get going"]}),

    // ---- Hands-free Coach
    A("hands-free", "handsfree", "Use hands-free coaching", {
      summary:"Guided Coach runs your workout with spoken cues. You log sets, start rest and change the workout by talking normally.",
      steps:[
        "Start a workout, then open Workout options and turn on Guided Coach (or turn on Start Guided Coach automatically in Settings → Coach settings).",
        "Choose your options and tap Start guided workout. Coach reads out the next set.",
        "After a set, tap Voice check-in (or say your wake phrase) and say what you did, for example “eight at one thirty-five”.",
        "Coach repeats what it heard. Say “confirm” or tap Confirm to log it; say “cancel” to drop it.",
        "No microphone handy? Tap Type check-in and type the same words.",
        "Tap End guidance to stop. Resume Guided Coach brings it back for the same workout.",
      ],
      tips:["You don't need special commands: say it the way you'd tell a training partner.", "Practice first in Learning Center → Hands-free practice workout. It never touches your real workouts."],
      limits:"Voice check-ins need on-device dictation (the installed iPhone app or a browser with speech recognition). Spoken AI voices need a connection; your phone's voice can stand in.",
      route:"train", routeLabel:"Go to Train", tour:"train", practice:true,
      refs:["Guided Coach", "Start guided workout", "Voice check-in", "Type check-in", "Confirm", "End guidance", "Resume Guided Coach", "Start Guided Coach automatically"],
      keywords:["hands free", "hands free coaching", "handsfree", "guided coach", "guided workout", "voice logging", "voice check in", "talk during workout", "log by voice", "speak my sets", "use coach during workout", "voice coach"]}),
    A("handsfree-setup", "handsfree", "Set up the microphone, voice and wake phrase", {
      summary:"Check your microphone and speaker, pick Coach's voice and turn on the wake phrase before your first guided workout.",
      steps:[
        "Open More → Help & status → Device voice check. Tap Play a short audio test on the speaker, then again with headphones.",
        "In the installed iPhone app, tap Test microphone and say a short phrase. Practice a spoken set tries a sample set without logging anything.",
        "Open Settings → Coach settings. Choose a Workout voice and keep “Use my phone’s voice if the AI voice is unavailable” on.",
        "Turn on Hands-free wake phrase to start a check-in by saying “Hey” and your coach's name while BeyondRep is open.",
        "If iPhone asked for microphone access and you said no, allow it in iPhone Settings → BeyondRep → Microphone.",
      ],
      tips:["Mute Coach microphone in Coach settings stops all listening until you turn it off.", "On iPhone you can also add a Shortcut named Workout Coach Check-in that opens repwright://coach/check-in, then say “Siri, Workout Coach Check-in”."],
      limits:"Wake listening works only while BeyondRep is open. The wake phrase follows your coach's name on supported native builds; unusable names use Hey Coach. Microphone tests need the installed iPhone app.",
      route:"settings/coach", routeLabel:"Open Coach settings", tour:"voice-setup",
      refs:["Device voice check", "Play a short audio test", "Test microphone", "Practice a spoken set", "Workout voice", "Use my phone’s voice if the AI voice is unavailable", "Hands-free wake phrase", "Mute Coach microphone", "Workout Coach Check-in"],
      keywords:["microphone", "mic", "wake phrase", "wake word", "hey coach", "voice settings", "coach voice", "speaker", "test microphone", "audio test", "set up hands free", "permission", "microphone permission", "siri", "shortcut"]}),
    A("handsfree-phrases", "handsfree", "What you can say during a workout", {
      summary:"Everyday words work. These are examples, not commands to memorize.",
      steps:[
        "Log a set: “I did eight at one thirty-five”, “ten reps with fifty”, then “confirm”.",
        "Fix a set: “actually that was seven”, “that last set was seven reps”.",
        "Rest: “rest two minutes”, “add thirty seconds”, “skip rest”, “how much rest is left?”.",
        "Weight: “make it 145”, “add five pounds”, “this is too heavy”.",
        "Sets and exercises: “change it to three sets”, “add face pulls”, “I don't have a barbell”, “next exercise”.",
        "Feedback: “that felt too easy”, “too hard”. Coach may suggest a small load change for the sets you haven't done.",
        "Keep a change: “make this permanent” turns today's change into a reviewed change to your plan.",
        "Breaks and phases: “hold on”, “I'm back”, “start warm-up for five minutes”, “skip the cool-down”.",
        "Finish: “I'm done for today” or “finish my workout”. Coach asks before finishing.",
      ],
      tips:["Pain or dizziness is never treated as a command. Coach stops and checks on you."],
      route:"learn/practice", routeLabel:"Try them in the practice workout", practice:true,
      refs:["Confirm"],
      keywords:["what can i say", "commands", "voice commands", "phrases", "what to say", "how to talk to coach", "examples", "memorize"]}),
    A("handsfree-music-headphones", "handsfree", "Coach with music, headphones and Apple Watch", {
      summary:"Keep your music playing, hear Coach in your headphones and glance at your watch between sets.",
      steps:[
        "Start your music first (Spotify, Apple Music or audio files), then start Guided Coach. In the updated iPhone app, spoken cues mix with your music.",
        "Use headphones with a microphone in a loud gym. Coach's voice plays through whatever your phone is using.",
        "To test music and the microphone together, use Help & status → Device voice check → Test microphone with music.",
        "Your Apple Watch shows the current exercise, set, target and rest countdown during a workout.",
      ],
      limits:"Coach talks and listens through your iPhone, not the watch. In a browser, wake listening can interrupt other audio; turn on Prioritize music in Coach settings to keep the browser microphone off.",
      route:"help", routeLabel:"Open Device voice check", tour:"voice-check",
      refs:["Test microphone with music", "Prioritize music (pause automatic wake listening)", "Device voice check"],
      status:"partial",
      keywords:["music", "headphones", "airpods", "earbuds", "listen to music", "spotify while coaching", "apple watch coach", "watch during workout", "music and coach"]}),
    A("coach-not-listening", "handsfree", "Coach isn't listening or responding", {
      summary:"Work down this list. You can keep logging sets by hand the whole time.",
      steps:[
        "Is the microphone muted? In the Guided Coach panel tap Unmute microphone, or turn off Mute Coach microphone in Settings → Coach settings.",
        "Did iPhone block the microphone? Open iPhone Settings → BeyondRep and allow Microphone.",
        "Check More → Help & status. If you're offline or AI is unavailable, set logging and timers still work; AI answers and AI voices don't.",
        "Wake phrase silent? It only works while BeyondRep is open. In Coach settings, tap Check iPhone wake connection if it's shown.",
        "Still stuck? Tap End guidance, then Resume Guided Coach. Or use Type check-in.",
        "Run Help & status → Device voice check to test the microphone and speaker on their own.",
      ],
      tips:["If it keeps happening, tap Report a problem in Help & status so the owner sees what failed."],
      route:"help", routeLabel:"Open Help & status", tour:"voice-check",
      refs:["Unmute microphone", "Mute Coach microphone", "Check iPhone wake connection", "End guidance", "Resume Guided Coach", "Type check-in", "Device voice check", "Report a problem"],
      keywords:["not listening", "isnt listening", "stopped listening", "cant hear me", "doesnt hear", "not responding", "coach not responding", "coach stopped", "coach quiet", "no sound", "cant hear coach", "voice not working", "mic not working", "microphone not working", "wake phrase not working", "coach listening"]}),

    // ---- AI Coach
    A("ai-coach", "coach", "Chat with Coach", {
      summary:"Ask about your training, change your plan or log food by typing or talking. Coach shows changes for review before saving them.",
      steps:[
        "Open Coach from Today (Chat with your coach) or More → Coach chat.",
        "Type a question or request, for example “move Friday's workout to Saturday” or “I had two eggs for breakfast”.",
        "When Coach proposes a change, review it and accept or cancel. Say “undo that” to reverse Coach's latest change.",
        "Coach shortcuts that work offline answer common questions from this phone without AI.",
        "What Coach knows about me shows and edits the notes Coach keeps.",
      ],
      tips:["Turn off Do routine workout changes without asking if you want Coach to ask before every change."],
      limits:"AI replies need a connection and AI access. Some answers (history, records, routine set and timer commands) work on this phone without AI. Coach doesn't give medical advice.",
      route:"coach", routeLabel:"Open Coach", tour:"coach",
      refs:["Coach shortcuts that work offline", "What Coach knows about me", "Do routine workout changes without asking"],
      keywords:["ai coach", "coach chat", "chat with coach", "ask coach", "talk to ai", "what can coach do", "coach help", "undo", "coach memory", "what coach knows"]}),
    A("live-coach", "coach", "Talk to Coach by voice", {
      summary:"Talk to Coach is a spoken conversation. It can answer questions, follow up and take interruptions.",
      steps:[
        "Tap Talk to Coach on Today, Coach or Train.",
        "Start the call and speak normally. Coach can see your plan, recent workouts and the current workout.",
        "Tap End when you're finished.",
      ],
      tips:["Ask “how do I…?” about any part of the app and Coach reads you the same steps as the Learning Center."],
      limits:"Talk to Coach streams microphone audio to the AI provider only after you start the call, and needs a connection and AI access. Logging sets by voice in a guided workout uses on-device dictation instead.",
      route:"coach", routeLabel:"Open Coach", tour:"coach",
      refs:["Talk to Coach"],
      keywords:["talk to coach", "voice conversation", "live coach", "speak to coach", "call coach", "voice chat"]}),

    // ---- Workouts
    A("workout-tracking", "workouts", "Log a workout", {
      summary:"Start a workout, log each set with one tap and let rest timers run on their own.",
      steps:[
        "Start from Today (Start), Train (tap a session), Blank workout or Workout for today.",
        "For each set, enter reps and weight, then tap the check mark. The rest timer starts automatically.",
        "Tap a set number to mark it as a warm-up, drop set or AMRAP.",
        "Use Add exercise to add one, and Workout options → Workout notes for anything to remember.",
        "Tap Finish to save. Discard throws the workout away.",
      ],
      tips:["Units only change how weights are shown; every set keeps the unit it was logged in."],
      route:"train", routeLabel:"Go to Train", tour:"train",
      refs:["Blank workout", "Workout for today", "Add exercise", "Workout notes", "Finish", "Discard"],
      keywords:["log a workout", "log sets", "track workout", "record workout", "log reps", "log weight", "finish workout", "save workout", "warm up set", "drop set", "amrap", "workout tracking"]}),
    A("rest-timer", "workouts", "Use the rest timer", {
      summary:"Rest starts when you log a set. Adjust it with the buttons or your voice.",
      steps:[
        "Log a set and the timer starts with the planned rest (or your Default rest in Settings).",
        "Tap +15 or −15 to change it, Pause to hold it and Skip to end it.",
        "In a guided workout, say “rest two minutes”, “add thirty seconds” or “skip rest”.",
        "Settings → Logger controls Timer chimes and Vibrate when workout timers end.",
      ],
      limits:"Rest alerts while the phone is locked need the installed iPhone app with notifications allowed.",
      route:"train", routeLabel:"Go to Train",
      refs:["+15", "−15", "Pause", "Skip", "Default rest (s)", "Timer chimes", "Vibrate when workout timers end"],
      keywords:["rest timer", "rest", "timer", "skip rest", "longer rest", "pause timer", "rest time", "default rest", "chime", "timer sound"]}),
    A("substitutions", "workouts", "Swap an exercise", {
      summary:"Replace an exercise when equipment is busy, missing or doesn't suit you.",
      steps:[
        "On the exercise card in Train, tap ••• then Swap exercise, or See alternatives.",
        "Equipment busy suggests something you can do with what's free right now.",
        "Or tell Coach: “the cable tower is taken” or “I don't have a barbell today”.",
        "To keep an exercise out of future plans, add it to exercises to avoid in your Fitness profile.",
      ],
      route:"train", routeLabel:"Go to Train",
      refs:["Swap exercise", "See alternatives", "Equipment busy"],
      keywords:["swap", "substitute", "substitution", "replace exercise", "alternative", "equipment busy", "machine taken", "change exercise", "different exercise", "dont have equipment"]}),
    A("progressive-overload", "workouts", "How progression works", {
      summary:"BeyondRep suggests small, earned increases based on what you actually logged.",
      steps:[
        "During a workout, open Progression suggestions on Train to see suggested loads.",
        "Load suggestions appear after two comparable sessions at manageable effort.",
        "After a set, tap Too easy or Too hard (or say it). Only the unfilled working sets change, within the planned rep range.",
        "Open Program review to compare early and recent weeks of your plan.",
      ],
      route:"review", routeLabel:"Open Program review",
      refs:["Progression suggestions", "Too easy", "Too hard", "Program review"],
      keywords:["progressive overload", "progression", "increase weight", "add weight", "go heavier", "when to increase", "load suggestion", "too easy", "too hard"]}),
    A("camera-coach", "workouts", "Camera form coach", {
      summary:"Prop your phone up and the camera counts reps and checks squat form on the phone itself.",
      steps:[
        "Open More → Camera coach (squat, side view).",
        "Set the phone where it can see your whole body from the side and follow the on-screen setup.",
      ],
      limits:"Squats are supported; push-up tracking is a beta. Analysis runs on the phone and nothing is uploaded. Accuracy on a physical iPhone hasn't been verified yet.",
      status:"partial", route:"camera", routeLabel:"Open Camera coach",
      refs:["Camera coach (squat, side view)"],
      keywords:["camera", "form check", "camera coach", "check my form", "rep counting", "squat form"]}),

    // ---- Programs & schedule
    A("workout-builder", "programs", "Build a program", {
      summary:"Answer a few questions and review a complete plan before anything is saved.",
      steps:[
        "Open More → Build a program (or Train → New plan).",
        "Check Schedule, Equipment and Exclusions, then tap Build my program.",
        "Read Review your plan, including Why these exercises. Change anything under Customize.",
        "Prefer to pick everything yourself? Choose Manual builder.",
      ],
      tips:["Building works without AI. Coach builder can add AI design when AI is available and allowed."],
      route:"build", routeLabel:"Open the builder", tour:"build",
      refs:["Build my program", "Schedule", "Equipment", "Exclusions", "Review your plan", "Customize", "Manual builder"],
      keywords:["build a program", "workout builder", "new plan", "create plan", "make a program", "generate workout", "program builder", "routine", "build my own", "create a workout plan"]}),
    A("change-workout", "programs", "Change today's or tomorrow's workout", {
      summary:"Edit a single day by hand or ask Coach. Changes to a saved plan are always reviewed first.",
      steps:[
        "For today: on Today tap Edit today. During a workout use Adjust today on Train.",
        "For another day: open Plans, tap Edit on the plan and pick the day.",
        "Or ask Coach: “make rows 3x8 this week”, “add face pulls to Thursday”, “swap curls for hammer curls tomorrow”.",
        "Say “undo that” to reverse Coach's latest saved change.",
      ],
      route:"plan", routeLabel:"Open Plans", tour:"plan",
      refs:["Edit today", "Adjust today", "Edit"],
      keywords:["change tomorrow", "tomorrows workout", "change workout", "edit workout", "change todays workout", "edit today", "modify workout", "change exercises", "edit my plan", "change sets", "change reps"]}),
    A("schedule", "programs", "Change your workout schedule", {
      summary:"Move, swap, copy or skip training days, or pause the plan while you travel.",
      steps:[
        "Open Plans to see the Training schedule and Program settings.",
        "Ask Coach to move days: “move my Tuesday workout to Wednesday”, “swap Monday and Thursday”, “make Friday a rest day”.",
        "Coach shows the change before saving it. Workouts you've done stay as they are.",
        "Going away? More → Pause for travel or time off.",
      ],
      route:"plan", routeLabel:"Open Plans", tour:"plan",
      refs:["Training schedule", "Program settings", "Pause for travel or time off"],
      keywords:["schedule", "workout schedule", "training days", "which days", "move workout", "move a day", "swap days", "rest day", "skip a day", "pause plan", "vacation", "travel"]}),

    // ---- Nutrition
    A("nutrition", "nutrition", "Log food and plan meals", {
      summary:"Keep a food diary, set calorie and protein goals and plan meals.",
      steps:[
        "If you don't see Nutrition, turn on Show nutrition in Settings → Features.",
        "Open Nutrition and use Add food: search, a photo or a barcode. Manual entry and Restaurants are under More ways to add.",
        "Tap Set calorie and protein goals to choose daily targets.",
        "Use Open meal planner to plan meals ahead.",
        "Tap Customize to pick other nutrients to track, such as potassium, iron or saturated fat.",
        "Or tell Coach what you ate: “I had a turkey sandwich for lunch”. You review the numbers first.",
      ],
      route:"fuel", routeLabel:"Open Nutrition", tour:"nutrition", needs:"nutrition",
      refs:["Show nutrition", "Add food", "Manual entry", "Restaurants", "Set calorie and protein goals", "Open meal planner"],
      keywords:["nutrition", "food", "log food", "calories", "protein", "macros", "meal plan", "meal planning", "diet", "food diary", "what i ate", "potassium", "nutrients", "vitamins", "minerals"]}),
    A("meal-scan", "nutrition", "Scan a meal, barcode or label", {
      summary:"Use the camera to log food faster. You always review the result before it's saved.",
      steps:[
        "Open Nutrition → Add food.",
        "Take meal photo (or Choose meal photo) estimates the meal from a picture.",
        "Scan barcode looks the product up, then lets you set the serving in grams.",
        "Read nutrition label (More ways to add) reads the panel on the package.",
        "Check the numbers, change the serving if needed and save.",
      ],
      limits:"Meal photo estimates need AI access and a connection. Barcode lookups use Open Food Facts and need a connection the first time. The camera needs permission.",
      route:"fuel", routeLabel:"Open Nutrition", tour:"nutrition", needs:"nutrition",
      refs:["Take meal photo", "Choose meal photo", "Scan barcode", "Read nutrition label"],
      keywords:["scan", "scan meal", "scan food", "barcode", "meal photo", "photo of my meal", "food photo", "picture of food", "nutrition label", "label", "camera food"]}),

    // ---- Apple Watch & Health
    A("apple-watch", "devices", "Use your Apple Watch", {
      summary:"The watch app comes with the installed BeyondRep iPhone app and shows your workout at a glance.",
      steps:[
        "Install BeyondRep on your iPhone (TestFlight). On the iPhone open the Watch app → Available apps and install BeyondRep if it isn't already there.",
        "Before a workout the watch shows today's workout. During a workout it shows the current exercise, set, target and rest countdown.",
        "On builds that include it, Log set on the watch logs the set it's showing.",
        "To bring watch heart rate into BeyondRep, turn on Automatically import Apple Watch heart rate in Settings → Apple Health.",
      ],
      limits:"Needs the installed iPhone app; a browser can't talk to the watch. Coach doesn't speak or listen on the watch. Some watch controls need the latest TestFlight build — Today shows a notice when an update adds one.",
      status:"partial", needs:"native", route:"settings/health", routeLabel:"Open Apple Health settings",
      refs:["Automatically import Apple Watch heart rate"],
      keywords:["apple watch", "watch", "connect watch", "pair watch", "connect my apple watch", "watch app", "log from watch", "wrist"]}),
    A("apple-health", "devices", "Connect Apple Health", {
      summary:"Save finished workouts to Apple Health and bring in heart rate and workouts from other apps.",
      steps:[
        "Open the installed iPhone app, then More → Settings → Apple Health.",
        "Turn on Save finished workouts to Apple Health so workouts count toward your Activity rings.",
        "Turn on Automatically import Apple Watch heart rate for cardio heart rate.",
        "Where shown, turn on Add workouts from other apps to bring in workouts from Apple Workout, Strava and others.",
        "Allow access when iPhone asks. You can change it later in iPhone Settings → Health → Data Access & Devices.",
      ],
      limits:"Needs the installed iPhone app; BeyondRep in a browser can't read or write Apple Health.",
      status:"partial", needs:"native", route:"settings/health", routeLabel:"Open Apple Health settings",
      refs:["Save finished workouts to Apple Health", "Automatically import Apple Watch heart rate"],
      keywords:["apple health", "health app", "healthkit", "activity rings", "heart rate", "strava", "import workouts", "sync health"]}),

    // ---- Progress & recovery
    A("recovery-progress", "progress", "Track recovery and progress", {
      summary:"See how training is going from what you actually logged, and let readiness check-ins shape today.",
      steps:[
        "Keep Quick check-in before planned workouts on (Settings → Coach settings). Poor sleep or soreness can lighten today.",
        "Open Progress for Consistency, Strength trend, Weekly volume and records.",
        "Use Weekly check-in for planned versus done and next steps.",
        "Log body weight in Body measurements and keep private Progress photos.",
        "Ask Coach “how has my recovery been?” or “how is my bench going?”.",
      ],
      route:"progress", routeLabel:"Open Progress",
      refs:["Quick check-in before planned workouts", "Consistency", "Strength trend", "Weekly volume", "Weekly check-in", "Body measurements", "Progress photos"],
      keywords:["recovery", "progress", "readiness", "soreness", "sleep", "check in", "body weight", "measurements", "progress photos", "records", "charts", "how am i doing"]}),

    // ---- Running & events
    A("running-events", "progress", "Running, cardio and event preparation", {
      summary:"Prepare for a race or event with a dated plan, and log runs and machine cardio accurately.",
      steps:[
        "Open More → Train for an event, choose the event and date.",
        "Today then shows the countdown and today's run. Tap Start this run to log it as a workout.",
        "Outdoors, tap Track outdoor distance on the cardio card.",
        "On a machine, enter the starting counter and its unit; BeyondRep works out distance when the readings support it.",
      ],
      limits:"Outdoor distance uses the phone's location while BeyondRep is open.",
      route:"event", routeLabel:"Open event planning",
      refs:["Train for an event", "Track outdoor distance"],
      keywords:["running", "run", "race", "5k", "10k", "marathon", "event", "cardio", "treadmill", "outdoor run", "gps", "distance"]}),

    // ---- Music, reminders, widgets
    A("music", "app", "Workout music", {
      summary:"Play your own music while you train, and keep it playing when Coach speaks.",
      steps:[
        "Open Settings → Workout music and pick a Default music source.",
        "Spotify or Apple Music opens that app so you choose what plays. Set up audio files plays files from your phone.",
        "Tap Music on Today or in Train to start it. If something pauses it, tap Resume workout music.",
      ],
      limits:"Apple Music playback needs the compatible iPhone app. Audio-file queues reset when the app reloads.",
      route:"settings/music", routeLabel:"Open music settings",
      refs:["Default music source", "Set up audio files", "Resume workout music"],
      keywords:["music", "spotify", "apple music", "playlist", "songs", "audio files", "play music", "music play", "music wont play", "wont play", "music not playing", "music stopped", "music paused", "resume music"]}),
    A("notifications-widgets", "app", "Reminders, notifications and widgets", {
      summary:"Get workout reminders and rest alerts, and see your workout on the Lock Screen and Home Screen.",
      steps:[
        "Open Settings → Workout reminders to choose when a reminder appears.",
        "Rest alerts while the phone is locked need notifications allowed for BeyondRep in iPhone Settings.",
        "In Settings → Apple Health, turn on Show the active workout on the Lock Screen and in the Dynamic Island where shown.",
        "Home Screen widget: touch and hold the Home Screen, tap Edit → Add Widget, and choose BeyondRep.",
      ],
      limits:"Lock Screen, Dynamic Island and Home Screen widgets need an installed iPhone build that includes them. In a browser, reminders appear on Today only.",
      status:"partial", needs:"native", route:"settings", routeLabel:"Open Settings",
      refs:["Workout reminders", "Show the active workout on the Lock Screen and in the Dynamic Island"],
      keywords:["notifications", "reminders", "workout reminder", "widget", "home screen", "lock screen", "dynamic island", "alerts", "rest alert"]}),

    // ---- Account, privacy, data
    A("subscription", "account", "Subscription and purchases", {
      summary:"BeyondRep is free during the beta, with every feature included. After the App Store release, Essential stays free (with 5 AI Coach messages a week) and Pro and Elite become monthly or yearly subscriptions bought through Apple. Pro includes up to 400 Coach messages a month and AI photo analysis; Elite adds 150 minutes of hands-free live voice coaching a month.",
      steps:[
        "Open More → Subscription & account deletion to see your current access and the plans.",
        "After the beta, in the installed iPhone app, tap a Pro or Elite plan (yearly or monthly). Apple shows the price and terms before you confirm.",
        "Moving to a new phone or reinstalling? Tap Restore Purchases.",
        "To cancel, use your Apple account's subscription settings (iPhone Settings → your name → Subscriptions).",
      ],
      limits:"During the beta the Subscribe and Restore buttons are hidden and nothing is charged; the steps above apply once paid plans start. Purchases will work only in the installed iPhone app. Subscriptions are still being certified for the App Store release.",
      status:"partial", needs:"native", route:"subscriptions", routeLabel:"Open Subscription & account", added:"2026.12.22",
      refs:["Restore Purchases", "Pro yearly", "Elite yearly", "Subscription & account deletion"],
      keywords:["subscription", "cancel subscription", "billing", "payment", "purchase", "restore purchase", "premium", "price", "refund", "manage subscription", "pro", "elite", "upgrade", "yearly", "annual", "free coach messages", "live voice"]}),
    A("privacy-backups", "account", "Privacy, backups and restoring", {
      summary:"Your workouts, plans and food log stay on this phone. Back them up so you can restore them.",
      steps:[
        "Open Settings → Your data and tap Save backup to Files. Keep the file somewhere safe, like iCloud Drive.",
        "To restore on this or a new phone, tap Restore from Files and pick the backup. It merges plans, workouts and custom tests.",
        "For automatic copies, sign in and tap Turn on cloud backup in the same place. After each workout a copy goes to your account. To bring it back, tap Restore from cloud.",
        "Progress photos have their own password-encrypted backup in Progress photos.",
        "AI features send only what each feature needs, and only after you allow it in Settings → AI features.",
        "Share anonymous diagnostics sends technical failure facts, never your workouts, food or what you say.",
      ],
      tips:["Back up before deleting the app or clearing its data."],
      route:"settings/data", routeLabel:"Open Your data", tour:"backup",
      refs:["Save backup to Files", "Restore from Files", "Turn on cloud backup", "Restore from cloud", "Share anonymous diagnostics", "Your data"],
      keywords:["backup", "cloud backup", "lost phone", "back up", "restore", "new phone", "transfer", "export data", "privacy", "my data", "delete data", "data stored", "diagnostics", "move to new phone"]}),

    // ---- Troubleshooting
    A("troubleshooting", "help", "Troubleshooting", {
      summary:"Check the service status, recover from common problems and report anything that's wrong.",
      steps:[
        "Open More → Help & status. Check again re-tests the connection, server and AI.",
        "Offline? Logging, timers, plans and history keep working.",
        "App looks old? It updates itself when you're not training; Settings → Reload app update forces it.",
        "Data looks wrong? Don't delete anything. Save a backup, then use Report a problem.",
        "Detected problems lists errors this phone noticed on its own.",
      ],
      route:"help", routeLabel:"Open Help & status",
      refs:["Help & status", "Check again", "Reload app update", "Report a problem", "Detected problems"],
      keywords:["troubleshoot", "not working", "broken", "error", "bug", "something wrong", "offline", "out of date", "app update", "crash", "report a problem", "status"]}),
    A("learning-center", "help", "Use the Learning Center", {
      summary:"Search guides, replay tutorials and practice hands-free coaching without touching your real data.",
      steps:[
        "Open More → Learning Center, or tap a ? button on a screen for help with that screen.",
        "Search for what you want to do, or browse by topic.",
        "Show me highlights the real buttons on the screen. Skip or close a tutorial any time and resume it later.",
        "Reset tutorials brings back every tutorial you've finished or skipped.",
        "Ask Coach “how do I …?” for the same guides in chat.",
      ],
      route:"learn", routeLabel:"Open Learning Center",
      refs:[],
      keywords:["learning center", "tutorial", "tutorials", "guide", "guides", "help center", "replay tour", "reset tutorials", "tour"]}),
  ];

  // Spotlight tours. Each step highlights a real element: `sel` (CSS, first visible match) or `label` (a button or link
  // whose words match it). `route` navigates first. `missing` is said instead when the element isn't on screen.
  const TOURS = {
    "first-run": {title:"Quick tour", version:2, steps:[
      {sel:'#tabs a[href="#today"]', icon:"today", title:"Today", text:"Your next workout, weekly progress and one-tap Start. The ring and tiles use only what you actually log."},
      {sel:'#tabs a[href="#train"]', icon:"train", title:"Train", text:"Log sets by tapping the check mark. Rest timers start on their own. Tap a set number for warm-up, drop or AMRAP."},
      {sel:'.today-coach-actions', icon:"coach", title:"Coach (optional AI)", text:"Talk or type to an AI trainer that knows your plan. It suggests; you confirm. Turn it off anytime — logging never needs it."},
      {sel:'#tabs a[href="#progress"]', icon:"progress", title:"Progress", text:"Charts, records and history from your real workouts. Export or back up your data whenever you like."},
      {sel:'header [data-nav="more"]', icon:"mic", title:"Microphone, camera and headphones", text:"BeyondRep asks for the microphone or camera only when you use a voice or camera feature, and you can mute Coach’s microphone in Settings at any time. Headphones keep Coach’s voice to yourself; nothing you log needs either. Find every guide later in More → Learning Center."},
    ]},
    "setup": {title:"Personalize BeyondRep", version:1, steps:[
      {route:"profile", sel:".profile-jump", title:"Fitness profile", text:"Jump between Goals, Equipment, Body, Limitations and Food. Builders and Coach use what you enter here."},
      {route:"settings", sel:".settings-menu", title:"Settings", text:"Tap a row to open that part of Settings: workout, Coach, music, reminders, appearance, Apple Health, AI and backups."},
      {route:"settings/training", sel:'select[data-setv="units"]', title:"Units", text:"Choose lb or kg. Every set keeps the unit it was logged in."},
      {route:"settings/appearance", sel:"#appearanceSetting", title:"Appearance", text:"Pick the theme and, just below, the text size."},
    ]},
    "train": {title:"Train screen", version:1, steps:[
      {route:"train", sel:'[data-act="startEmpty"]', activeSel:".train-overview", title:"Start a workout", text:"Start a blank workout here, tap a planned session, or use Workout for today.", activeText:"This card shows your progress through today's sets."},
      {route:"train", sel:'.ck[data-act="doneSet"]', title:"Log a set", text:"Enter reps and weight, then tap the check mark. Rest starts automatically.", missing:"Once a workout is running, each set has a check mark you tap to log it."},
      {route:"train", sel:"#workoutGuidanceToggle", title:"Guided Coach", text:"Turn on hands-free coaching for this workout. Coach reads out sets and listens for your check-ins.", missing:"During a workout, the Guided Coach button turns on hands-free coaching."},
      {route:"train", sel:'[data-act="finishW"]', title:"Finish", text:"Save the workout when you're done.", missing:"During a workout, Finish saves it to your history."},
    ]},
    "coach": {title:"Coach", version:1, steps:[
      {route:"coach", sel:'.coach-primary-actions [data-act="liveCoach"]', title:"Talk to Coach", text:"A spoken conversation with Coach. Needs a connection and AI access."},
      {route:"coach", sel:"#coachForm", title:"Type to Coach", text:"Ask a question or request a change. Try “how do I scan a barcode?” for help with the app."},
      {route:"coach", sel:'details[aria-label="On-device Coach shortcuts"]', title:"Works offline", text:"These answers come from this phone, with no AI call."},
      {route:"coach", sel:".coach-settings", title:"Coach settings", text:"Voice, style, wake phrase and microphone settings."},
    ]},
    "voice-setup": {title:"Coach voice settings", version:1, steps:[
      {route:"settings/coach", sel:"#coachSettingsHeading", title:"Coach settings", text:"Everything about how Coach sounds and listens is here."},
      {route:"settings/coach", sel:"#coachVoiceSetting", title:"Workout voice", text:"Pick the voice for workout cues. Device voice works without a connection."},
      {route:"settings/coach", sel:"#coachWakeSetting", title:"Wake phrase", text:"Say “Hey” and your coach's name to start a check-in while BeyondRep is open.", missing:"The wake phrase switch needs native or browser speech recognition."},
      {route:"settings/coach", sel:"#coachMicMuted", title:"Mute the microphone", text:"Stops all Coach listening until you turn it off."},
      {route:"settings/coach", sel:"#guideAutoStartSetting", title:"Start automatically", text:"Turn Guided Coach on whenever a workout begins."},
    ]},
    "voice-check": {title:"Device voice check", version:1, steps:[
      {route:"help", sel:'[aria-label="Device voice check"]', title:"Device voice check", text:"Test your speaker and (in the iPhone app) your microphone without starting a workout or using AI."},
      {route:"help", sel:'[data-act="deviceToneCheck"]', title:"Speaker test", text:"Play this on the speaker, then on your headphones."},
      {route:"help", sel:'[data-act="statusCheck"]', title:"Service status", text:"Check the connection, server and AI. Logging works even when these are off."},
    ]},
    "plan": {title:"Plans", version:1, steps:[
      {route:"plan", sel:'#view a[href="#build"], #view a[href^="#build"]', title:"Build or change a plan", text:"Build a new program or your own.", missing:"Open Build a program from More to make a plan."},
      {route:"plan", label:"Edit", title:"Edit a day", text:"Change exercises, sets, reps and rest for any planned day.", missing:"Once you have a plan, Edit opens the day editor."},
      {route:"plan", label:"Training schedule", title:"Training schedule", text:"Your week at a glance. Ask Coach to move, swap or skip days.", missing:"With a plan, your training schedule appears here."},
    ]},
    "build": {title:"Program builder", version:1, steps:[
      {route:"build", sel:'[data-builder-jump="rwBuildSchedule"]', label:"Schedule", title:"Schedule", text:"Days per week and minutes per session."},
      {route:"build", sel:'[data-builder-jump="rwBuildEquipment"]', label:"Equipment", title:"Equipment", text:"What you have, so every exercise fits your gym."},
      {route:"build", label:"Build my program", title:"Build", text:"Builds a plan for review. Nothing is saved until you accept it."},
    ]},
    "nutrition": {title:"Add food", version:1, needs:"nutrition", steps:[
      {route:"fuel", sel:"#takeMealPhoto", label:"Take meal photo", title:"Meal photo", text:"Estimate a meal from a picture. You review it before saving."},
      {route:"fuel", sel:'[data-premium="barcode"]', title:"Scan barcode", text:"Look up a packaged food, then set the serving."},
      {route:"fuel", sel:'[data-act="readLabel"]', label:"Read nutrition label", title:"Nutrition label", text:"Read the panel on the package."},
      {route:"fuel", sel:'[data-act="manualFood"]', label:"Manual entry", title:"Manual entry", text:"Type in a food and its numbers yourself."},
    ]},
    "backup": {title:"Backups", version:1, steps:[
      {route:"settings/data", sel:"#settingsData", title:"Your data", text:"Save a backup to Files and restore it on this or a new phone."},
      {route:"settings/data", sel:'[data-act="backup"]', title:"Save backup", text:"Saves plans, workouts and food log to one file."},
    ]},
  };

  // Contextual help: which guide a screen's ? button opens.
  const SCREEN_HELP = {today:"first-workout", train:"workout-tracking", plan:"change-workout", build:"workout-builder", coach:"ai-coach",
    fuel:"nutrition", progress:"recovery-progress", settings:"account-setup", help:"troubleshooting", event:"running-events", profile:"account-setup",
    camera:"camera-coach", connect:"apple-health", history:"recovery-progress", body:"recovery-progress", review:"progressive-overload"};

  const STOP = new Set("a an the my me i to for of on in at is it do does did can could would should how where why what when which please with and or this that be am are was your you get go use using there way".split(" "));
  const norm = s => String(s || "").toLowerCase().replace(/[’']/g, "").replace(/hands[-\s]?free/g, "hands free").replace(/check[-\s]?in/g, "check in")
    .replace(/set[-\s]?up/g, "set up").replace(/[^a-z0-9]+/g, " ").trim();
  const stem = w => w.length > 4 ? w.replace(/(ing|es|s)$/, "") : w;
  const content = s => norm(s).split(" ").filter(w => w && !STOP.has(w)).map(stem);
  const has = (hay, phrase) => phrase && (" " + hay + " ").includes(" " + phrase + " ");

  function score(query, a) {
    const q = norm(query), qc = content(query).join(" ");
    if (!q) return 0;
    let s = 0;
    for (const k of a.keywords) {
      const kn = norm(k), kc = content(k).join(" ");
      // Weigh by the words that actually matched: "what can coach do" matching on "coach" alone is a one-word hit.
      const n = has(q, kn) ? kn.split(" ").length : kc && has(qc, kc) ? kc.split(" ").length : 0;
      if (n) s += Math.max(2, n * 2);
    }
    const words = new Set(content(query));
    for (const w of content(a.title)) if (words.has(w)) s += 0.5;
    return s;
  }
  function search(query, limit = 8) {
    const q = norm(query);
    if (!q) return [];
    const words = content(query);
    return ARTICLES.map(a => {
      let s = score(query, a);
      const body = content([a.title, a.summary, ...a.steps].join(" ")).join(" ");
      s += words.filter(w => w.length > 2 && has(body, w)).length * 0.25;
      return {a, s};
    }).filter(x => x.s > 0.4).sort((x, y) => y.s - x.s).slice(0, limit).map(x => x.a);
  }

  // A question about using the app ("how do I…", "where do I…", "why isn't Coach…"), not about training data.
  const HELP_LEAD = /^(?:(?:hey|ok|okay) coach |coach )?(?:how (?:do|can|would|should) i|how to|how does (?:the |this )?(?:app|beyondrep|coach|learning center|guided|hands free|wake|watch|widget|backup|barcode)|where (?:do|can|is|are|should|would|in)|wheres|why (?:is|isnt|wont|cant|doesnt|does|did|didnt|arent|will|can|has|hasnt)|what does (?:the )?\w+(?: \w+)? (?:button|setting|switch|screen) do|is there a (?:way|setting|button|place)|can i (?:connect|scan|change|use|turn|set|export|back up|backup|restore|cancel|sync|pair|install|move|rename|edit|log food|add a widget)|help me (?:with|set|use|find|connect|turn)|i cant find|show me how|teach me|walk me through|explain how)\b/;
  const DATA_Q = /\b(?:how (?:many|much|long|far|often|heavy|is my|are my|am i|was my|did i do)|my (?:bench|squat|deadlift|press|row|pr|record|max|1rm|volume|recovery|progress) (?:going|been)|should i (?:deload|rest)|left today|rest is left|weigh|(?:plan|program) schedule|scheduled (?:today|workout)|next scheduled workout|workout (?:is )?scheduled|in my plan on|training frequency)\b/;
  function isHelpQuestion(text) {
    const q = norm(text);
    return q.length >= 6 && q.length <= 160 && HELP_LEAD.test(q) && !DATA_Q.test(q);
  }
  function answer(text) {
    if (!isHelpQuestion(text)) return null;
    const ranked = ARTICLES.map(a => ({a, s:score(text, a)})).sort((x, y) => y.s - x.s);
    const best = ranked[0];
    if (!best || best.s < 2.5) return null;
    return {article:best.a, score:best.s, runnerUp:ranked[1]?.s >= best.s - 0.5 ? ranked[1].a : null};
  }
  const get = id => ARTICLES.find(a => a.id === id) || null;
  const STATUS_TEXT = {available:"Available", partial:"Partly available", "not-available":"Not available yet"};
  const NEEDS_TEXT = {native:"Needs the installed iPhone app", ai:"Needs AI access and a connection", nutrition:"Turn on Show nutrition in Settings → Features", watch:"Needs the BeyondRep watch app"};
  // Plain-text answer for Coach's on-device reply.
  function chatText(a) {
    const steps = a.steps.map((s, i) => `${i + 1}. ${s}`).join("\n");
    return `${a.summary}\n${steps}${a.limits ? `\nGood to know: ${a.limits}` : ""}`;
  }
  // What the AI Coach gets from its "help" read tool: the verified guide, never more than two.
  function forCoach(query) {
    const hits = search(query, 2);
    if (!hits.length) return {found:false, note:"No guide covers that. Say you're not sure and point to More → Learning Center; don't describe features that aren't listed."};
    return {found:true, guideVersion:KB_VERSION, rule:"Describe only what these guides say. If a feature is partial or not available, say so.",
      guides:hits.map(a => ({title:a.title, status:STATUS_TEXT[a.status], needs:a.needs ? NEEDS_TEXT[a.needs] : undefined, summary:a.summary, steps:a.steps, limits:a.limits || undefined, screen:a.routeLabel}))};
  }
  const newSince = version => ARTICLES.filter(a => !version || a.added > version);

  const api = {KB_VERSION, CATEGORIES, ARTICLES, TOURS, SCREEN_HELP, STATUS_TEXT, NEEDS_TEXT, norm, search, score, isHelpQuestion, answer, get, chatText, forCoach, newSince};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RWLearnKB = api;
})(typeof window !== "undefined" ? window : globalThis);
