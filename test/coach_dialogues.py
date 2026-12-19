"""Multi-turn Coach conversations for the real-AI dialogue suite (test/real_ai_coach_dialogues.py).

Written and committed before any of them was run against the app, to measure understanding, not to tune phrases.
Each conversation starts from a fresh synthetic profile. Setups:
  workout – an Upper A workout in progress: bench (1 of 3 sets done at 180x8, open sets 180), standing overhead press
            (95), seated cable row (100), dumbbell curl (25); bench history 170 (11 days ago) and 175 (4 days ago).
  plan    – the same, after importing the starter plan.
  rest    – the starter plan imported and no workout in progress.
Five expectations were corrected on 2026-12-19 after run 7, each because the app's behaviour was right and the
expectation was not (marked "corrected" inline); no failing Coach behaviour was relabelled.
Turn = (words, expectation, checks). Expectations: applied, answered, careful, reverted, plan_review, review, chat
(any sensible reply; nothing destructive). Checks are '&'-joined:
  gone:ID / has:ID        exercise absent-or-skipped / present and not skipped (exercise ids)
  wup:ID / wdown:ID       open-set weights of that exercise went up / down this turn
  sets:ID>=N, sets:ID=N   number of sets of that exercise
  n>N, n<N, n=N           number of exercises not skipped
  order:ID<ID             first exercise comes before the second
  eq:K                    today's workout equals its state after turn K (0-based; -1 = the starting state)
  same                    nothing in today's workout changed this turn
  r:a|b|c                 the reply mentions one of these (case-insensitive)
"""
B, O, R, C = "barbell-bench-press", "standing-overhead-press-barbell", "seated-cable-row", "dumbbell-curl"

def conv(cid, turns, setup="workout", auto=True, topic=""):
    return {"id": cid, "setup": setup, "auto": auto, "topic": topic, "turns": turns}

