# Exercise demonstrations

BeyondRep's exercise demonstrations are original animations of a jointed 3D figure, rendered in code
(`public/exercise-demo.js`). There are no third-party models, motion-capture files, videos or AI calls,
so nothing needs a licence, nothing is downloaded, and playback works offline at no running cost.

## How it works

- **Movements.** Each movement (squat, bench press, row, …) is a short list of key poses. A pose sets the
  pelvis, trunk angle and spine bend, and places each hand and foot, either at a fixed point (on a bar, the
  floor or a pedal) or by joint angles. Two-bone inverse kinematics solves the elbows and knees, so bone
  lengths never change and hands stay on the equipment. One movement is shared by every exercise that uses
  it; equipment (barbell, dumbbells, cable, machine, band…) is drawn from the exercise's own equipment list.
- **Mapping.** `assign(exercise)` picks a movement by rules on the exercise name. Exercises the figure can't
  show faithfully return `null` and the app says "No demonstration yet" instead of showing a near miss.
- **Review status.** Every movement shows "Awaiting expert review" until a qualified reviewer signs it off
  in `REVIEWED` (movement id → reviewer and date). Nothing is presented as verified before that.
- **Player.** Play/pause, replay, half speed, front/angled/side/rear views, drag to rotate, the current phase
  and breathing cue, and a live text description for screen readers. Reduced-motion users start paused.
- **Instruction record.** `RWDemo.record(id)` (app.js `exerciseRecord`) gathers name, aliases, primary,
  secondary and stabilising muscles, movement pattern, joint action, equipment, level, setup, steps,
  breathing, tempo, common mistakes, safety, the user's own restriction conflicts, substitutions, easier
  and harder versions, and whether it's one side at a time.

## Where it opens

- Exercise library: the full instruction screen (demonstration at the top).
- Active workout: **Show me** on each exercise opens the quick view; **Full instructions** and
  **Back to workout** keep the same workout, sets and timer, and return focus to the exercise.
- Coach (voice or text): through `window.RWDemo`.

## Coach entry point (for the Coach owner)

```js
RWDemo.intent("show me from the side and slow it down") // → {action:"show", view:"side", speed:0.5, focus:null} or null
RWDemo.open(nameOrIdOrNull, {view, speed, focus})        // null = the current exercise in the active workout
RWDemo.control("view" | "speed" | "pause" | "play" | "restart", value) // adjusts an open demonstration
RWDemo.current()                                          // → {exercise, motion} or null
```

`focus` can be `muscles`, `breathing`, `setup`, `mistakes`, `alternatives` or `safety`; it opens the full
instruction screen scrolled to that section. Coach must not claim to see the user's form: these are
demonstrations, not form checks. Note that opening any sheet currently stops the hands-free wake bridge
(`sheet()` → `stopCoachWakeBridge()`); the Coach owner decides whether a demonstration opened by voice
should keep it armed.

## Tests

- `test/exercise-demo.test.cjs`: bone lengths stay exact and nothing goes through the floor for every
  movement; labels and breathing for every phase; catalog coverage; demonstrated equipment matches the
  exercise's equipment; key mappings; Coach phrases.
- `test/exercise_demo_accept.py`: library, active workout (workout unchanged, focus returns), Coach entry
  point, controls, reduced motion.

## Known limits

- The figure is a stylised mannequin with a two-part spine; it can't show fine wrist, scapula or foot detail.
- About a quarter of the catalog (sleds, swimming, Olympic snatch and jerk, several single-arm cable and
  machine variants, some mobility drills) has no demonstration yet. Reference-database exercises outside the
  main catalog mostly have none.
- No movement has been expert-reviewed yet.
