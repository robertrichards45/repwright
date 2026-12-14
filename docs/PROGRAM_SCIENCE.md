# Program Builder scientific validation

## Source scope

- The 2026 ACSM resistance training position stand synthesized 137 systematic reviews involving more than 30,000 participants. The reviewed trials concern healthy adults, and much of the evidence comes from inexperienced trainees. Outcomes and evidence strength vary by variable. Use the source to review goal-specific programming for applicable adults. [ACSM position stand](https://pmc.ncbi.nlm.nih.gov/articles/PMC12965823/)
- The 2026 ACSM overview did not find consistent gains from mandatory momentary muscle failure or periodization across reviewed general resistance-training outcomes. Competition peaking and specialized programming need their own evidence. [ACSM position stand](https://pmc.ncbi.nlm.nih.gov/articles/PMC12965823/)
- WHO publishes population-specific public-health guidance, including older adults, pregnancy and postpartum, children and adolescents, and people with chronic conditions or disabilities. These documents establish scope and applicability for future pathways. [WHO physical activity guidelines](https://www.who.int/publications/b/55518)

- Schumann and colleagues reviewed concurrent aerobic and strength training in healthy adults. This source is relevant when a scheduled week contains both types of activity. Its conclusions distinguish maximal strength and muscle growth from explosive strength. [Concurrent training meta-analysis](https://pmc.ncbi.nlm.nih.gov/articles/PMC8891239/)
- The NSCA position statement addresses long-term youth athletic development. It is shown as educational context for a younger profile. Automatic adult generation remains gated for minors. [NSCA youth position statement](https://www.nsca.com/about-us/position-statements/youth-training-and-long-term-athletic-development/long-term-athletic-development-position-statement/)

## Rule review and customer explanations

The in-app Scientific Program Review and new generated-plan previews use the curated reference registry at version `2026-12-13.1`. Generated plans store the reference edition and use validated structured prescriptions. The prescription model receives a maintained evidence set. The PubMed discovery results travel separately to the reading section. The current sources cover general adult resistance training, public-health activity guidance, concurrent strength and endurance, and youth educational context. Qualified professional approval of individual prescription rules remains open.

Plan studio can propose small changes in steady-cardio duration while leaving prescribed intensity intact. It requires comparable logged sessions, explicit effort, a matching duration prescription, and sufficient time in the next workout. The minute increments and evidence thresholds are BeyondRep policy limits. Gradual changes in duration are consistent with the general guidance for adults. [Physical Activity Guidelines for Americans, second edition](https://odphp.health.gov/sites/default/files/2019-09/Physical_Activity_Guidelines_2nd_edition.pdf#page=90)

The existing PubMed lookup caches discovery results. Give each shipping programming rule a version, an intended outcome, population criteria, primary source identifiers, an evidence grade, known limits, reviewer approval, and regression cases. Keep discovery, editorial review, and published programming rules as separate states. Require independent human approval and passing tests before a rule revision changes a customer program.

The Scientific Program Review should display which approved rules influenced a plan and distinguish observed plan facts, source-backed rationale, and uncertain inferences. Coach explanations about exercise selection, loading, reps, rest or training frequency must cite only sources approved for that rule and population. A missing citation or an unverified applicability claim should report the missing evidence. NSCA publications, peer-reviewed reviews, national or sport-specific governing bodies and official occupational fitness standards are source candidates requiring review. Claims about particular fitness tests must link to the current official version for the relevant service, agency and role.

## Goal and population coverage

| Domain | Acceptance scope |
| --- | --- |
| Strength and physique | General and maximal strength, hypertrophy and specialization, bodybuilding, powerlifting, Olympic weightlifting, calisthenics, recomposition, and lean-mass support during weight loss. |
| Endurance and hybrid | Running by distance and event, cycling, swimming, concurrent training and cardio modalities available to the person. |
| Performance and occupation | Speed, power, agility, peaking, military, law enforcement and fire-service goals. Verify official test events, scoring and applicability. |
| Availability and access | Beginners, competitive trainees, older adults, low-impact options, mobility and blended objectives. |
| Specialized populations | Minors, pregnancy and postpartum, medical conditions and injury rehabilitation need explicit intake boundaries and a separately reviewed pathway. The general adult builder must recognize when those constraints are outside its approved scope. |

## Acceptance before release

- At least 1,000 reproducible simulated customer profiles spanning experience, goals, equipment, schedules, recovery states, conflicting preferences and supported populations. Include expected refusal or clarification where the available equipment, restrictions and goal cannot all be satisfied.
- Independent review by qualified exercise science and strength and conditioning professionals, with comparison against professionally designed reference plans across supported goals. Record reviewer findings and resolution evidence.
- Zero known critical safety failures, fabricated citations or prescriptions above known equipment limits in the release suite.
- Validate weekly and per-exercise volume, intensity and effort, exposure frequency, recovery response, exercise selection and sequencing, rest, progression and deloads, concurrent cardio, peaking, realistic time estimates and equipment ceilings.
- Verify reviewed and persisted manual, typed Coach and spoken Coach changes. Test that changing performance and recovery evidence leads to appropriate bounded adaptation, with stable data and clear confirmation.
- Track test coverage, failures and approvals for each rule version. These are outstanding release gates.

The browser matrix in `test/program_builder_profile_matrix.py` currently passes 1,000 supported profiles and four explained refusals. It tests structural fit and the available adult generation boundaries. See the [Program Builder release register](PROGRAM_BUILDER_REGISTER.md) for exact integration evidence and the remaining validation queue.


## Internal quality evaluation

Use `python test/program_builder_profile_matrix.py --quality` with a loopback instance. This adds four synthetic preference scenarios and reports weighted diagnostic scores by goal. It compares adherence to explicit activity preferences, inclusion of training that supports the goal, basic movement coverage, limited-recovery defaults, and continuity of exercises across training phases. It reports schedule, time, equipment and restriction checks from the same structural results.

An invalid draft or explained scope refusal has no score. A score reflects product checks on a synthetic plan. It cannot set the activation decision, establish medical suitability, or measure long-term adherence. Sustainability remains unrated until longitudinal outcomes are available. The diagnostic isolates one known tradeoff by comparing a strength plan that uses cycling and bands with a strength request limited to cycling. Both respect the preferences. Only the hybrid plan provides the resistance work needed for the strength goal.