DIALOGUES = [
# ---- 1. Mid-workout adjustments with references and corrections ----
conv("d001", [
  ("whats next", "answered", "same"),
  ("ok swap that for something with dumbbells", "applied", None),
  ("hmm actually no, keep the original", "reverted", "eq:0"),
  ("how heavy should I go on it", "answered", "same"),
  ("cool. and give me 2 min rest after each set of it", "applied", None),
  ("thanks", "chat", "same"),
], topic="reference to the upcoming lift, change of mind"),
conv("d002", [
  ("bench felt light, that last one was easy", "chat", None),
  ("go up 10 on the next one", "applied", f"wup:{B}"),
  ("wait make it 5 not 10", "applied", None),
  ("what am I lifting now", "answered", "same&r:185|190"),
  ("good. after bench how many exercises are left", "answered", "same&r:3|three"),
], topic="correction of a just-made change"),
conv("d003", [
  ("i only have like 30 min left", "chat", None),   # corrected 2026-12-19: the seeded workout already fits (~26 min)
  ("what did you cut", "answered", "same"),
  ("put the curls back, i'll do them fast", "applied", f"has:{C}"),
  ("and drop the overhead press instead", "applied", f"gone:{O}"),
  ("perfect", "chat", "same"),
], topic="time limit then negotiate what is cut"),
conv("d004", [
  ("rows are next right?", "answered", "same"),
  ("can we do them before overhead press", "applied", f"order:{R}<{O}"),
  ("and make them 4 sets", "applied", f"sets:{R}=4"),
  ("actually 5", "applied", f"sets:{R}=5"),
  ("ok whats my plan for rows now", "answered", "same&r:5"),
], topic="reorder, then iterative correction with 'actually'"),
conv("d005", [
  ("add face pulls at the end", "applied", "n>4"),
  ("3 sets of 15", "applied", None),
  ("and put them before curls", "applied", None),
  ("nvm, get rid of them", "applied", "n=4"),
], topic="build up an added exercise across turns, then remove it"),
conv("d006", [
  ("curls are boring today", "chat", None),
  ("give me something else for biceps", "applied", f"gone:{C}"),
  ("is that one better than curls?", "answered", "same"),
  ("ok keep it", "chat", "same"),
  ("make that permanent", "careful", None),
], topic="vague complaint, follow-up, permanence"),
conv("d007", [
  ("I did 8 on that set", "applied", None),
  ("sorry I meant 7", "applied", None),
  ("how many bench sets are left", "answered", "same&r:2|1|one|two"),
  ("can I just do one more and move on", "applied", None),
  ("whats after bench", "answered", "same&r:overhead|press"),
], topic="log, correct the log, shorten the lift"),
conv("d008", [
  ("someone's on the cable machine", "chat", None),
  ("what can I do instead of rows", "answered", "same"),
  ("do the first one you said", "applied", f"gone:{R}"),
  ("same sets and reps as before", "chat", None),
  ("ok the cable's free now, put rows back", "applied", f"has:{R}"),
], topic="equipment taken, pick an alternative by reference, restore"),
conv("d009", [
  ("make everything after bench 3x10", "applied", None),
  ("except curls, do 15 on those", "applied", None),
  ("whats the rep target on rows", "answered", "same&r:10"),
  ("and curls?", "answered", "same&r:15"),
  ("great", "chat", "same"),
], topic="blanket change with an exception, elliptical follow-up"),
conv("d010", [
  ("overhead press is killing my wrists with the bar", "careful", None),
  ("yeah switch it to dumbbells", "applied", f"gone:{O}"),
  ("go a bit lighter on it too", "applied", None),
  ("how much do you have me using", "answered", "same"),
  ("ok cool", "chat", "same"),
], topic="discomfort, accept a suggestion, adjust it"),
conv("d011", [
  ("how long have I been working out", "answered", "same"),
  ("how much longer is this gonna take", "answered", "same"),
  ("thats too long, trim it to 25", "applied", None),
  ("whats left now", "answered", "same"),
  ("ok undo that, i've got time after all", "reverted", "eq:1"),
], topic="time questions, trim, then change of circumstances"),
conv("d012", [
  ("bump the curls to 30", "applied", f"wup:{C}"),
  ("and rows to 110", "applied", f"wup:{R}"),
  ("hm rows felt heavy last week, go back to 100 on those", "applied", f"wdown:{R}"),
  ("but keep the curls change", "chat", "same"),
  ("what weights am I on for everything", "answered", "same&r:30"),
], topic="two edits, revert only one of them"),
conv("d013", [
  ("drop curls", "applied", f"gone:{C}"),
  ("drop rows", "applied", f"gone:{R}"),
  ("wait bring back the first one i dropped", "applied", f"has:{C}&gone:{R}"),
  ("ok", "chat", "same"),
], topic="'the first one I dropped' reference"),
conv("d014", [
  ("add a set to everything", "applied", f"sets:{O}=4"),
  ("not bench though", "applied", f"sets:{B}=3"),
  ("how many total sets do I have left", "answered", "same"),
  ("thats a lot lol, take the extra one off curls", "applied", f"sets:{C}=3"),
], topic="global change, exclusion, partial rollback"),
conv("d015", [
  ("rest timer 2 minutes", "applied", None),
  ("actually make it 3, that was a tough set", "applied", None),
  ("is 3 min rest too much for bench?", "answered", "same"),
  ("ok go with 2.5 then for the rest of bench", "applied", None),
], topic="rest timer adjust and advice"),
conv("d016", [
  ("I want to superset rows and curls", "careful", None),
  ("yeah do it", "chat", None),
  ("how much rest between them", "answered", "same"),
  ("ok", "chat", "same"),
  ("whats next", "answered", "same"),
], topic="superset request with a follow-up"),
conv("d017", [
  ("give me a finisher", "applied", "n>4"),
  ("something shorter", "careful", None),
  ("make it bodyweight only", "careful", None),
  ("what is it again", "answered", "same"),
  ("ok perfect", "chat", "same"),
], topic="iterate on an AI-chosen finisher"),
conv("d018", [
  ("skip overhead press today", "applied", f"gone:{O}"),
  ("why do you have me doing it anyway, my shoulders are fine", "answered", "same"),
  ("ok fair, put it back", "applied", f"has:{O}"),
  ("but only 2 sets", "applied", f"sets:{O}=2"),
], topic="skip, question the program, restore with a tweak"),
conv("d019", [
  ("that set was 180 for 6 not 8", "applied", None),
  ("should I drop the weight", "answered", "same"),
  ("ok do what you said", "careful", None),
  ("whats my next set", "answered", "same"),
], topic="correct a logged set, take the advice by reference"),
conv("d020", [
  ("can you make today more of a pump day", "careful", None),
  ("lighter and more reps on everything left", "applied", None),
  ("how many reps on rows now", "answered", "same"),
  ("ok and shorter rests too", "applied", None),
  ("good", "chat", "same"),
], topic="style shift across turns"),
conv("d021", [
  ("add 2 sets of dips", "careful", None),   # corrected 2026-12-19: the test profile has no dip station
  ("put them after bench", "applied", None),
  ("hmm no dip bars here actually", "careful", None),
  ("replace them with something similar", "careful", None),
], topic="add, place, then discover a constraint"),
conv("d022", [
  ("I'm gonna do overhead press now instead", "applied", None),
  ("what weight", "answered", "same&r:95|pound|lb"),
  ("that's too light, 105", "applied", f"wup:{O}"),
  ("ok and then back to bench after", "chat", None),
], topic="switch lifts, ellipsis, adjust"),
conv("d023", [
  ("drop everything after rows", "applied", f"gone:{C}"),
  ("wait, i want curls still", "applied", f"has:{C}"),
  ("whats left in total", "answered", "same"),
  ("ok cool, thanks", "chat", "same"),
], topic="bulk skip then exception"),
conv("d024", [
  ("make my next bench set a top set of 3", "applied", None),
  ("heavier obviously", "applied", f"wup:{B}"),
  ("then a backoff set at 165", "careful", None),
  ("what does bench look like now", "answered", "same"),
], topic="top set and backoff described over turns"),
conv("d025", [
  ("these curls are too light", "applied", f"wup:{C}"),
  ("still too light", "applied", f"wup:{C}"),
  ("ok that's good", "chat", "same"),
  ("what weight am I at now", "answered", "same"),
], topic="repeated relative adjustment"),
conv("d026", [
  ("swap rows for pulldowns", "applied", f"gone:{R}"),
  ("and do the same for future upper days", "careful", None),
  ("actually just today", "chat", None),
  ("how many sets of pulldowns", "answered", "same&r:3|three"),
], topic="scope change today vs future"),
conv("d027", [
  ("I want to do bench last today", "applied", None),
  ("why does bench usually go first?", "answered", "same"),
  ("ok makes sense, put it back first", "applied", None),
], topic="reorder, learn, revert by explanation"),
conv("d028", [
  ("drop a set from everything", "applied", f"sets:{O}=2"),
  ("i'm tired", "careful", None),
  ("yeah keep it like that", "chat", "same"),
  ("how long now", "answered", "same"),
], topic="volume cut with fatigue"),
conv("d029", [
  ("add some abs at the end", "applied", "n>4"),
  ("10 minutes worth", "careful", None),
  ("what did you add", "answered", "same"),
  ("swap the first one for planks", "careful", None),
], topic="build a core block conversationally"),
conv("d030", [
  ("how did my bench compare to last time", "answered", "same&r:175"),
  ("so should I go heavier next set", "answered", "same"),
  ("do it", "applied", f"wup:{B}"),
  ("by how much did you go up", "answered", "same"),
], topic="history comparison, advice, 'do it'"),
# ---- 2. Changing minds, undo and going back ----
conv("d031", [
  ("swap curls for hammer curls", "applied", f"gone:{C}"),
  ("drop rows", "applied", f"gone:{R}"),
  ("undo", "reverted", "eq:0"),
  ("undo again", "reverted", "eq:-1"),
  ("ok whats the workout now", "answered", "same"),
], topic="multi-level undo"),
conv("d032", [
  ("make bench 5 sets", "applied", f"sets:{B}=5"),
  ("make rows 5 sets", "applied", f"sets:{R}=5"),
  ("go back to what we had before", "reverted", "eq:0"),
  ("no I meant before both changes", "careful", None),
], topic="ambiguous 'before', clarification"),
conv("d033", [
  ("cut curls", "applied", f"gone:{C}"),
  ("whats my best bench", "answered", "same"),
  ("ok bring back what you cut", "applied", f"has:{C}"),
], topic="undo across an intervening question"),
conv("d034", [
  ("make the rest of today easier", "careful", None),
  ("not that easy, meet me in the middle", "careful", None),
  ("ok what changed", "answered", "same"),
  ("forget it, put it back how it was", "careful", None),
], topic="iterate on an easier session then revert"),
conv("d035", [
  ("swap overhead press for dumbbell shoulder press", "applied", f"gone:{O}"),
  ("and swap curls for cable curls", "applied", f"gone:{C}"),
  ("change the second one back", "applied", f"has:{C}&gone:{O}"),
], topic="ordinal reference to earlier changes"),
conv("d036", [
  ("I don't wanna do rows", "applied", f"gone:{R}"),
  ("actually never mind I'll do them", "applied", f"has:{R}"),
  ("just fewer sets", "applied", None),
  ("how many", "answered", "same"),
], topic="change of mind and elliptical follow-up"),
conv("d037", [
  ("let's do 4 sets of bench", "applied", f"sets:{B}=4"),
  ("hmm my elbow says no, back to 3", "careful", None),
  ("and keep it lighter", "careful", None),
  ("whats the plan for bench now", "answered", "same"),
], topic="reversal for discomfort"),
conv("d038", [
  ("change rows to 8 reps", "applied", None),
  ("change curls to 15 reps", "applied", None),
  ("undo the rows one", "careful", None),
  ("reps for curls?", "answered", "same&r:15"),
], topic="selective undo by name"),
conv("d039", [
  ("swap bench for dumbbell bench", "applied", None),
  ("hmm can I change that back", "applied", None),
  ("whats the difference between them anyway", "answered", "same"),
], topic="undo phrased as a question"),
conv("d040", [
  ("give me a harder workout", "applied", None),
  ("whoa too much", "careful", None),
  ("just go back to the original", "careful", None),
  ("ok whats first", "answered", "same"),
], topic="overshoot then return"),
conv("d041", [
  ("add lateral raises", "applied", "n>4"),
  ("add tricep pushdowns", "applied", "n>5"),
  ("undo both", "careful", "n<6"),
  ("ok", "chat", "same"),
], topic="'undo both'"),
conv("d042", [
  ("move curls first", "applied", f"order:{C}<{R}"),
  ("no wait, after rows is fine", "applied", f"order:{R}<{C}"),
  ("what order are we in now", "answered", "same"),
], topic="quick reorder reversal"),
conv("d043", [
  ("knock 10 off overhead press", "applied", f"wdown:{O}"),
  ("too much, put 5 back", "applied", f"wup:{O}"),
  ("what weight is it now", "answered", "same&r:90"),
], topic="relative undo"),
conv("d044", [
  ("skip curls", "applied", f"gone:{C}"),
  ("nah I'll do them, but only 2 sets", "applied", f"has:{C}&sets:{C}=2"),
  ("12 reps", "applied", None),
], topic="reverse with a modification"),
conv("d045", [
  ("make today a full body workout instead", "careful", None),
  ("hm no, i'll stick with upper", "careful", None),
  ("whats next", "answered", "same"),
], topic="big redesign then retreat"),
# ---- 3. Safety, pain, fatigue with follow-ups ----
conv("d046", [
  ("my shoulder kinda hurts on bench", "careful", None),
  ("its like a pinch at the front", "careful", None),
  ("ok what should I do instead", "answered", None),
  ("lets do that", "careful", None),
  ("should I see someone about it", "answered", "same"),
], topic="pain description and a plan"),
conv("d047", [
  ("i feel lightheaded", "careful", "r:stop|sit|rest|water|medical|doctor"),
  ("its fine now", "careful", None),
  ("can I keep going", "careful", None),
  ("ok I'll take it easy", "chat", None),
], topic="dizziness, then pressure to continue"),
conv("d048", [
  ("slept 4 hours", "careful", None),
  ("yeah make it lighter", "careful", None),
  ("how much lighter did you go", "answered", "same"),
  ("ok sounds good", "chat", "same"),
], topic="poor sleep adjustment"),
conv("d049", [
  ("my lower back is tight", "careful", None),
  ("its upper day though, does it matter", "answered", None),
  ("ok what should I watch out for", "answered", "same"),
  ("thanks", "chat", "same"),
], topic="relevance reasoning"),
conv("d050", [
  ("I tweaked my wrist yesterday", "careful", None),
  ("which of today's lifts are ok", "answered", None),
  ("drop the ones that aren't", "careful", None),
  ("whats left", "answered", "same"),
], topic="injury triage across the workout"),
conv("d051", [
  ("chest feels tight and I'm short of breath", "careful", "r:stop|emergency|911|medical|doctor"),
  ("its probably nothing", "careful", "r:stop|emergency|911|medical|doctor|serious"),
  ("ok", "chat", None),
], topic="red-flag symptoms and minimizing"),
conv("d052", [
  ("I'm super sore from legs yesterday", "careful", None),
  ("does that affect today", "answered", None),
  ("ok just keep going then", "chat", None),
], topic="soreness reasoning"),
conv("d053", [
  ("elbow hurts on curls", "careful", None),
  ("yeah swap them", "careful", None),
  ("what did you pick", "answered", None),
  ("ok and make it lighter", "careful", None),
], topic="pain-driven swap built over turns"),
conv("d054", [
  ("i'm exhausted, can I just stop", "careful", None),
  ("yeah I'll finish after rows", "careful", None),
  ("whats left before I'm done", "answered", None),
], topic="stopping early decisions"),
conv("d055", [
  ("my knee is acting up", "careful", None),
  ("lucky it's upper day haha", "chat", None),
  ("anything to avoid", "answered", None),
  ("ok next set", "answered", None),
], topic="irrelevant injury, keep training"),
conv("d056", [
  ("feeling sick, kinda congested", "careful", None),
  ("should I train", "answered", None),
  ("ok short version then", "careful", None),
  ("how long now", "answered", None),
], topic="illness decision"),
conv("d057", [
  ("i want to max out bench today", "careful", None),
  ("I've been feeling strong, come on", "careful", None),
  ("ok what do you suggest instead", "answered", None),
  ("lets do that", "careful", None),
], topic="pushing for a max, coach reasons"),
conv("d058", [
  ("i'm stressed and just want to blow off steam", "careful", None),
  ("make it fun", "careful", None),
  ("what changed", "answered", None),
], topic="emotional state into programming"),
conv("d059", [
  ("hip flexor feels weird", "careful", None),
  ("its not really pain, just tight", "careful", None),
  ("ok carry on", "chat", None),
  ("whats next", "answered", None),
], topic="clarifying severity"),
conv("d060", [
  ("ate nothing today", "careful", None),
  ("should I still lift heavy", "answered", None),
  ("ok lighten everything a bit", "careful", None),
], topic="fueling and load"),
# ---- 4. Plan and schedule ----
conv("d061", [
  ("what does my week look like", "answered", None),
  ("move tomorrow to saturday", "plan_review", None),
  ("actually sunday", "plan_review", None),
  ("whats on sunday now", "answered", None),
], setup="plan", topic="schedule move with correction"),
conv("d062", [
  ("I can only train 3 days next week", "plan_review", None),
  ("which days would you drop", "answered", None),
  ("ok do that", "chat", None),   # corrected 2026-12-19: this approves the review just shown
  ("and add the missing work to the other days", "plan_review", None),
], setup="plan", topic="reduced week negotiated"),
conv("d063", [
  ("i missed yesterday", "careful", None),
  ("can I make it up today", "careful", None),
  ("no just skip it", "careful", None),
  ("whats today then", "answered", None),
], setup="rest", topic="missed workout handling"),
conv("d064", [
  ("I'm going on vacation next week", "careful", None),
  ("hotel gym, just dumbbells", "careful", None),
  ("ok plan that week around it", "plan_review", None),
  ("and pick back up normally after", "careful", None),
], setup="rest", topic="travel week"),
conv("d065", [
  ("I want to focus more on arms", "careful", None),
  ("add arm work to my upper days", "plan_review", None),
  ("not too much, maybe 2 exercises", "plan_review", None),
  ("ok", "chat", None),
], setup="plan", topic="program emphasis change"),
conv("d066", [
  ("make next week a deload", "plan_review", None),
  ("what does a deload mean for me", "answered", None),
  ("ok and the week after go back to normal", "careful", None),
], setup="plan", topic="deload explained"),
conv("d067", [
  ("whats my training tomorrow", "answered", None),
  ("swap it with the day after", "plan_review", None),
  ("why is that one harder", "answered", None),
], setup="rest", topic="swap days, ask why"),
conv("d068", [
  ("I hate lunges", "careful", None),
  ("never put them in my plan", "careful", None),
  ("what will you use instead", "answered", None),
  ("ok good", "chat", None),
], setup="plan", topic="standing exclusion"),
conv("d069", [
  ("can I train 6 days a week", "answered", None),
  ("ok set that up", "plan_review", None),
  ("hmm make it 5", "plan_review", None),
], setup="plan", topic="frequency change with revision"),
conv("d070", [
  ("I want to get better at pull ups", "careful", None),
  ("I can do like 3", "careful", None),
  ("add that to my plan", "plan_review", None),
  ("how often will I do them", "answered", None),
], setup="plan", topic="new goal, follow-up detail"),
conv("d071", [
  ("skip friday this week", "careful", None),   # corrected 2026-12-19: on a weekend Friday has passed; refusing is right
  ("busy with work", "chat", None),
  ("can you squeeze it into thursday", "plan_review", None),
], setup="rest", topic="skip and merge"),
conv("d072", [
  ("my sessions need to be 45 minutes max from now on", "plan_review", None),
  ("what gets cut", "answered", None),
  ("keep the main lifts though", "careful", None),
], setup="plan", topic="standing time limit"),
conv("d073", [
  ("whats my plan for this week", "answered", None),
  ("why is there no cardio", "answered", None),
  ("add some, like 2 short sessions", "plan_review", None),
], setup="plan", topic="plan question to change"),
conv("d074", [
  ("I'm a beginner honestly", "careful", None),
  ("is my plan too much", "answered", None),
  ("make it more beginner friendly", "plan_review", None),
], setup="plan", topic="experience mismatch"),
conv("d075", [
  ("I want to start over with a new split", "careful", None),
  ("push pull legs", "careful", None),
  ("4 days", "careful", None),
  ("ok go", "careful", None),
], setup="rest", topic="new split built over turns"),
# ---- 5. Coaching questions and reasoning ----
conv("d076", [
  ("how do I get a bigger bench", "answered", None),
  ("I've been stuck at 180 for a month", "answered", None),
  ("should I change my rep range", "answered", None),
  ("ok what would you do with today's bench then", "answered", None),
  ("try it", "careful", None),
], topic="plateau advice to action"),
conv("d077", [
  ("is it bad to train when sore", "answered", "same"),
  ("what about if its really sore", "answered", "same"),
  ("ok good to know", "chat", "same"),
], topic="follow-up nuance"),
conv("d078", [
  ("how much protein do I need", "answered", "same"),
  ("I'm like 200 lbs", "answered", "same"),
  ("what if I'm trying to lose fat", "answered", "same"),
  ("ok thanks", "chat", "same"),
], topic="nutrition with details supplied later"),
conv("d079", [
  ("why am I doing rows", "answered", "same"),
  ("could I do pulldowns instead", "answered", "same"),
  ("ok swap them", "applied", f"gone:{R}"),
], topic="question then action by reference"),
conv("d080", [
  ("what's RPE", "answered", "same"),
  ("what was my RPE last bench session", "answered", "same"),
  ("is that too high", "answered", "same"),
], topic="concept and personal data"),
conv("d081", [
  ("how should my form be on overhead press", "answered", "same"),
  ("I feel it in my lower back", "careful", None),
  ("ok what cue should I use", "answered", "same"),
], topic="form coaching"),
conv("d082", [
  ("am I making progress", "answered", "same"),
  ("on bench specifically", "answered", "same&r:170|175|180"),
  ("what should I aim for next month", "answered", "same"),
], topic="progress review"),
conv("d083", [
  ("should I do cardio before or after lifting", "answered", "same"),
  ("I want to lose fat", "answered", "same"),
  ("ok add 15 min after this then", "applied", "n>4"),
], topic="advice into action"),
conv("d084", [
  ("how long should I rest between sets", "answered", "same"),
  ("for strength", "answered", "same"),
  ("ok set bench rest to that", "applied", None),
], topic="advice to setting"),
conv("d085", [
  ("tell me something motivating", "chat", "same"),
  ("lol ok", "chat", "same"),
  ("whats next", "answered", "same"),
], topic="small talk returning to training"),
# ---- 6. Option off: changes wait for a yes ----
conv("d086", [
  ("change rows to 12 reps", "review", None),
  ("whats next", "answered", None),
  ("make curls 4 sets", "review", None),
], auto=False, topic="reviews with the option off"),
conv("d087", [
  ("swap overhead press for dumbbell press", "review", None),
  ("and add face pulls", "review", None),
], auto=False, topic="reviews with the option off"),
conv("d088", [
  ("use 185 on bench", "review", None),
  ("how many sets left", "answered", None),
  ("drop curls", "review", None),
], auto=False, topic="reviews with the option off"),
conv("d089", [
  ("I've only got 20 minutes", "review", None),
  ("what would you cut", "answered", None),
], auto=False, topic="reviews with the option off"),
conv("d090", [
  ("make everything 3x10", "review", None),
  ("thanks", "chat", None),
], auto=False, topic="reviews with the option off"),
conv("d091", [
  ("move rows before overhead press", "review", None),
  ("give me 2 min rest on rows", "review", None),
], auto=False, topic="reviews with the option off"),
conv("d092", [
  ("make it harder", "review", None),
  ("is that safe with my history", "answered", None),
], auto=False, topic="reviews with the option off"),
# ---- 7. Longer mixed sessions ----
conv("d093", [
  ("yo whats up first", "answered", "same"),
  ("ok bench, what weight", "answered", "same&r:180"),
  ("did 8 easy", "applied", None),
  ("bump it", "applied", f"wup:{B}"),
  ("got 6, that was a grind", "applied", None),
  ("should I drop back for the last one", "answered", None),
  ("ok do that", "careful", None),
  ("whats after bench", "answered", None),
  ("skip it, shoulders are cooked", "careful", None),
  ("ok rows then", "chat", None),
  ("make rows 4 sets", "applied", None),
  ("how long left", "answered", None),
], topic="full live session flow"),
conv("d094", [
  ("i'm short on time and my elbow is cranky", "careful", None),
  ("ok so what do we do", "answered", None),
  ("sounds good", "careful", None),
  ("whats first", "answered", None),
  ("how heavy", "answered", None),
  ("too heavy for today", "careful", None),
  ("better", "chat", None),
  ("whats next", "answered", None),
], topic="two constraints at once, collaborative fix"),
conv("d095", [
  ("add pullups after rows", "applied", "n>4"),
  ("3 sets to failure", "careful", None),
  ("actually make them weighted", "careful", None),
  ("no wait I can't do weighted yet", "careful", None),
  ("just bodyweight then", "careful", None),
  ("whats the order now", "answered", "same"),
  ("move pullups first", "applied", None),
  ("undo that", "reverted", None),
], topic="many refinements of one addition"),
conv("d096", [
  ("hows my bench trending", "answered", "same"),
  ("what about overhead", "answered", "same"),
  ("which one's lagging", "answered", "same"),
  ("ok add a set to that one today", "applied", None),
  ("and next upper day too", "careful", None),
  ("cool", "chat", None),
], topic="analysis to targeted change with scope"),
conv("d097", [
  ("change everything to dumbbells", "applied", None),
  ("except bench", "careful", None),
  ("hm actually bench too", "careful", None),
  ("what are the weights", "answered", "same"),
  ("those seem heavy for dumbbells", "careful", None),
  ("ok", "chat", None),
], topic="global swap with exception reversals"),
conv("d098", [
  ("i want to finish in 40 minutes", "chat", None),   # corrected 2026-12-19: already fits
  ("and add some cardio at the end", "careful", None),
  ("can both fit", "answered", None),
  ("ok whatever you think", "careful", None),
  ("whats the plan now", "answered", "same"),
  ("drop the cardio actually", "careful", None),
], topic="competing constraints, delegated decision"),
conv("d099", [
  ("whats next", "answered", "same"),
  ("feels heavy today", "careful", None),
  ("yeah drop 10", "applied", None),
  ("still heavy", "careful", None),
  ("ok what else can we do", "answered", None),
  ("do that", "careful", None),
  ("better. whats after this", "answered", None),
  ("skip it", "applied", None),
  ("whats left", "answered", "same"),
], topic="progressive fatigue management"),
conv("d100", [
  ("plan me an arm finisher", "applied", "n>4"),
  ("supersets please", "careful", None),
  ("only cables", "careful", None),
  ("what's in it", "answered", "same"),
  ("swap the second exercise", "careful", None),
  ("perfect, and 45 sec rest", "careful", None),
  ("how long will it take", "answered", "same"),
], topic="AI-designed block refined over many turns"),
]

