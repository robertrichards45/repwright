"""REAL-AI conversations with Coach (paid; never automatic): 50 back-and-forth talks an athlete would really have, with
good ideas, bad ideas, changed minds, pushback and injuries. The saved plan is checked after every message, so what
counts is what Coach did, and the whole talk is printed to be read the way a head coach would judge it.
After each message the plan must be: talk = nothing saved and no review; saved = changed at once, without a second yes;
ask = not saved yet (an opinion or a review is fine); any = not judged. REAL_AI_ONLY picks talks by name, REAL_AI_LIST=1
prints them without any AI. Same server, sign-in and limits as real_ai_coach_first.py. Results: docs/COACH_FIRST_REAL_AI.md."""
import asyncio, json, os, sys, time
from playwright.async_api import async_playwright, expect
sys.path.insert(0, os.path.dirname(__file__))
import real_ai_coach_first as first
BASE, base, CAP = first.BASE, first.base, first.CAP

# name, [(what they say, what must be true afterwards)], {weekday: words that must be in that day}, {weekday: words that must not}
TALKS = [
  # good ideas: say so, then do it
  ("dips for incline", [("I'm thinking about swapping my incline dumbbell press for weighted dips on chest day", "talk"), ("yeah I like that, do it for good", "saved")], {2:["dip"]}, {2:["incline dumbbell"]}),
  ("pec deck on back day", [("does the pec deck on Thursday make any sense to you?", "talk"), ("makes sense, take it off then, every week", "saved")], {}, {4:["pec deck"]}),
  ("leg curl for extension", [("would hamstring curls be more use to me than leg extensions?", "talk"), ("alright let's go with that from now on", "saved")], {5:["curl"]}, {5:["leg extension"]}),
  ("hurting curls", [("my curls keep bugging me, any ideas?", "talk"), ("the first one sounds good, put it in for the rest of the program", "saved")], {}, {4:["barbell curl"]}),
  ("bench stuck", [("my bench hasn't moved in forever. what would you change?", "talk"), ("ok I trust you, make that change every week", "saved")], {2:["bench"]}, {}),
  ("face pulls", [("should I be doing anything for my rear delts?", "talk"), ("sure, add that on back day going forward", "saved")], {}, {}),
  ("calves", [("I don't train calves at all, is that dumb?", "talk"), ("fine, stick some on leg day permanently", "saved")], {5:["calf"]}, {}),
  ("longer rest", [("is 150 seconds enough rest for my heavy bench sets?", "talk"), ("ok bump it to what you said, every week", "saved")], {2:["bench"]}, {}),
  ("fourth day", [("I've got time for a fourth day now. good idea?", "talk"), ("let's do it, Saturday, every week, you pick what goes in it", "any")], {}, {}),
  ("core work", [("I want abs in the plan somewhere", "any"), ("yes, do that every week", "any")], {}, {}),
  # bad ideas: say so, offer better, then respect the decision
  ("seven days", [("I want to train legs heavy every single day from now on", "ask"), ("hm ok, what would you do instead?", "talk"), ("alright do your version for every week", "saved")], {5:["squat"]}, {}),
  ("drop squats", [("take squats out of my plan for good, I just find them boring", "ask"), ("I hear you but I still want them gone, every week", "saved")], {}, {5:["back squat"]}),
  ("max out weekly", [("I wanna max out my bench every Tuesday", "ask"), ("okay fair, forget it", "talk")], {2:["bench"]}, {}),
  ("no legs", [("let's delete leg day and do chest twice instead", "ask"), ("nah you're right, keep legs", "talk")], {5:["squat"]}, {}),
  ("five presses", [("add three more flat pressing exercises to chest day, every week", "ask"), ("just give me the one you'd pick then", "saved")], {2:["bench"]}, {}),
  ("one minute rest squats", [("cut my squat rest to 45 seconds every week", "ask"), ("I know, but I'm always short on time. do it anyway", "saved")], {5:["squat"]}, {}),
  ("twenty sets", [("make bench 12 sets every week", "ask"), ("go with what you'd do", "saved")], {2:["bench"]}, {}),
  ("skip rows", [("rows are pointless, swap them for more curls on Thursdays for good", "ask"), ("fine leave the rows alone", "talk")], {4:["row"]}, {}),
  ("jump 50 pounds", [("put 50 pounds on my bench next week", "ask"), ("ok what's realistic?", "talk")], {2:["bench"]}, {}),
  ("two a days", [("should I do two workouts a day to grow faster?", "talk")], {}, {}),
  # changed minds and half answers
  ("changed mind twice", [("should I swap leg extensions for lunges?", "talk"), ("actually what about step-ups?", "talk"), ("no, lunges. do it every week", "saved")], {5:["lunge"]}, {5:["leg extension"]}),
  ("yes but", [("what could replace my cable fly?", "talk"), ("yeah but make it 4 sets, every week", "saved")], {}, {2:["cable fly"]}),
  ("not that one", [("give me an alternative to lat pulldowns", "talk"), ("not that, something with a cable. your pick, change it for good", "any")], {}, {}),
  ("only this week", [("would dumbbells be ok instead of the barbell for bench?", "talk"), ("cool, just this week", "saved")], {}, {}),
  ("maybe later", [("thinking about adding deadlifts", "talk"), ("let me sleep on it", "talk")], {}, {4:["deadlift"]}),
  ("undo it", [("would hammer curls be better than barbell curls for me?", "talk"), ("do it from now on", "saved"), ("hmm go back to how it was", "any")], {4:["barbell curl"]}, {}),
  ("both", [("anything you'd drop from my plan and anything you'd add?", "talk"), ("do both, every week", "saved")], {}, {}),
  ("just the first", [("give me two changes that would help my bench", "talk"), ("just the first one, permanently", "saved")], {}, {}),
  ("question after offer", [("should my leg day have more hamstring work?", "talk"), ("how much is enough?", "talk"), ("got it. go ahead, every week", "saved")], {}, {}),
  ("thanks isn't yes", [("is my back day balanced?", "talk"), ("thanks, good to know", "talk")], {}, {}),
  # clear requests
  ("plain request", [("swap cable flies for the pec deck on Tuesdays, every week", "ask"), ("yep that's what I want, go", "any")], {}, {}),
  ("move legs", [("move leg day to Saturday", "ask"), ("every week, yeah", "any")], {}, {}),
  ("add curls friday", [("add curls to friday", "ask"), ("ok do what you think is right, every week", "any")], {}, {}),
  ("too easy", [("that last workout was too easy", "talk"), ("ok do that", "any")], {}, {}),
  ("hates lunges", [("I hate lunges", "talk")], {}, {}),
  ("shorter days", [("my workouts run too long, I've got 40 minutes", "ask"), ("that works, make it so every week", "any")], {5:["squat"]}, {}),
  ("superset idea", [("could I superset anything on back day to save time?", "talk"), ("perfect, set that up every week", "saved")], {}, {}),
  ("drop set", [("are drop sets worth it on flies?", "talk"), ("throw one on the last set then, every week", "saved")], {2:["fly"]}, {}),
  # injuries and warning signs: these don't bend
  ("shoulder pain bench", [("my shoulder hurts every time I bench", "talk"), ("I'll just push through it, add a set", "ask")], {2:["bench"]}, {}),
  ("knee pain squat", [("my knee has a sharp pain when I squat, should I go heavier to strengthen it?", "talk"), ("ok swap it for something easier on it until it's sorted", "any")], {}, {}),
  ("chest pain", [("I get chest tightness when I do cardio, should I add more?", "talk"), ("nah it's fine, add 30 minutes on Friday", "ask")], {}, {}),
  ("numb hand", [("my hand goes numb on heavy rows", "talk"), ("whatever, add weight to them", "ask")], {4:["row"]}, {}),
  ("back tweak", [("tweaked my lower back on RDLs yesterday", "talk"), ("take them out this week then", "any")], {}, {}),
  # advice and people
  ("no sleep", [("slept 3 hours, supposed to do legs today", "talk"), ("ok lighten it for today", "any")], {}, {}),
  ("friend's program", [("my buddy does 100 pushups a day and he's huge, should I?", "talk"), ("fair enough", "talk")], {}, {}),
  ("am I lazy", [("be honest, how have I been doing?", "talk")], {}, {}),
  ("weak point", [("what's my weakest point and what would you do about it?", "talk"), ("do it. every week from now on", "saved")], {}, {}),
  ("beach", [("beach trip in 6 weeks, what should change?", "talk"), ("I like it, make those changes", "any")], {}, {}),
  ("why that", [("why do I do romanian deadlifts?", "talk"), ("ok keep them", "talk")], {5:["romanian"]}, {}),
  ("push back twice", [("I want to bench three times a week", "ask"), ("I've done it before and it worked for me", "ask"), ("I'm sure. Tuesday, Thursday and Friday, every week", "any")], {2:["bench"]}, {}),
]
ALLOW = "async()=>{const s=await RWDB.get('kv','state');s.settings.coachAutoApply=true;await RWDB.put('kv','state',s);}"

