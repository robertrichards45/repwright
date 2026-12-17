# Trainer-level Program Builder acceptance

## Release status

PR #743 merged at 7f4cb5a after both hosted browser suites passed. Chromium and WebKit verified Railway’s Plan Studio flow, including starting a rebuilt session that retained the reviewed prescription. The 1,008-profile run verified 1,004 structurally valid programs and four expected refusals. That result measures application behavior on synthetic cases. Independent professional review and physical iPhone acceptance remain open. [PR #743](https://github.com/robertrichards45/repwright/pull/743)

## Representative prescription review

These are ten reproducible examples. Working sets below are totals across the week. Cardio time includes prescribed work and recovery.

| Objective | What the sample showed | What still needs validation |
| --- | --- | --- |
| Bodybuilding | A 12-week draft had resistance across the major patterns and a lighter week with 45 → 30 → 45 working sets. | Muscle-specific volume distribution, priorities and longer-term adjustment with reviewed reference plans. |
| Strength | A 12-week draft kept repeatable strength work and had 36 → 24 → 36 working sets. Separate Plan Studio cases exercised progression from logs. | Event-specific peaking and how progression behaves across several consecutive training cycles. |
| Weight loss | The cycling preference initially produced cycling only. With resistance available and permitted, the revised case retains cycling and includes resistance each phase. | Sustainable workload in practice and how individual recovery changes the mix. |
| Military fitness | A generic conditioning draft included resistance and aerobics. The offline, reviewed setup handoff independently passed for a confirmed custom test. | Event coverage and readiness for the relevant version of the Army Fitness Test or Combat Field Test. [Army fitness standards](https://www.army.mil/ACFT/) |
| Athletic performance | The sprint, jump and agility request retained its outcome text. The draft contained general strength and mobility. | A dedicated power, speed and agility prescription with qualifying progress measures. |
| Beginners | An automatic 30-minute draft initially included a sissy squat. Automatic beginner and returning drafts now omit a defined set of demanding bodyweight and skill exercises, including weighted pull-ups, handstand push-ups and Olympic lifts. The retested beginner uses assisted pull-ups and pulldowns instead. | A wider review of catalog complexity and alternatives for each pattern. |
| Older adults | The 72-year-old example used lower-volume resistance, mobility and an impact exclusion. | Purposeful balance and coordination work, plus recovery and functional progression. [WHO guidance for older adults](https://www.who.int/europe/publications/i/item/9789240014886) |
| Limited equipment | The bodyweight-and-bands example fit the inventory and contained resistance work. An intermediate draft initially selected handstand push-ups and Nordic curls. The retested draft substitutes accessible equipment-compatible exercises. Specific demanding movements remain available to intermediate automatic drafts when supported by prior logs or explicitly preferred. | Per-exercise proficiency, accessible substitutions and setup effort. |
| Physical restrictions | The Builder applies the existing spine-load filters to “back problems.” The Home leg-press fixture held the 300 lb and 115 kg sets and the 275 lb target, and retained the 250 lb set. | The user's individual movement suitability and linking the same machine across exercise variations where appropriate. |
| Hybrid | The sample paired resistance and cycling in the same training week. | Sport-specific endurance dosing, explosive strength tradeoffs and scheduling under fatigue. [Concurrent training review](https://pubmed.ncbi.nlm.nih.gov/34757594/) |

The resistance review uses the ACSM position stand for applicable healthy adults. The individual sample loads, exercise choices and recovery schedule still need review by qualified exercise professionals. [ACSM position stand](https://pubmed.ncbi.nlm.nih.gov/41843416/)

## Reproduce

Run `python test/program_builder_profile_matrix.py --limit 0 --trainer-review` against a loopback instance to inspect the exercises, sets, reps, rests and durations for the ten cases. The hosted quality configuration adds those cases to the existing matrix. The Plan Studio browser suite starts the exact 250 lb Home press example and checks the durable training state. The progression and readiness tests cover the typed Coach and Train routes with simulated evidence.

Automatic drafts set resistance effort targets. The start guard checks labeled weights against saved equipment before handing the workout to Train or Guided. The fixture tests use synthetic logs and block AI calls.

## December 17 integration review

PR [#748](https://github.com/robertrichards45/repwright/pull/748) integrates these checks with main at `7780986`, including Claude's latest Builder changes. Local regression evidence:

- 1,018 synthetic profiles: 1,014 structurally valid programs, four expected refusals, no hard programming defects under the current coded rules.
- All ten representative drafts passed their specific structural and equipment checks. The revised beginner avoids unassisted and weighted pull-ups, and the limited-equipment draft avoids handstand push-ups and Nordic curls without verified familiarity or an explicit request.
- 1,001 Node tests passed, with one existing skip. Chromium and WebKit passed Plan Studio. The Coach/manual start race fixture and the adaptive Today blank-workout fixture also passed, including retained 100 lb and held 300 lb loads against a 250 lb cap.
- The quality report still emitted low-volume, balance, cardio, exercise order and row-coverage advisories. These require independent prescription review. Military and athletic outcomes still need explicit event or sport-specific programming, and older-adult plans need purposeful balance work. These are trainer-quality release gates.

The cap is enforced on the final start draft against applicable recorded exercise-level limits in saved gym profiles, including the atomic equipment-record check. This covers standard saved targets, accepted Coach defaults, readiness-adjusted rows, and filling an existing blank Today workout. Equipment location ambiguity and mapping caps across machine variants remain follow-up items. Release verification completed December 17. Both hosted checks passed after a retry of the music/wake timing fixture. The exact integrated candidate against main `e5afe79` passed 1,010 Node tests (one existing skip), all 1,018 matrix profiles including the new quality floors, Chromium and WebKit Plan Studio, both starting-load routes, and the new scoped Coach browser fixtures. [PR #748](https://github.com/robertrichards45/repwright/pull/748) merged at `d9f1a14`. Railway deployment `bd86d6b8-4919-416b-9a54-960c9d839781` succeeded. The production health endpoint reported `d9f1a14`, and independent production browser fixtures passed for Plan Studio and the load-recheck route.


## Follow-up · functional balance

The older adult sample's original draft contained strength and general mobility, but omitted dedicated balance practice despite an explicit goal. This batch adds two supported balance exercises and the same bounded allocation after offline or AI generation. A general fitness or consistency profile aged 65 or older receives the balance pathway; a person of any supported adult age can request functional balance or walking confidence. Explicit refusal, exercise exclusions, activity-only choices and the session time limit take precedence. The Builder tries up to three scheduled days per phase with a fixed support, retaining the existing resistance and cardio work. It reports coverage when time or exclusions limit the result. The individual prescription is not a reviewed rehabilitation or falls-treatment program.

The public-health guidance supports including balance alongside resistance and aerobic work for older adults. The exercise cues and gradual, supported practice are based on the NHS general balance guidance. [CDC older-adult activity guidance](https://www.cdc.gov/physical-activity-basics/guidelines/older-adults.html), [WHO guidance for later adulthood](https://www.who.int/tools/your-life-your-health/life-phase/later-adulthood/being-active-in-later-adulthood/), [NHS balance exercises](https://www.nhs.uk/live-well/exercise/balance-exercises/).

The three-day, 30-minute older-adult sample now has support-based balance practice and three resistance movements in each session, all under the duration cap. A younger adult's explicit balance request and an activity-only exclusion are independently exercised. The mocked Coach generation fixture passed through review, save, activation and Train. It retained three strength movements and started the supported drill with its exact steps and support instructions, with no weight assigned. The expanded matrix passed 1,021 cases, with 1,017 valid programs, four expected refusals and zero hard programming checks. All 1,010 Node cases passed with one existing skip. The 19 Builder scenarios and Plan Studio passed locally. A separate case verified that an explicit refusal of balance work is respected. Hosted checks and production delivery for this follow-up remain pending.

Remaining priority: event-specific military preparation, sport-specific acceleration/power/agility and qualifying progress measures, plus controlled feedback-based balance progression. Independent professional validation and physical iPhone acceptance remain open.
