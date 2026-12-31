# Nutrition experience and automatic updates register

Owner: Claude (nutrition-specific components and the automatic update path). This register follows the
owner's "Premium Nutrition Experience and Automatic Application Updates" directive. It records completed work,
open tasks, known issues, test evidence and the exact next action. It contains no credentials or personal data.

Coordination: AI Coach architecture stays with its owners. Nutrition reaches Coach through the existing shared
diary (`RWDB` meals store) and the existing Coach food handlers; this lane adds no separate Coach. Guided,
native audio, capture and Watch remain with Dot. Shared edits in this batch are listed under "Shared files".

## Batch 1 · 2026-12-18 · branch `claude/nutrition-premium-autoupdate`

### Automatic application updates (directive §15–17)

How it works:

- The server reports a content fingerprint of the web app's own code, styles and pages as `web` in `/api/health`
  (`web-build.js`), and an optional oldest compatible iPhone app version as `minNative` (`RW_MIN_NATIVE_VERSION`).
- `public/app-update.js` checks when BeyondRep opens, when it comes back to the screen (at most once a minute) and
  every 30 minutes while open. It also calls `registration.update()` for the service worker.
- A different fingerprint, or a new service worker taking control, marks an update available. Before reloading
  without a service worker (the iPhone app's web view), it confirms the server still reports that build and serves
  the app page and `app.js` successfully.
- It activates only when nothing is protected: no active workout, open sheet or dialog (this covers live Coach
  calls), Coach request or pending Coach confirmation, voice capture, speech, playing media, food estimate, unsaved
  typing or camera. Moments: as the app returns to the screen, while it is hidden, or after 45 s without input on
  screen; never in the first 8 s after launch.
- Loop guard: at most two automatic attempts per target build, two minutes apart, then six hours without trying.
  After the reload the record is cleared when the target was reached.
- The reload keeps the screen (hash) and scroll position and skips the launch intro. Data stays in IndexedDB and
  local storage.
- Settings → Reload app update stays as manual recovery. The previous "Reload from Settings" toast is gone.
- Native binaries are never claimed as updated. When `minNative` is set and the shell is older, a single notice
  points to TestFlight or the App Store.

### Nutrition (directive §3–5, §14)

- `public/nutrition-core.js`: on-device food understanding. About 100 common foods with typical values (calories,
  protein, carbs, fat, fiber), amounts in number words, fractions, sizes, grams, ounces, cups, spoons, fluid ounces,
  cans and slices. Multi-food descriptions split on commas, "and", "with" and "plus". Mixed dishes ("chicken
  sandwich", "mac and cheese") and unknown foods are returned as unresolved, never guessed. Defaults and preparation
  (cooking fat not counted) are listed as assumptions.
- Typed meals made only of table foods are estimated instantly on the device: no AI request, no cost, works
  offline. Anything else uses the existing AI estimate. If that fails, recognized foods are still offered with
  the rest named. Every estimate goes through the existing review-before-save step. Source: "food table estimate
  (reviewed)".
- Premium dashboard: calorie ring with kcal left (or over), protein ring against its goal, and calorie split by
  macro from recorded amounts. Without goals it shows kcal eaten and a link to set goals. Existing totals, goal
  bars and "Not recorded" behavior are unchanged.
- Recent foods: one tap logs a food from the last 21 days to today, verified by reading it back. Foods already
  logged today are not offered.

### Shared files touched

- `public/app.js`: health hook in `checkServer`, controller start-up replacing the update toast, Help and Settings
  copy, local estimate before the AI call in `estimateFoodDraft`, dashboard and recent foods in `VIEWS.fuel`, the
  `relogFood` action.
- `public/forged-launch.js`: one condition, so an automatic update reload doesn't replay the intro.
- `public/index.html`, `public/sw.js` (two new shell files in the service worker), `server.js` (health
  fields), `public/design-premium.css` (nutrition section at the end), `package.json`, `full-browser.yml`.

### Test evidence (this batch)

| Kind | Result |
| --- | --- |
| Unit, mocked (`npm test`, 1,097 tests incl. new `app-update`, `web-build`, `nutrition-core`) | Pass |
| Automated browser, mocked/offline, local server: `nutrition_premium_accept.py` (new: on-device estimate, dashboard, re-log, update waits for typing and sheet, reloads at safe moment, same screen, no intro, no loop) | Pass |
| Automated browser: `accept.py`, `intro_startup_accept.py`, `accessibility_accept.py` (axe skipped locally), `coach_food_log_accept.py`, `coach_manual_food_sync_accept.py`, `reviewed_food_entry_db_accept.py` | Pass |
| Automated browser: `nutrition_accept.py` stops at line 853 and `nutrition_review_accept.py` at line 785 | Same failures on unmodified `main` (Coach hypothetical portion wording; barcode photo decode in this environment). Not caused by this batch. |
| Real-AI tests | Not run (no paid AI without approval) |
| Deployed (Railway) verification | Not yet |
| Physical iPhone / TestFlight | Not yet |

### Physical-device verification still required

1. Installed iPhone app: leave BeyondRep open, deploy a web change, switch away and back. It should reload once
   onto the new build without pressing anything, on the same screen.
2. The same during an active workout, an open Coach conversation and with text typed in Nutrition: no reload
   until finished.
3. Airplane mode during an available update: no reload and no error screen; reload happens after reconnecting.
4. Nutrition dashboard rings and recent-food chips in light and dark themes at the largest text size.

### Known issues and limits

- A screen whose script fills form fields after drawing counts as "unsaved typing" and delays the update until
  the person leaves it.
- The local table holds typical values, not package data. Fiber is calculated but not stored or shown yet.
- No restaurant data, barcode cache, hydration or fasting work in this batch.
- WKWebView usually runs without a service worker; there the fingerprint path is the update mechanism.

## Batch 2 · 2026-12-18 · branch `claude/nutrition-batch2` (stacked on batch 1)

- Hydration (`public/hydration.js`, kv `hydration`, `RWDB.updateHydration` in one transaction): quick-add bottles
  (8 fl oz, 500 ml and 24 fl oz by default, up to four of your own), another amount, undo, daily target (a labelled
  default of 2 L until set), 7-day history, units follow the app's lb/kg setting. Included in Settings backups;
  restored onto a device that has no water log (same rule as reminders). Data-migration gate updated.
- Fiber: on-device estimates save the table's fiber while the reviewed values are unchanged; an edited row drops
  it. The dashboard shows fiber and how many foods record it. Coach's "I only ate half" scaling now scales fiber
  too (one default field added to `scaleFoodEntry` in `coach-actions.js`).
- Copy yesterday: an empty today offers yesterday's foods in one tap, with undo. Re-logging a recent food and
  quick water adds get undo too.
- Barcode: products looked up before open instantly and offline from a 30-day, 200-product device cache.
- Coach (read-only, on the device, no AI): "How much protein do I have left?", "how many calories have I eaten
  today?", "how much water have I had?" answer from today's diary, targets and water log, and say when some foods
  don't record that nutrient. Questions about what to eat, other days or weeks still go to the usual Coach.

- Last 7 days card: calorie bars against the goal line, average calories over logged days, days at the protein
  goal, days within 10% of the calorie goal and days at the water target. Days with nothing logged are shown as
  not logged, never zero; today is excluded from averages while it is still counting (`RWNutrition.weekTrend`).

Also on #927: main's #926 now owns which food messages go to the AI trainer. This branch adds only the fix that
saves a superseded pending portion before that path (it refused with "Your Coach chat changed in another tab").

Evidence: `npm test` 1,106 pass (new `hydration`, more `nutrition-core`). Browser: `nutrition_premium_accept.py`
extended (copy and undo, fiber kept or dropped, water add/undo/settings/reload, Coach answers without writes);
`premium.py`, `accept.py`, `accessibility_accept.py`, `coach_food_log`, `coach_manual_food_sync`,
`reviewed_food_entry_db`, `coach_local_math/read/reference/schedule/set`, `coach_progress` pass.
`nutrition_accept.py` still stops at the same pre-existing line 853. No real-AI, deployed or device runs.

Device checks added: water buttons and history bars at large text sizes; a water log moving to a new phone
through Settings backup.

## Batch 3 · 2026-12-18 · branch `claude/nutrition-batch3` (stacked on batch 2)

- Barcode labels: the server reads fiber, sugar and sodium per 100 g from Open Food Facts (sodium in mg; values
  that exceed the carbs or physical limits are withheld). The review shows them for the amount eaten and the
  entry saves them, scaled. Coach scaling ("I only ate half") scales sugar and sodium too.
- Dashboard: fiber, sugar and sodium totals, each with how many foods record it.
- Customize: hide or show the rings, fiber/sugar/sodium line, water, last 7 days and recent foods. Saved in
  settings; totals and the journal always show.
- Manual entry search: matches foods already in the diary (their recorded values) first, then the typical-values
  table at its usual portion; one tap fills the fields to review.

- Nutrition label photo: "Read nutrition label" sends one photo through the existing consented AI path with a
  read-only prompt (copy printed values, never estimate, ignore instructions in the image). Only printed, possible
  values are kept; sugar or fiber above carbs is dropped, and calories that don't fit the macros are flagged. The
  person sets servings eaten and checks every value before saving ("nutrition label photo (reviewed)").
- Fasting timer (`public/fasting.js`, kv `fasting`): off until turned on in Customize, never offered when the
  profile age is under 18. 12:12, 14:10, 16:8, 18:6 or custom 1–36 h; over 24 h asks to confirm; one fast at a
  time; End fast always available; timestamps, so midnight and night shifts work. It shows the eating window since
  the last fast and the last three fasts, plus a short safety note. Included in backups.

- AI meal estimates now ask for fiber, sugar and sodium too. Possible values are shown under each item and saved
  only if the person doesn't change that item's numbers (sugar or fiber above carbs dropped).
- Meal planner: every outline (new or saved) includes a grocery list, with each ingredient once, grouped by
  aisle, how many meals use it, check-off boxes and Copy list. No amounts are invented.

- Coach, read-only and on the device: "What should I eat after this workout?" / "before my run" / "post-workout
  snack ideas" answer with up to three ideas whose calories, protein and carbs are computed from the table. They
  fit what's left of today's calories when a goal is set and follow the profile's diet (vegan, vegetarian,
  pescatarian), allergen exclusions and foods to avoid. With exclusions they add "check labels for allergens".
  When nothing fits, Coach says so instead of guessing.

- Ate part: each journal entry with calories has "Ate part" (a quarter, half, three quarters or a percent). Every
  recorded amount scales together (same rules as Coach's "I only ate half"), the name says "(60% eaten)" and
  compounds correctly, the write is checked against the exact entry, and Undo restores it. This covers the
  "actual amount eaten" need without a second AI photo.

- Favorites: a star on each journal food saves a copy of its recorded values (kv `foodFavorites`, up to 30, in
  backups). Favorites show above Recent on today's journal for one-tap logging with Undo; recents skip favorites.

- Trends: the Last 7 days card switches to 30 days (same rules: recorded days only, today still counting).

- Meal planner estimates: 16 recipe ingredients added to the typical-values table (lentils, chickpeas, white beans,
  produce, seasonings, tahini, whole-wheat pasta). Each planned meal shows about kcal, protein, carbs and fat at
  typical portions, and each day shows its total. A recipe with any unknown ingredient shows no number. Plural foods
  with no amount ("eggs") now mean the usual portion, with the assumption shown.

- With a calorie target set, each planned day says how to scale portions (one factor between ×0.6 and ×1.6, with
  the resulting kcal and protein) and says to add or drop a meal when scaling isn't enough.

Evidence: `npm test` 1,121 pass (new `barcode-label`, `fasting`). `nutrition_premium_accept.py` extended (label extras,
customize and reload, manual search, label photo with mocked AI, fasting across midnight and the under-18 rule). `nutrition_accept`, `premium`, `accessibility`, `coach_food_log`, `accept`
pass. No real-AI, deployed or device runs.

### Nutrition screen redesign, pass 1 (branch claude/nutrition-premium-ui)

Display only: no saved field, data key or action changed.
- Totals card: when a calorie goal is set, a Goal − Food = Left strip under the ring; macro tiles colour-matched to
  the split bar (protein amber, carbs blue, fat purple); carbs and fat show their share of calories; goals use
  thousands separators.
- Add food moved directly under the totals (was below water, fasting and the week chart). Estimate is the primary
  button, favorites and recent foods come first, and the five tools are one scrollable row of pills. The AI photo
  disclosure stays visible before any photo is taken, as a compact note.
- Food journal: header shows the day's calories; each row is name and macros with calories on the right, and the
  actions (edit, favorite, ate part, remove) are quiet 44 px icon buttons with their full spoken labels.
- Water, fasting and the 7/30-day trend now follow the journal.

### Nutrition pass 2: meals, detail, search, copy (same branch)

- Journal by meal: Breakfast, Lunch, Dinner and Snacks with calorie and protein subtotals; today always shows all four
  with "+ Add". New foods on today go to the meal chosen with "+ Add" (once), otherwise by time of day (4–11 breakfast,
  11–16 lunch, 16–21 dinner, else snacks). Foods logged before sorting existed show as "Not sorted". Any food can be
  moved (⇅). Past days are never sorted automatically.
- Data: sorting lives in its own kv key `foodMeals` ({v:1, days:{day:{entryId:slot}}}, 400 days kept), written in
  one transaction (RWDB.updateFoodMeals). Food entries are unchanged. `foodMeals` is in the Settings backup
  (BACKUP_DEVICE_LISTS, data-coverage test) and restores with it.
- Food detail sheet (tap a food name): every recorded amount, source, macro split, share of calorie and protein goals,
  servings stepper 0.25–10 that scales all recorded amounts together (existing scaleFoodEntry and exact-match
  replace), with Undo; unrecorded amounts stay unrecorded. Rows show "1.5× serving" when scaled.
- Live search in the Add food box: own diary first ("logged before"), then the typical food table ("typical");
  one tap logs with Undo.
- Past days: "Copy to today" on each meal copies it into the same meal on today, keeping every recorded value.
- Tests: unit (meal slots, groupByMeal, data coverage) and test/nutrition_meals_accept.py (added to the acceptance
  workflow). Not physically verified.
- Tests: npm test; nutrition_premium, nutrition, nutrition_review and coach_manual_food_sync browser suites, plus 29
  other food-related suites. Not physically verified.
### Meal plan: swaps and meal prep (branch claude/meal-swaps-prep)

- Each planned meal lists up to two swaps: meals from the person's own filtered list (diet, allergens, foods to
  avoid) closest in estimated calories and protein. Meals with no estimate, or far off (combined difference over
  60%), are never offered.
- Meals that repeat in the plan get a Meal prep card: cook once for N meals, refrigerate portions 3–4 days or freeze.
- Tests: unit (mealSwaps, prepPlan) and browser (swap line shown, never names the same meal). Not physically verified.
## Batch 4 · restaurant nutrition · branch `claude/restaurant-nutrition` (stacked on batch 3)

Owner approved official, public restaurant nutrition with no paid services (2026-12-19).

- `public/restaurants.js`: chains with source URL and read date; rows hold serving, calories, fat, carbs, protein,
  sodium, fiber and sugar exactly as published, plus a meat/meatless/sharing-size flag taken from the menu
  description. A unit test checks every row's macros against its calories (within 15%).
- Chick-fil-A: 76 items (entrées with cheese customizations, salads by protein choice, sides by size,
  breakfast, sauces, dressings) from chick-fil-a.com/nutrition-allergens, read 2026-12-18.
- Taco Bell: 30 items (tacos, chalupas, Crunchwraps, Mexican Pizza, burritos, Cantina Chicken bowl, quesadillas,
  chicken strips, Nachos BellGrande, sides, Cinnamon Twists) from tacobell.com/nutrition/info (table "Last Updated:
  12/18/2026"), read 2026-12-19 in a browser. Meatless flags only where Taco Bell marks the item (V). Where the table
  says "<1 g" for fiber or sugar, 0 is recorded. Items without a (V) mark are never offered to vegetarians.
- Nutrition → Restaurants: pick a chain, search the menu, see published values with source and date, log with Undo.
  Entries say "Chick-fil-A published nutrition (read 2026-12-18)", which tells them apart from estimates.
- Coach, on the device: "What can I order at Chick-fil-A?" gives up to three main + side ideas that fit the
  calories left. Mains are ranked by protein per calorie, or by protein when a lot is still needed. Sharing sizes are
  never suggested; vegetarians only see items flagged meatless; vegans get none (no verified vegan details); foods to
  avoid are respected; allergens are always referred to the restaurant. Restaurants not added yet are named as not
  available, never guessed.
- Cloud Coach: new `restaurant` read tool in the capability registry (`nutrition.restaurant`) returns the same
  published rows, so AI answers use verified numbers.
- Pending chains: McDonald's, Subway, Wendy's, Chipotle, Starbucks, Burger King, Popeyes, Panera Bread,
  Panda Express, Texas Roadhouse, Olive Garden, Buffalo Wild Wings, Dunkin'.

### Adding the remaining chains (procedure)

Only the chain's own published nutrition counts; third-party sites (fatsecret, fastfoodnutrition, Fitbit, Scribd
copies) are never used. For each chain: open the official source below, copy the rows into a CSV (format in
`tools/restaurant_import.py`), run `python3 tools/restaurant_import.py chain.csv` (it refuses any row whose macros
don't add up to its calories), add a meat/meatless flag from the menu description, run `npm test`, open a small PR.

| Chain | Official source to read | Note |
| --- | --- | --- |
| McDonald's | mcdonalds.com/us/en-us/product/<item>.html → Nutrition Summary | JavaScript-rendered; each product page hides values behind its "Nutrition Summary" button (the calculator shows only 4 nutrients). McDonald's says it promotes no US item as vegetarian, so every row is flagged m. Item links: full-menu.html. Big Mac read 2026-12-19: 580 kcal, 34 g fat, 45 g carbs, 25 g protein, 1,060 mg sodium, 3 g fiber, 7 g sugar |
| Taco Bell | tacobell.com/nutrition/info (Full Nutrition Info table) | done 2026-12-19 (30 items); JavaScript-rendered, read in a browser |
| Wendy's, Burger King, Popeyes, Subway, Panera, Panda Express, Starbucks, Dunkin', Chipotle | each brand's own nutrition page or PDF | to locate; current official PDFs did not surface in search |
| Texas Roadhouse, Olive Garden, Buffalo Wild Wings | each brand's own nutrition PDF | to locate |

### Nutrition tab and premium camera views (branch claude/nutrition-tab-cameras)

- Nutrition has its own bottom tab (third, after Train) while nutrition is on; with it off the bar keeps five tabs.
  The tab bar's column count follows the number of tabs (--tab-count).
- Meal camera and barcode scanner open as full-screen, always-dark camera views: top bar with ✕, large viewfinder
  with framing corners and a hint, round shutter with the photo library beside it; barcode adds an animated scan
  line (still when reduced motion is on), an idle panel before the camera starts, and grouped controls. Every
  existing control, label, privacy note and safety check is unchanged.
- Meal photo review: hero photo with view count, four action tiles (retake, replace, add a view by camera or
  library), the note, one primary Estimate button, then the provider disclosure; the review scrolls into view when
  it appears.
- Tests: navigation (six tabs with Nutrition), new_user_calm (first-launch budget 10 with the Nutrition tab), and
  all Nutrition, camera, barcode and navigation browser suites. Not physically verified.

## Outstanding backlog (priority order)

### Dec 19/20 · adaptive energy review and calorie targets

- The existing Training & nutrition check-in now supports 21- and 28-day reviews. It uses only explicitly marked-complete days with recorded calories and unique comparable scale or clinical weights. The app reports missing days and weights, identifies estimated entries, excludes ambiguous readings and holds an estimate or suggestion when the records are insufficient or implausible.
- The energy-balance calculation is a coarse retrospective approximation rounded to 100 kcal. The app explains that fluid shifts, estimates and unlogged food affect it. A 3,500 kcal/lb approximation is not a validated dynamic prediction of future weight change. [Energy content of weight loss](https://pubmed.ncbi.nlm.nih.gov/22257646/), [Dynamic energy balance review](https://pmc.ncbi.nlm.nih.gov/articles/PMC6513301/). The coverage thresholds, conservative offsets and 200 kcal maximum step are product rules. Individual clinical review remains outside this feature.
- A loss suggestion is held for ages 18–19, when height is missing, when the BMI screening value falls below the adult underweight threshold, or when the energy estimate does not support a conservative reduction. These are automated screening rules. [CDC adult BMI categories (ages 20 and older)](https://www.cdc.gov/bmi/adult-calculator/bmi-categories.html). Weight-trend readbacks follow the customer's measurement unit.
- The customer may save an evidence fingerprint for Coach. Coach uses the same deterministic review with no provider call and asks for confirmation on every suggested calorie change. Both the Nutrition dashboard/meal planner target and Coach's legacy target record update in one local transaction while preserving other preferences, macros and food entries. A changed evidence snapshot or target blocks a stale confirmation. Undo restores the prior exact target. A confirmed change holds further adaptive suggestions for seven days; manual target controls remain available.
- Scope: `adaptive-nutrition.js`, existing check-in, a narrow transactional writer in `db.js`, Coach question/confirmation adapter, and focused regression. Physical iPhone acceptance remains pending.

2. Macro-split trend over time (7- and 30-day calorie, protein and water views are done).
4. Optional hydration and fasting-goal reminders (native notifications are owned with the iPhone lane).
5. Before-and-after meal photos (Ate part covers the amount eaten without AI; photos only if still wanted).
7. Restaurant search with official nutrition data (needs a data source; no paid service without owner approval).
8. Meal planning: ingredient substitutions (estimates, scaling, grocery list and pantry ideas exist).
9. Coach: "log the same breakfast as yesterday" (meal-level copy) with the Coach owners; workout-specific fuel
   amounts by training duration and intensity.

## Exact next action

Merge #927 (batch 1) after hosted CI, then batch 2. Deploy to Railway and confirm `/api/health` reports `web`.
Next development: merge the stack (#927 → #929 → #930), deploy, run the device checks. Then restaurant data if the
owner approves a source (official chain nutrition pages, cached; no paid service).


### December 30 · Grocery lists for the whole saved meal plan

- The meal planner supports 14 days. Portion-based plans expand carb-cycling templates over the actual selected days and save those exact rows with the reviewed outline.
- Nutrition → Meal planning → Grocery list opens the saved plan's shopping lists. Each alternative has its own list with all planned days and meals; measured units are summed without mixing units, and unmeasured recipes show ingredient-use counts (not fabricated quantities).
- Copy, Share and Print use the same complete document. The web print path isolates the list and the existing native file share bridge supplies a multi-page printable PDF. Checking rows does not change the plan or scroll position. Coach can read the identical saved shopping data without modifying it.
- Verification includes a 14-day carb-cycling plan, persisted ingredient readback, independent quantity totals, direct saved-list navigation, share and print bridge fixtures and PDF parser. Real iPhone sharing/printing remains unverified.
