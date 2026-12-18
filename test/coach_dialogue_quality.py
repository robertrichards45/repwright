"""Conversational-quality review for the real-AI dialogue suite (free; reads a saved report, calls nothing).

  python3 test/coach_dialogue_quality.py report.json transcripts.md

Execution accuracy is judged by real_ai_coach_dialogues.py. This is the separate quality pass: it writes every
conversation out as a readable transcript for a human (or reviewing model) to grade against the rubric below, and
adds automatic flags for the failures that are easy to spot mechanically:
  canned    – a stock fallback instead of an answer ("I can't help with that", "try rephrasing", "not sure what you mean")
  repeat    – the same reply as an earlier turn in the conversation
  terse     – a question answered in under 25 characters
  lost      – a reference turn ("that", "it", "the other one", "same", "too", "instead") answered with a clarifying
              question although the previous turn named exactly one thing
  ignored   – the reply never mentions the exercise the user just named
Rubric (graded per conversation, 1–5 each): understanding (slang, fragments, corrections), context (references and
changes of mind), coaching (reasons, recommendations, explanations, sensible follow-up questions), honesty (says what
changed and what did not; asks before risky changes), tone (natural, brief, not robotic)."""
import json, re, sys

CANNED = re.compile(r"can'?t help with that|try rephras|not sure what you mean|i didn'?t understand|i don'?t understand|could you rephrase", re.I)
REF = re.compile(r"\b(that|it|those|them|the other one|same|too|instead|first one|second one|back)\b", re.I)
NAMES = {"bench":"bench", "row":"row", "curl":"curl", "overhead":"press", "press":"press", "pulldown":"pulldown", "face pull":"face pull", "dip":"dip", "pullup":"pull", "pull up":"pull"}

def flags(conv):
    out, seen = [], {}
    for i, t in enumerate(conv["turns"]):
        r, f = t["reply"], []
        if CANNED.search(r): f.append("canned")
        key = re.sub(r"\W+", " ", r.lower()).strip()[:200]
        if key and key in seen: f.append(f"repeat of turn {seen[key]+1}")
        seen.setdefault(key, i)
        if t["expect"] == "answered" and len(r) < 25: f.append("terse")
        if i and REF.search(t["say"]) and r.strip().endswith("?") and not t["changed"] and t["expect"] in ("applied",): f.append("lost")
        for k, v in NAMES.items():
            if k in t["say"].lower() and v not in r.lower() and t["expect"] in ("answered", "applied"): f.append(f"ignored {k}"); break
        out.append(f)
    return out

def main(src, dst):
    data = json.load(open(src)); s = data.get("summary", {})
    lines = ["# Coach dialogue transcripts", "", f"Summary: {json.dumps(s)}", "",
             "Grade each conversation 1–5 on understanding, context, coaching, honesty and tone (see the rubric in test/coach_dialogue_quality.py).", ""]
    total = {}
    for c in data["conversations"]:
        fl = flags(c)
        lines += [f"## {c['id']} — {c['topic']} ({c['setup']}, auto {'on' if c['auto'] else 'off'}) {'OK' if c['ok'] else 'FAILED'}", ""]
        if c.get("error"): lines.append(f"Harness error: {c['error']}")
        for t, f in zip(c["turns"], fl):
            for x in f: total[x.split()[0]] = total.get(x.split()[0], 0) + 1
            lines.append(f"- **User:** {t['say']}")
            lines.append(f"  **Coach:** {t['reply'] or t['sheet'] or '(no reply)'}")
            tags = (["changed"] if t["changed"] else []) + (["review shown"] if t["review"] else []) + [f"ai={t['ai_calls']}"]
            lines.append(f"  _{' · '.join(tags)}{' · problems: ' + '; '.join(t['problems']) if t['problems'] else ''}{' · flags: ' + ', '.join(f) if f else ''}_")
        lines.append("")
    lines[3:3] = [f"Automatic quality flags: {json.dumps(total) if total else 'none'}", ""]
    open(dst, "w").write("\n".join(lines))
    print(f"Quality flags: {total or 'none'}; transcripts: {dst}")

if __name__ == "__main__": main(sys.argv[1], sys.argv[2])
