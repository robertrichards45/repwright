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
| Beginners | An automatic 30-minute draft initially included a sissy squat. Automatic beginner and returning drafts now omit a defined set of advanced exercises, including handstand push-ups and Olympic lifts. | A wider review of catalog complexity and alternatives for each pattern. |
| Older adults | The 72-year-old example used lower-volume resistance, mobility and an impact exclusion. | Purposeful balance and coordination work, plus recovery and functional progression. [WHO guidance for older adults](https://www.who.int/europe/publications/i/item/9789240014886) |
| Limited equipment | The bodyweight-and-bands example fit the inventory and contained resistance work. An intermediate draft still selected a handstand push-up. | Per-exercise proficiency, accessible substitutions and setup effort. |
| Physical restrictions | The Builder applies the existing spine-load filters to “back problems.” The Home leg-press fixture held the 300 lb and 115 kg sets and the 275 lb target, and retained the 250 lb set. | The user's individual movement suitability and linking the same machine across exercise variations where appropriate. |
| Hybrid | The sample paired resistance and cycling in the same training week. | Sport-specific endurance dosing, explosive strength tradeoffs and scheduling under fatigue. [Concurrent training review](https://pubmed.ncbi.nlm.nih.gov/34757594/) |

The resistance review uses the ACSM position stand for applicable healthy adults. The individual sample loads, exercise choices and recovery schedule still need review by qualified exercise professionals. [ACSM position stand](https://pubmed.ncbi.nlm.nih.gov/41843416/)

## Reproduce

Run `python test/program_builder_profile_matrix.py --limit 0 --trainer-review` against a loopback instance to inspect the exercises, sets, reps, rests and durations for the ten cases. The hosted quality configuration adds those cases to the existing matrix. The Plan Studio browser suite starts the exact 250 lb Home press example and checks the durable training state. The progression and readiness tests cover the typed Coach and Train routes with simulated evidence.

Automatic drafts set resistance effort targets. The start guard checks labeled weights against saved equipment before handing the workout to Train or Guided. The fixture tests use synthetic logs and block AI calls.