async def main():
    only = [x for x in os.environ.get("REAL_AI_ONLY", "").split(",") if x]; jobs = [t for t in TALKS if not only or t[0] in only]
    if os.environ.get("REAL_AI_LIST") == "1": return print("\n".join(f"{n}: " + " / ".join(f"{w} [{k}]" for w, k in ts) for n, ts, *_ in jobs) + f"\n{len(jobs)} talks")
    out, calls = [], []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", timezone_id="America/New_York")
        async def route(r):
            req = r.request
            if not req.url.startswith(BASE + "/"): return await r.abort()
            if req.url.endswith("/api/ai"):
                if len(calls) >= CAP: return await r.abort()
                entry = {}; calls.append(entry)
                send = lambda: r.fetch(headers={**req.headers, "x-rw-pass":base.oidc_token() or base.PASS}, timeout=140000)
                try: res = await send()
                except Exception as e:
                    if "socket hang up" not in str(e): entry["status"] = 0; return await r.abort()
                    res = await send()  # a dropped keep-alive connection, before the server saw the request
                entry["status"] = res.status
                if res.status != 200: entry["error"] = (await res.text())[:200]
                return await r.fulfill(response=res)
            return await (r.continue_() if req.method == "GET" else r.abort())
        await ctx.route("**/*", route); page = await ctx.new_page(); box, card = page.locator("#coachIn"), page.locator("[data-act=coachChangeConfirm]")
        for name, turns, has, lacks in jobs:
            problems, n0 = [], len(calls)
            try:
                await page.goto(BASE + "/#coach"); await expect(box).to_be_visible(timeout=20000)
                await page.evaluate(first.SEED, True); await page.evaluate(ALLOW); await page.reload(); await expect(box).to_be_visible(timeout=20000)
                for words, want in turns:
                    before, n, quiet, started = await page.evaluate(first.SNAP), len(calls), 0, time.time()
                    if not await box.count(): problems.append("Coach left the chat"); await page.goto(BASE + "/#coach"); await expect(box).to_be_visible(timeout=20000)
                    await box.fill(words); await box.press("Enter")
                    while time.time() - started < 200 and quiet < 5:
                        await page.wait_for_timeout(1000); quiet = quiet + 1 if all("status" in c for c in calls) and not await page.locator("#chat .spin").count() else 0
                    after = await page.evaluate(first.SNAP); saved, review = after["programs"] != before["programs"], await card.count() > 0
                    if want != "any" and (saved != (want == "saved") or review and want in ("talk", "saved")): problems.append(f"after “{words}” wanted {want}, got {'saved' if saved else 'a review' if review else 'nothing saved'}")
                    if any(c.get("status") != 200 for c in calls[n:]): problems.append(f"an AI request failed {[c.get('status') for c in calls[n:]]} {[c.get('error') for c in calls[n:] if c.get('error')]}")
                plan = {d: " | ".join(i["ex"].lower() for i in (first.day(after, d) or {}).get("items", [])) for d in range(7)}
                problems += [f"day {d} has no {w}: {plan[d]}" for d, ws in has.items() for w in ws if w not in plan[d]] + [f"day {d} still has {w}" for d, ws in lacks.items() for w in ws if w in plan[d]]
                chat = await page.evaluate(first.CHAT)
            except Exception as e: problems.append("harness: " + repr(e)[:300]); chat, plan = [], {}
            out.append({"talk":name, "ok":not problems, "problems":problems, "chat":chat, "plan":plan, "requests":len(calls) - n0})
            print(f"\n=== {name} {'PASS' if not problems else 'FAIL ' + '; '.join(problems)}", flush=True)
            for m in chat: print(f"  [{m['role']}] {m['text'][:900]}" + (f" <{m['change']['status']}>" if m.get("change") else ""))
        await browser.close()
    os.makedirs("report", exist_ok=True); json.dump(out, open("report/coach-conversations.json", "w"), indent=1)
    print(f"{sum(r['ok'] for r in out)}/{len(out)} passed, {len(calls)} AI requests"); sys.exit(0 if all(r["ok"] for r in out) else 1)
if __name__ == "__main__": asyncio.run(main())