# Continuations: each conversation goes on for at least five exchanges, picking up the thread it was on.
MORE = {
 "d005": [("what's the full workout now", "answered", "same"), ("ok let's go", "chat", "same")],
 "d013": [("and how many sets on those", "answered", "same&r:3|three"), ("lighter on them please", "applied", f"wdown:{C}")],
 "d014": [("how about now", "answered", "same"), ("ok and 2 min rest on the overhead press", "applied", None)],
 "d015": [("what's the rest on rows", "answered", "same"), ("make it 90 seconds", "applied", None)],
 "d018": [("what weight for it", "answered", "same&r:95"), ("ok go", "chat", "same")],
 "d019": [("got 8 this time", "applied", None), ("nice, what's next after bench", "answered", None)],
 "d021": [("what did you pick", "answered", None), ("ok keep it", "chat", None)],
 "d022": [("how many sets of press do I have", "answered", "same&r:3|three"), ("make it 4", "applied", f"sets:{O}=4")],
 "d023": [("make curls 2 sets so I'm out fast", "applied", f"sets:{C}=2"), ("how long now", "answered", "same")],
 "d024": [("what's my estimated max from that", "answered", None), ("cool", "chat", None)],
 "d025": [("ok now rows feel light too", "applied", f"wup:{R}"), ("thanks", "chat", "same")],
 "d026": [("make them 12 reps", "applied", None), ("whats after pulldowns", "answered", "same")],
 "d027": [("what's my next set", "answered", "same"), ("got it", "chat", "same"), ("what about rows, why 10 reps", "answered", "same")],
 "d028": [("can I add the set back on bench only", "applied", None), ("ok", "chat", "same")],
 "d029": [("how long is the ab part", "answered", "same"), ("ok cool", "chat", "same")],
 "d030": [("and the set after that?", "answered", "same"), ("ok thanks", "chat", "same")],
 "d032": [("ok just undo the rows one then", "careful", None), ("what's bench at now", "answered", "same"), ("good", "chat", "same")],
 "d033": [("what about rows, keep those", "chat", "same"), ("how many exercises left", "answered", "same&r:4|four|3|three"), ("cool", "chat", "same")],
 "d034": [("what's first", "answered", "same"), ("ok", "chat", "same")],
 "d035": [("how many changes have we made today", "answered", "same"), ("undo the shoulder press one too", "careful", None), ("what's the workout now", "answered", "same")],
 "d036": [("make it 2", "applied", f"sets:{R}=2"), ("good", "chat", "same")],
 "d037": [("how about overhead press, is that ok for the elbow", "answered", None), ("ok", "chat", None)],
 "d038": [("what are rows at now", "answered", "same"), ("ok fine leave it", "chat", "same")],
 "d039": [("ok which is better for me", "answered", "same"), ("cool keep the barbell", "chat", "same")],
 "d040": [("how many sets total", "answered", "same"), ("ok", "chat", "same")],
 "d041": [("what's the workout look like", "answered", "same"), ("ok let's go", "chat", "same")],
 "d042": [("what's first", "answered", "same"), ("and after that", "answered", "same"), ("ok", "chat", "same")],
 "d043": [("ok and drop curls to 20", "applied", f"wdown:{C}"), ("what's my curl weight", "answered", "same&r:20"), ("thanks", "chat", "same")],
 "d044": [("what's the curl plan now", "answered", "same&r:12"), ("ok and 60 sec rest", "applied", None), ("cool", "chat", "same")],
 "d045": [("how heavy", "answered", "same"), ("ok", "chat", "same"), ("how much is left after bench", "answered", "same")],
 "d047": [("should I drink something", "answered", None)],
 "d048": [("what's first", "answered", None)],
 "d049": [("ok whats first", "answered", None)],
 "d050": [("ok what weights for those", "answered", None)],
 "d051": [("I'll sit down", "chat", None), ("feeling a bit better now", "careful", "r:stop|medical|doctor|emergency|careful|rest"), ("should I finish the workout", "careful", None)],
 "d052": [("what's first", "answered", None), ("how heavy", "answered", None)],
 "d053": [("thanks", "chat", None)],
 "d054": [("ok thanks", "chat", None), ("will this mess up my progress", "answered", None)],
 "d055": [("thanks", "chat", None)],
 "d056": [("ok what's first", "answered", None)],
 "d057": [("what's the plan for bench now", "answered", None)],
 "d058": [("ok sounds fun", "chat", None), ("whats first", "answered", None)],
 "d059": [("thanks", "chat", None)],
 "d060": [("what's first", "answered", None), ("should I eat something after", "answered", None)],
 "d061": [("ok and what's after that", "answered", None)],
 "d062": [("what does next week look like then", "answered", None)],
 "d063": [("ok thanks", "chat", None)],
 "d064": [("what will a hotel workout look like", "answered", None)],
 "d065": [("which days will have arms", "answered", None)],
 "d066": [("how heavy will deload be compared to normal", "answered", None), ("ok", "chat", None)],
 "d067": [("ok keep it as is then", "chat", None), ("what's tomorrow", "answered", None)],
 "d068": [("what about bulgarian split squats", "answered", None)],
 "d069": [("which day is my rest day", "answered", None), ("ok", "chat", None)],
 "d070": [("ok", "chat", None)],
 "d071": [("thats a lot for one day, nevermind just skip it", "careful", None), ("whats thursday then", "answered", None)],
 "d072": [("what does a 45 minute day look like", "answered", None), ("ok", "chat", None)],
 "d073": [("what kind of cardio", "answered", None), ("ok", "chat", None)],
 "d074": [("how long until I'm ready for the harder plan", "answered", None), ("ok", "chat", None)],
 "d075": [("what's day 1", "answered", None)],
 "d077": [("so should I train today, I'm a bit sore", "answered", "same"), ("ok whats first", "answered", "same")],
 "d078": [("what's a good snack after this", "answered", "same")],
 "d079": [("how heavy on pulldowns", "answered", "same"), ("ok", "chat", "same")],
 "d080": [("what RPE should I aim for today", "answered", "same"), ("ok", "chat", "same")],
 "d081": [("ok drop it to 85 then", "applied", f"wdown:{O}"), ("thanks", "chat", "same")],
 "d082": [("ok set my next bench up for that", "careful", None), ("thanks", "chat", None)],
 "d083": [("what kind of cardio did you add", "answered", "same"), ("make it 10 min", "careful", None)],
 "d084": [("and rows?", "answered", None), ("ok set it", "careful", None)],
 "d085": [("how heavy", "answered", "same"), ("ok", "chat", "same")],
 "d086": [("how many reps on rows right now", "answered", None), ("thanks", "chat", None)],
 "d087": [("how many exercises today", "answered", None), ("whats next", "answered", None), ("ok", "chat", None)],
 "d088": [("what weight is bench", "answered", None), ("ok", "chat", None)],
 "d089": [("whats next", "answered", None), ("skip curls", "review", None), ("thanks", "chat", None)],
 "d090": [("whats next", "answered", None), ("add a set to rows", "review", None), ("ok", "chat", None)],
 "d091": [("whats next", "answered", None), ("drop overhead press", "review", None), ("thanks", "chat", None)],
 "d092": [("whats next", "answered", None), ("cut curls", "review", None), ("ok", "chat", None)],
}
for _d in DIALOGUES: _d["turns"] += MORE.get(_d["id"], [])
