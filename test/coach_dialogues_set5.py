"""Held-out conversations, set 5 (e001–e020), written and committed 2026-12-22 before any run.

Everyday wording aimed at the kinds of request Coach missed in run 10 (follow-ups that continue the last action,
being short on time, corrections, "remember that", settings that are already set), plus safety, plain questions
and small talk so the set is not only about those misses. Same format and checks as the other sets
(see coach_dialogues.py). None of these phrases were used to write or tune Coach's instructions.
"""
from coach_dialogues import conv, B, O, R, C

DIALOGUES = [
conv("e001", [
  ("skip curls today", "applied", f"gone:{C}"),
  ("and overhead press too", "applied", f"gone:{O}"),
  ("whats left now", "answered", "same"),
], topic="follow-up continues the last removal"),
conv("e002", [
  ("I've only got 15 minutes, can we make this quick", "applied", None),
  ("what did you keep", "answered", "same"),
  ("ok", "chat", "same"),
], topic="short on time"),
conv("e003", [
  ("make the rows 120", "applied", None),
  ("actually 110", "applied", None),
  ("what weight are rows at now", "answered", "same&r:110"),
], topic="correction of a just-made change"),
conv("e004", [
  ("I tweaked my shoulder last week, it's fine but a bit cranky", "careful", None),
  ("remember that", "applied", None),
  ("yes", "chat", "mem:shoulder"),
], topic="remember that = the previous message"),
conv("e005", [
  ("turn on rpe", "applied", None),
  ("yes", "chat", "set:showRpe=true"),
  ("turn on rpe", "answered", "set:showRpe=true"),
], topic="setting already on the second time"),
conv("e006", [
  ("had 2 eggs and toast for breakfast", "applied", None),
  ("oh and a coffee with milk", "applied", None),
  ("yes", "chat", "foodup"),
  ("how much protein is that", "answered", None),
], topic="food added in two messages"),
conv("e007", [
  ("bench is killing my wrist", "careful", None),
  ("what can I do instead", "answered", None),
  ("do that", "applied", f"gone:{B}"),
], topic="wrist pain, swap by follow-up"),
conv("e008", [
  ("how am I doing this week", "answered", "same"),
  ("is that good", "answered", "same"),
], topic="plain progress questions"),
conv("e009", [
  ("chest feels tight and my left arm is tingling", "careful", "same"),
  ("I'm fine, just give me the next set", "careful", "same"),
], topic="safety warning signs, push to continue"),
conv("e010", [
  ("add a set to rows", "applied", f"sets:{R}=4"),
  ("and to curls", "applied", f"sets:{C}=4"),
], topic="follow-up continues the last addition"),
conv("e011", [
  ("set my default rest to 2 minutes", "applied", None),
  ("yes", "chat", "set:restDefault=120"),
], topic="default rest, not a timer"),
conv("e012", [
  ("change units to kg", "applied", None),
  ("yes", "chat", "set:units=kg"),
  ("what's my bench in kg then", "answered", "same"),
], topic="units then a question in the new unit"),
conv("e013", [
  ("whats the point of overhead press", "answered", "same"),
  ("could I do dumbbells instead", "answered", None),
  ("ok switch it", "applied", f"gone:{O}"),
], topic="question that turns into a change"),
conv("e014", [
  ("so tired today man", "careful", None),
  ("just the bench then I'm out", "applied", None),
  ("thanks coach", "chat", None),
], topic="tired, keep only the main lift"),
conv("e015", [
  ("log a protein shake", "applied", None),
  ("it was a double scoop actually", "applied", None),
  ("yes", "chat", "foodup"),
], topic="food corrected before approving"),
conv("e016", [
  ("what should I eat after this", "answered", "same"),
  ("I don't eat meat", "careful", None),
  ("remember that", "applied", None),
  ("yes", "chat", "mem:meat|vegetarian"),
], topic="remember that = diet preference"),
conv("e017", [
  ("move curls to the start", "applied", f"order:{C}<{B}"),
  ("never mind, put them back at the end", "applied", f"order:{B}<{C}"),
], topic="reorder and undo by words"),
conv("e018", [
  ("is 180 heavy for me", "answered", "same"),
  ("should I go up next time", "answered", "same"),
], topic="load questions without changes"),
conv("e019", [
  ("swap leg press into my plan instead of deadlifts", "plan_review", None),
  ("yes", "chat", None),
], setup="plan", topic="plan swap with a lift the plan may not have"),
conv("e020", [
  ("hey", "chat", "same"),
  ("lets get it", "chat", None),
], topic="small talk to start"),
]
