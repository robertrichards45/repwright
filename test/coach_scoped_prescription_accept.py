"""Universal editing: asking Coach to change one exercise's sets, reps, weight or rest for one day or week ("make
lateral raises 4x10 on tomorrow's workout", "change the rest on lateral raises to 90 seconds this week") changes only
those workouts, asks which weeks for a bare weekday (and next workout or every one when no day is said, also for "increase bench by 5 lb" (or "lower squats by 10% every week"), "add 2 reps to bench", "add 2 sets to bench" and "my squat should be 3x5 at 235"; "add another training day on Saturday" asks which workout to repeat; "increase all my weights by 5 lb" asks which weeks; "make lateral raises the first exercise every week" reorders; "put lunges first on my leg day" and "swap lunges for goblet squats on my leg day" find the Lower day; so do "make lunges 3x8 on my leg day" and "add a set to squats on my leg day"; "add 2 sets of lunges on Friday" asks next one or every one; "drop my leg day every week" finds the Lower day; "replace lunges with goblet squats on Fridays" swaps that weekday in every week; "rename Upper A to Push Day" renames the planned day and "rename lunges to reverse lunges in my plan" (or "change lunges to reverse lunges every week") swaps the lift; "I want to train <two weekdays>" moves both workouts there from next week and "move all my workouts one day later" shifts them; "make <weekday> my rest day" says whether that day is free; "add a deload every 2nd week" lightens weeks 2 and 4; "do 4 sets of 8 on bench every week" goes straight to review), saves only through the review card, and can be undone. Synthetic
plan, no AI consent, all non-loopback traffic blocked."""
import asyncio, json, os, re, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const dow = new Date().getDay(), next = (dow + 1) % 7;
  await RWDB.put('programs','pa',{id:'pa', name:'List plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[
    {dow, name:'Upper A', items:[{exId:'barbell-bench-press', ex:'Barbell bench press', kind:'main', sets:3, reps:'8', load:'185 lb', rest:120},
      {exId:'dumbbell-lateral-raise', ex:'Dumbbell lateral raise', kind:'acc', sets:3, reps:'12', load:'', rest:60}]},
    {dow:next, name:'Lower A', items:[{exId:'back-squat', ex:'Back squat', kind:'main', sets:3, reps:'5', load:'225 lb', rest:180},
      {exId:'dumbbell-walking-lunge', ex:'Dumbbell walking lunge', kind:'acc', sets:3, reps:'10', load:'', rest:90},
      {exId:'dumbbell-lateral-raise', ex:'Dumbbell lateral raise', kind:'acc', sets:3, reps:'12', load:'', rest:60}]}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'pa', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  Object.assign(st.settings, {coachAutoApply:false, units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st); }"""
BLOCKS = "async () => JSON.stringify((await RWDB.get('programs','pa')).blocks)"
# [weeks, dow, [exIds]] for every planned day
DAYS = """async () => (await RWDB.get('programs','pa')).blocks.flatMap(b => b.days.map(d => [b.weeks, d.dow, d.items.map(i => i.exId)]))"""
ITEMS = """async (id) => (await RWDB.get('programs','pa')).blocks.flatMap(b => b.days.flatMap(d => d.items.filter(i => i.exId === id).map(i => [b.weeks, d.dow, i.sets, i.reps, i.rest])))"""
ITEM = """async (id) => (await RWDB.get('programs','pa')).blocks.flatMap(b => b.days.flatMap(d => d.items)).find(i => i.exId === id) || null"""
DOWL = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"]

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True, service_workers="block")
        blocked = []
        async def loopback(r):
            if not r.request.url.startswith(BASE + "/"):
                blocked.append(r.request.url); return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True, "ai":False, "passcode":False})
            return await r.continue_()
        await ctx.route("**/*", loopback)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today")
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.reload()
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        original = await page.evaluate(BLOCKS)
        today = await page.evaluate("new Date().getDay()")
        nxt = (today + 1) % 7
        await page.goto(BASE + "/#coach")
        field = page.locator("#coachIn")
        answers = page.locator("#chat .msg.a")
        async def say(text):
            # Let any reply still arriving (a confirmation's "saved" message) land first, so nth(i) is this reply.
            i = await answers.count()
            for _ in range(20):
                await page.wait_for_timeout(150)
                n = await answers.count()
                if n == i: break
                i = n
            await field.fill(text); await field.press("Enter")
            await expect(answers.nth(i)).to_be_visible()
            return answers.nth(i)
        async def restored():
            await page.wait_for_function("async (o) => JSON.stringify((await RWDB.get('programs','pa')).blocks) === o", arg=original)

        # The next occurrence of this lift is distinct from every occurrence
        # and from the next workout when it does not contain the requested lift.
        history=await page.evaluate("()=>RWDB.all('sessions')")
        denied=await say("Change lateral raises to 15 pounds total next time")
        await expect(denied).to_contain_text("records Dumbbell lateral raise per hand",ignore_case=True)
        check(await page.evaluate(BLOCKS)==original,"mismatched load convention saves nothing")
        card=await say("Change lateral raises to 15 pounds per hand next occurrence")
        await expect(card).to_contain_text("15 lb per hand")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS)==original,"next-occurrence review does not save before approval")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        weights=await page.evaluate("""async()=> (await RWDB.get('programs','pa')).blocks.flatMap(
            b=>b.days.flatMap(d=>d.items.filter(i=>i.exId==='dumbbell-lateral-raise').map(i=>[b.weeks,d.dow,i.load])))""")
        changed=[row for row in weights if row[2]=="15 lb"]
        check(len(changed)==1 and changed[0][1]==today and len(changed[0][0])==1,"only the next lateral raise changes")
        check(await page.evaluate("()=>RWDB.all('sessions')")==history,"prior workout records are unchanged")
        await say("undo that")
        await restored()

        # Tomorrow only: sets and reps
        card = await say("Make lateral raises 4x10 on tomorrow's workout")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "nothing saves before Save")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        rows = await page.evaluate(ITEMS, "dumbbell-lateral-raise")
        changed = [x for x in rows if x[2] == 4]
        check(len(changed) == 1 and changed[0][1] == nxt and changed[0][3] == "10" and len(changed[0][0]) == 1, f"only tomorrow's lateral raises changed {rows}")
        check(all(x[2] == 3 and x[3] == "12" for x in rows if x not in changed), "every other lateral raise kept 3×12")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored tomorrow's numbers")

        # This week only: rest
        card = await say("Change the rest on lateral raises to 90 seconds this week")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        rows = await page.evaluate(ITEMS, "dumbbell-lateral-raise")
        check(all((x[4] == 90) == (x[0] == [1]) for x in rows) and any(x[4] == 90 for x in rows), f"rest changed in week 1 only {rows}")
        r = await say("take that back")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "“take that back” restored the rest")

        # A bare weekday asks, then changes every one of that weekday
        r = await say(f"Make lunges 3x8 on {DOWL[nxt]}")
        await expect(r).to_contain_text(f"every {DOWL[nxt]}")
        await r.locator('[data-act="coachChoice"]', has_text=f"Every {DOWL[nxt]}").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        rows = await page.evaluate(ITEMS, "dumbbell-walking-lunge")
        check(any(4 in x[0] and x[3] == "8" for x in rows), f"later weeks have 3×8 lunges {rows}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the lunges")

        # The weekday said before the lift ("Friday's lunges") asks the same question, and "next only" changes one workout
        r = await say(f"Make {DOWL[nxt]}'s lunges 3x8")
        await expect(r).to_contain_text(f"every {DOWL[nxt]}")
        check(await page.evaluate(BLOCKS) == original, "the weekday question saves nothing")
        await r.locator('[data-act="coachChoice"]', has_text=f"Next {DOWL[nxt]} only").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        rows = await page.evaluate(ITEMS, "dumbbell-walking-lunge")
        changed = [x for x in rows if x[3] == "8"]
        check(len(changed) == 1 and changed[0][1] == nxt and len(changed[0][0]) == 1, f"only next {DOWL[nxt]}'s lunges changed {rows}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the possessive-day lunges")

        # A weight after "at" with no unit is in the person's own units
        r = await say(f"Make squats 3x5 at 235 on {DOWL[nxt]}")
        await expect(r).to_contain_text(f"every {DOWL[nxt]}")
        await r.locator('[data-act="coachChoice"]', has_text=f"Next {DOWL[nxt]} only").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        squat_loads = await page.evaluate("""async () => (await RWDB.get('programs','pa')).blocks.flatMap(b => b.days.flatMap(d => d.items.filter(i => i.exId === 'back-squat').map(i => i.load)))""")
        check(squat_loads.count("235 lb") == 1, f"only the next back squat is 235 lb {squat_loads}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the unitless squat weight")

        # "Take a set off lunges from now on" removes the last planned set, like "remove the last set of lunges"
        card = await say("Take a set off lunges from now on")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the set removal saves nothing before Save")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        rows = await page.evaluate(ITEMS, "dumbbell-walking-lunge")
        check(all(x[2] == 2 for x in rows if 4 in x[0]), f"later lunges have 2 sets {rows}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the lunge sets")

        # Out-of-range numbers change nothing
        r = await say("Make barbell bench press 12 sets this week")
        await expect(r).to_contain_text("1 to 10 sets")
        check(await page.evaluate(BLOCKS) == original, "12 sets changes nothing")

        # No day and no "from now on": Coach asks whether it's the next workout or every one
        r = await say("Make lateral raises 4x10")
        await expect(r).to_contain_text("next workout only")
        check(await page.evaluate(BLOCKS) == original, "asking saves nothing")
        await r.locator('[data-act="coachChoice"]', has_text="Next workout only").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        rows = await page.evaluate(ITEMS, "dumbbell-lateral-raise")
        changed = [x for x in rows if x[2] == 4]
        check(len(changed) == 1 and changed[0][3] == "10" and len(changed[0][0]) == 1, f"only the next lateral raises changed {rows}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the next lateral raises")

        r = await say("make lunges 3x8")
        await expect(r).to_contain_text("every workout from now on")
        await r.locator('[data-act="coachChoice"]', has_text="Every workout from now on").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the review saves nothing before Save")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await page.wait_for_function("async () => (await RWDB.get('programs','pa')).blocks.some(b => b.weeks.includes(4) && b.days.some(d => d.items.some(i => i.exId === 'dumbbell-walking-lunge' && i.reps === '8')))")
        rows = await page.evaluate(ITEMS, "dumbbell-walking-lunge")
        check(all(x[2] == 3 and x[3] == "8" for x in rows if 4 in x[0]), f"later lunges are 3×8 {rows}")
        check(all(x[2] == 3 and x[3] == "5" for x in await page.evaluate(ITEMS, "back-squat")), "squats keep 3×5")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored every lunge")

        # The lift named in the question is the one changed, even when another squat comes first in the plan
        await page.evaluate("""async () => { const p = await RWDB.get('programs','pa');
          for (const b of p.blocks) for (const d of b.days) if (d.items.some(i => i.exId === 'back-squat'))
            d.items.unshift({exId:'hack-squat-machine', ex:'Hack squat (machine)', kind:'acc', sets:3, reps:'10', load:'', rest:90});
          await RWDB.put('programs','pa',p); }""")
        # The app reads the saved plan at launch, so reload it with the hack squat in place.
        await page.reload()
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await expect(field).to_be_visible()
        original = await page.evaluate(BLOCKS)
        r = await say("Make squats 5x5")
        await expect(r).to_contain_text("Back squat")
        await r.locator('[data-act="coachChoice"]', has_text="Next workout only").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        squats = await page.evaluate(ITEMS, "back-squat")
        check(len([x for x in squats if x[2] == 5 and x[3] == "5"]) == 1, f"one back squat is 5×5 {squats}")
        check(all(x[2] == 3 and x[3] == "10" for x in await page.evaluate(ITEMS, "hack-squat-machine")), "the hack squat is unchanged")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the back squat")

        # A weight said as a change ("increase bench by 5 lb") starts from the planned weight
        LOADS = """async (id) => (await RWDB.get('programs','pa')).blocks.flatMap(b => b.days.flatMap(d => d.items.filter(i => i.exId === id).map(i => [b.weeks, d.dow, i.load])))"""
        r = await say("Increase bench by 5 pounds")
        await expect(r).to_contain_text("planned at 185 lb")
        await expect(r).to_contain_text("190 lb")
        check(await page.evaluate(BLOCKS) == original, "the relative-weight question saves nothing")
        await r.locator('[data-act="coachChoice"]', has_text="Every workout from now on").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await page.wait_for_function("async () => (await RWDB.get('programs','pa')).blocks.some(b => b.weeks.includes(4) && b.days.some(d => d.items.some(i => i.exId === 'barbell-bench-press' && i.load === '190 lb')))")
        bench = await page.evaluate(LOADS, "barbell-bench-press")
        check(all(x[2] == "190 lb" for x in bench if 4 in x[0]), f"later bench is 190 lb {bench}")
        check(all(x[2] == "225 lb" for x in await page.evaluate(LOADS, "back-squat")), "squats keep 225 lb")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the bench weight")

        card = await say("add 10 lb to my squat next time")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await expect(card).to_contain_text("235 lb")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        squats = await page.evaluate(LOADS, "back-squat")
        check(len([x for x in squats if x[2] == "235 lb"]) == 1 and all(x[2] in ("225 lb", "235 lb") for x in squats), f"only the next back squat is 235 lb {squats}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the next squat weight")

        # Reps said as a change ("add 2 reps to bench") start from the planned reps
        r = await say("Add 2 reps to bench")
        await expect(r).to_contain_text("planned for 8 reps")
        await expect(r).to_contain_text("10 reps")
        check(await page.evaluate(BLOCKS) == original, "the relative-reps question saves nothing")
        await r.locator('[data-act="coachChoice"]', has_text="Every workout from now on").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await page.wait_for_function("async () => (await RWDB.get('programs','pa')).blocks.some(b => b.weeks.includes(4) && b.days.some(d => d.items.some(i => i.exId === 'barbell-bench-press' && i.reps === '10')))")
        bench = await page.evaluate(ITEMS, "barbell-bench-press")
        check(all(x[2] == 3 and x[3] == "10" for x in bench if 4 in x[0]), f"later bench is 3x10 {bench}")
        check(all(x[2] == "185 lb" for x in await page.evaluate(LOADS, "barbell-bench-press")), "bench keeps 185 lb")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the bench reps")

        card = await say("take a rep off squats next time")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        squats = await page.evaluate(ITEMS, "back-squat")
        check(len([x for x in squats if x[3] == "4"]) == 1 and all(x[3] in ("4", "5") for x in squats), f"only the next back squat is 4 reps {squats}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the next squat reps")

        # Sets said as a change ("add 2 sets to bench") start from the planned sets
        r = await say("Add 2 sets to bench")
        await expect(r).to_contain_text("planned for 3 sets")
        await expect(r).to_contain_text("5 sets")
        check(await page.evaluate(BLOCKS) == original, "the relative-sets question saves nothing")
        await r.locator('[data-act="coachChoice"]', has_text="Every workout from now on").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        bench = await page.evaluate(ITEMS, "barbell-bench-press")
        check(all(x[2] == 5 and x[3] == "8" for x in bench if 4 in x[0]), f"later bench is 5x8 {bench}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the bench sets")

        # "Every week" on a single-set removal means every workout
        card = await say("take one set off of squats every week")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the plan-wide review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        squats = await page.evaluate(ITEMS, "back-squat")
        check(all(x[2] == 2 for x in squats if 4 in x[0]), f"later back squat is 2 sets {squats}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the squat sets")

        # "Every Friday" on a single-set change means that weekday in every week, not only the next one.
        # The plan's days follow today's date, so use the weekday the back squat is planned on.
        squat_day = DOWL[(await page.evaluate(ITEMS, "back-squat"))[0][1]]
        card = await say(f"add a set to squats every {squat_day}")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await expect(card).to_contain_text(f"{squat_day} in this program")
        check(await page.evaluate(BLOCKS) == original, "the every-weekday review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        squats = await page.evaluate(ITEMS, "back-squat")
        check(all(x[2] == 4 for x in squats if 4 in x[0]), f"every later {squat_day} back squat is 4 sets {squats}")
        check(all(x[2] == 3 for x in await page.evaluate(ITEMS, "hack-squat-machine")), "the hack squat keeps 3 sets")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the weekday squat sets")
        r = await say(f"add a set to bench every {squat_day}")
        await expect(r).to_contain_text(f"None of your {squat_day} workouts include")
        check(await page.evaluate(BLOCKS) == original, "a weekday without the lift saves nothing")

        # A change said as a difference ("add 2 reps to squats every Saturday") changes that weekday in every week
        card = await say(f"add 2 reps to squats every {squat_day}")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await expect(card).to_contain_text(f"{squat_day} in this program")
        check(await page.evaluate(BLOCKS) == original, "the weekday reps review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        squats = await page.evaluate(ITEMS, "back-squat")
        check(all(x[2] == 3 and x[3] == "7" for x in squats if 4 in x[0]), f"every later {squat_day} back squat is 3x7 {squats}")
        check(all(x[3] == "10" for x in await page.evaluate(ITEMS, "hack-squat-machine")), "the hack squat keeps 10 reps")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the weekday squat reps")
        r = await say(f"add 2 sets to bench every {squat_day}")
        await expect(r).to_contain_text(f"None of your {squat_day} workouts include")
        check(await page.evaluate(BLOCKS) == original, "a weekday difference without the lift saves nothing")

        # "Remove the last set of squats on Saturday" is an instruction about the plan: "the last set" is not "last Saturday".
        card = await say(f"remove the last set of squats on {squat_day}")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the next-weekday set review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        squats = await page.evaluate(ITEMS, "back-squat")
        changed = [x for x in squats if x[2] == 2]
        check(len(changed) == 1 and len(changed[0][0]) == 1 and all(x[2] == 3 for x in squats if x not in changed), f"only the next {squat_day} back squat lost a set {squats}")
        check(all(x[2] == 3 for x in await page.evaluate(ITEMS, "hack-squat-machine")), "the hack squat keeps 3 sets")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the next-weekday squat sets")

        # "Add another training day on <free day>" asks which workout to repeat there, then copies it through the day review.
        free = DOWL[(today + 3) % 7]
        r = await say(f"add another training day on {free}")
        await expect(r).to_contain_text(f"Which workout should I repeat on {free}")
        check(await page.evaluate(BLOCKS) == original, "the which-workout question saves nothing")
        await r.locator('[data-act="coachChoice"]', has_text="Upper A").click()
        await expect(answers.last).to_contain_text("every week")
        await answers.last.locator('[data-act="coachChoice"]', has_text="Every week").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the new-day review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        check(any(4 in d[0] and d[1] == (today + 3) % 7 and "barbell-bench-press" in d[2] for d in days), f"later weeks have Upper A on {free} {days}")
        check(any(4 in d[0] and d[1] == today and "barbell-bench-press" in d[2] for d in days), f"Upper A stays on {DOWL[today]} {days}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo removed the new training day")
        r = await say(f"add another training day on {DOWL[today]}")
        await expect(r).to_contain_text(f"{DOWL[today]} already has Upper A")
        check(await page.evaluate(BLOCKS) == original, "a day that already has a workout saves nothing")

        # "Increase all my weights by 5 lb" asks which weeks, then moves every planned weight through one review
        WEEK4_LOADS = "async () => (await RWDB.get('programs','pa')).blocks.filter(b => b.weeks.includes(4)).flatMap(b => b.days.flatMap(d => d.items.map(i => [i.exId, i.load])))"
        r = await say("increase all my weights by 5 lb")
        await expect(r).to_contain_text("this week only, or every week")
        check(await page.evaluate(BLOCKS) == original, "the which-weeks question saves nothing")
        await r.locator('[data-act="coachChoice"]', has_text="Every week").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the all-weights review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        loads = dict(await page.evaluate(WEEK4_LOADS))
        check(loads.get("barbell-bench-press") == "190 lb" and loads.get("back-squat") == "230 lb", f"every planned weight is 5 lb heavier {loads}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put every weight back")

        # "Add 2 sets of lunges on Friday" asks next one or every one, as a bare weekday does, then changes only the next one
        r = await say(f"add 2 sets of lunges on {squat_day}")
        await expect(r).to_contain_text(f"every {squat_day}")
        check(await page.evaluate(BLOCKS) == original, "the weekday question saves nothing")
        await r.locator('[data-act="coachChoice"]', has_text=f"Next {squat_day} only").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the one-day review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        rows = await page.evaluate(ITEMS, "dumbbell-walking-lunge")
        changed = [x for x in rows if x[2] == 5]
        check(len(changed) == 1 and changed[0][1] == DOWL.index(squat_day) and len(changed[0][0]) == 1, f"only the next {squat_day} lunges have 5 sets {rows}")
        check(all(x[2] == 3 for x in rows if x not in changed), "every other lunge kept 3 sets")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put the lunge sets back")

        # "Make lateral raises the first exercise every week" reorders every day that has them
        card = await say("make lateral raises the first exercise every week")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the first-exercise review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        check(all(d[2][0] == "dumbbell-lateral-raise" for d in days if 4 in d[0] and "dumbbell-lateral-raise" in d[2]), f"later weeks start with lateral raises {days}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put the order back")

        # "Put lunges first on my leg day" finds the Lower day by what it trains and reorders it in every week
        card = await say("put lunges first on my leg day")
        await expect(card).to_contain_text(f"Every {squat_day} in this program")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the leg-day order review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        check(all(d[2][0] == "dumbbell-walking-lunge" for d in days if 4 in d[0] and d[1] == DOWL.index(squat_day)), f"later leg days start with lunges {days}")
        check(all(d[2][0] != "dumbbell-walking-lunge" for d in days if d[1] != DOWL.index(squat_day)), f"other days keep their order {days}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put the leg-day order back")

        # "Swap lunges for goblet squats on my leg day" swaps that lift on the Lower day in every week
        card = await say("swap lunges for goblet squats on my leg day")
        await expect(card).to_contain_text(f"Every {squat_day} in this program")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the leg-day swap review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        check(any(4 in d[0] and d[1] == DOWL.index(squat_day) and any("goblet" in x for x in d[2]) and "dumbbell-walking-lunge" not in d[2] for d in days), f"later leg days have goblet squats instead of lunges {days}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put the leg-day lunges back")

        # The saved chat keeps the latest 200 messages, so start a new chat here to keep every answer countable.
        await page.locator("[data-act=clearChat]").click()
        await expect(answers).to_have_count(0)
        # "Make lunges 3x8 on my leg day" and "add a set to squats on my leg day" change the Lower day in every week
        sq_dow = DOWL.index(squat_day)
        card = await say("make lunges 3x8 on my leg day")
        await expect(card).to_contain_text(re.compile(f"every {squat_day} in this program", re.I))
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the leg-day prescription review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        rows = await page.evaluate(ITEMS, "dumbbell-walking-lunge")
        check(all(x[2] == 3 and x[3] == "8" for x in rows if 4 in x[0] and x[1] == sq_dow) and any(4 in x[0] for x in rows), f"later leg-day lunges are 3x8 {rows}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put the leg-day lunge numbers back")
        card = await say("add a set to squats on my leg day")
        await expect(card).to_contain_text(re.compile(f"every {squat_day} in this program", re.I))
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the leg-day set review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        squats = await page.evaluate(ITEMS, "back-squat")
        check(all(x[2] == 4 for x in squats if 4 in x[0]), f"every later leg-day back squat is 4 sets {squats}")
        check(all(x[2] == 3 for x in await page.evaluate(ITEMS, "hack-squat-machine")), "the hack squat keeps 3 sets")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put the leg-day squat sets back")

        # "Replace lunges with goblet squats on Fridays" swaps that lift on that weekday in every week, with no question
        card = await say(f"replace lunges with goblet squats on {squat_day}s")
        await expect(card).to_contain_text(f"Every {squat_day} in this program")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the weekday swap review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        sq_dow = DOWL.index(squat_day)
        check(any(4 in d[0] and d[1] == sq_dow and any("goblet" in x for x in d[2]) and "dumbbell-walking-lunge" not in d[2] for d in days), f"later {squat_day}s have goblet squats instead of lunges {days}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put the lunges back")

        # "Drop my leg day every week" finds the Lower day by what it trains and makes it a rest day in every week
        card = await say("drop my leg day every week")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the leg-day review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        check(not any(4 in d[0] and d[1] == (today + 1) % 7 for d in days) and any(4 in d[0] and d[1] == today for d in days), f"later weeks have no Lower A day and keep Upper A {days}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put the leg day back")

        # "Rename Upper A to Push Day" renames the planned day, not a food in the diary
        NAMES = "async () => (await RWDB.get('programs','pa')).blocks.flatMap(b => b.days.map(d => d.name))"
        card = await say("rename Upper A to Push Day")
        await expect(card).to_contain_text("Push Day")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the rename review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        names = await page.evaluate(NAMES)
        check("Push Day" in names and "Upper A" not in names and "Lower A" in names, f"Upper A is Push Day every week {names}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the Upper A name")
        r = await say(f"rename my {DOWL[(today + 3) % 7]} workout to Push Day")
        await expect(r).to_contain_text("has no workout in your plan to rename")
        check(await page.evaluate(BLOCKS) == original, "renaming a rest day saves nothing")
        # "Rename lunges to reverse lunges in my plan": a planned lift, not a day, so the lift is swapped in every week
        card = await say("rename lunges to reverse lunges in my plan")
        await expect(card).to_contain_text("Replace Dumbbell walking lunge with Dumbbell reverse lunge")
        check(await page.evaluate(BLOCKS) == original, "the lift rename review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        lifts = await page.evaluate("async () => (await RWDB.get('programs','pa')).blocks.flatMap(b => b.days.flatMap(d => d.items.map(i => i.exId)))")
        check("dumbbell-reverse-lunge" in lifts and "dumbbell-walking-lunge" not in lifts, f"reverse lunges replaced walking lunges every week {sorted(set(lifts))}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put walking lunges back")
        # "Change lunges to reverse lunges every week" is the same swap said with "change"
        card = await say("change lunges to reverse lunges every week")
        await expect(card).to_contain_text("Replace Dumbbell walking lunge with Dumbbell reverse lunge")
        check(await page.evaluate(BLOCKS) == original, "the lift change review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put walking lunges back after the change")
        # "I want to train <two weekdays>": both workouts move onto those weekdays from next week, in their order
        a, b = (today + 3) % 7, (today + 5) % 7
        card = await say(f"I want to train {DOWL[a]} and {DOWL[b]}")
        await expect(card).to_contain_text("From next week")
        check(await page.evaluate(BLOCKS) == original, "the training-days review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        week1 = sorted(d[1] for d in days if 1 in d[0]); later = sorted(d[1] for d in days if 2 in d[0])
        check(week1 == sorted([today, (today + 1) % 7]) and later == sorted([a, b]), f"this week stays and later weeks train on the named days {days}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put both workouts back on their days")
        # "Make <two weekdays> my rest days" leaves five days to train on, but the plan has two, so it says how many rest days it has
        r = await say(f"make {DOWL[(today + 1) % 7]} and {DOWL[(today + 3) % 7]} my rest days")
        await expect(r).to_contain_text("so it has 5 rest days, not 2")
        # Two days that have no workout already are rest days
        r = await say(f"make {DOWL[(today + 3) % 7]} and {DOWL[(today + 5) % 7]} my rest days")
        await expect(r).to_contain_text("are already rest days in your plan")
        await expect(r).to_contain_text("so it has 5 rest days in all")
        check(await page.evaluate(BLOCKS) == original, "rest days that don't fit the plan save nothing")
        # "Make <weekday> my rest day": a day with no workout already is one, and a workout day says which workout to move
        r = await say(f"make {DOWL[(today + 3) % 7]} my rest day")
        await expect(r).to_contain_text("is already a rest day in your plan")
        r = await say(f"my rest day is {DOWL[(today + 1) % 7]}")
        await expect(r).to_contain_text("has your Lower A workout")
        check(await page.evaluate(BLOCKS) == original, "a single rest day that needs a move saves nothing")
        # "Move all my workouts one day later/earlier": both workouts shift by a day from next week, never across the week's edge
        mon = lambda d: (d + 6) % 7
        planned = [today, (today + 1) % 7]
        step = 1 if all(mon(d) + 1 <= 6 for d in planned) else -1 if all(mon(d) - 1 >= 0 for d in planned) else 0
        if step:
            card = await say(f"move all my workouts one day {'later' if step > 0 else 'earlier'}")
            await expect(card).to_contain_text("From next week")
            await card.locator('[data-act="coachChangeConfirm"]').click()
            await expect(answers.last).to_contain_text("Saved to your plan")
            days = await page.evaluate(DAYS)
            later = sorted(d[1] for d in days if 2 in d[0]); week1 = sorted(d[1] for d in days if 1 in d[0])
            check(week1 == sorted(planned) and later == sorted((d + step) % 7 for d in planned), f"later weeks moved a day and this week stayed {days}")
            r = await say("undo that")
            await expect(r).to_contain_text("Undone.")
            await restored(); check(True, "undo put the schedule back")
        else:
            r = await say("move all my workouts one day later")
            await expect(r).to_contain_text("into the next week")
            check(await page.evaluate(BLOCKS) == original, "a shift across the week's edge saves nothing")

        # "Do 4 sets of 8 on bench every week" reads like "make bench 4x8 from now on"
        card = await say("do 4 sets of 8 on bench every week")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await page.wait_for_function("async () => (await RWDB.get('programs','pa')).blocks.some(b => b.weeks.includes(4) && b.days.some(d => d.items.some(i => i.exId === 'barbell-bench-press' && i.sets === 4 && i.reps === '8')))")
        bench = await page.evaluate(ITEMS, "barbell-bench-press")
        check(all(x[2] == 4 and x[3] == "8" for x in bench if 4 in x[0]), f"later bench is 4x8 {bench}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the bench sets")

        # "My squat should be 3x5 at 235" with no unit or day asks, and the weight is in the person's units
        r = await say("my squat should be 3x5 at 235")
        await expect(r).to_contain_text("Back squat")
        check(await page.evaluate(BLOCKS) == original, "the question saves nothing")
        await r.locator('[data-act="coachChoice"]', has_text="Next workout only").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        squats = await page.evaluate(LOADS, "back-squat")
        check(len([x for x in squats if x[2] == "235 lb"]) == 1, f"only the next back squat is 235 lb {squats}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the next squat")

        # "Lower squats by 10% every week": 10% of the planned 225 lb, rounded to 205 lb, in every later workout
        card = await say("lower squats by 10% every week")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the percent review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        squats = await page.evaluate(LOADS, "back-squat")
        check(all(x[2] == "205 lb" for x in squats if 4 in x[0]), f"later back squats are 205 lb {squats}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the squat weight")
        # "Next week" keeps a change by an amount to that one week
        card = await say("lower squats by 10% next week")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the next-week percent review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await page.wait_for_function("async () => (await RWDB.get('programs','pa')).blocks.some(b => b.weeks.includes(2) && b.days.some(d => d.items.some(i => i.exId === 'back-squat' && i.load === '205 lb')))")
        squats = await page.evaluate(LOADS, "back-squat")
        check(all(x[2] == "205 lb" for x in squats if 2 in x[0]) and all(x[2] == "225 lb" for x in squats if 4 in x[0]), f"only next week's back squats are 205 lb {squats}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored next week's squat weight")

        # "Add a deload every 2nd week": weeks 2 and 4 get lighter, weeks 1 and 3 stay as planned
        card = await say("add a deload every 2nd week")
        await expect(card).to_contain_text("Deload every 2nd week")
        check(await page.evaluate(BLOCKS) == original, "the recurring deload review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        bench = await page.evaluate(ITEMS, "barbell-bench-press")
        names = await page.evaluate("async () => (await RWDB.get('programs','pa')).blocks.map(b => [b.weeks, b.name])")
        check(all((x[2] == 2) == (x[0][0] % 2 == 0) for x in bench) and all(n == "Deload" for w, n in names if w[0] % 2 == 0), f"weeks 2 and 4 are deloads and weeks 1 and 3 stay {bench} {names}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo took the deload weeks back out")

        # A rest for the whole plan: every lift, or only the main lifts, through one review with undo
        card = await say("make all my rest periods 90 seconds")
        await expect(card).to_contain_text("Rest 1.5 min on every exercise")
        check(await page.evaluate(BLOCKS) == original, "the plan-wide rest review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved Rest 1.5 min")
        rests = [x[4] for i in ("barbell-bench-press", "back-squat", "dumbbell-lateral-raise") for x in await page.evaluate(ITEMS, i)]
        check(rests and all(x == 90 for x in rests), f"every planned lift rests 90 seconds {rests}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored every rest")
        card = await say("set the rest on my compound lifts to 3 minutes")
        await expect(card).to_contain_text("Rest 3 min on your main lifts")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved Rest 3 min")
        check(all(x[4] == 180 for x in await page.evaluate(ITEMS, "barbell-bench-press")), "bench rests 3 minutes")
        check(all(x[4] == 60 for x in await page.evaluate(ITEMS, "dumbbell-lateral-raise")), "lateral raises keep 60 seconds")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the main lifts' rest")

        # One lift's rest with the field named first or after the lift: "change the rest on squats to 2 minutes every week"
        card = await say("change the rest on squats to 2 minutes every week")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the lift rest review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await page.wait_for_function("async () => (await RWDB.get('programs','pa')).blocks.some(b => b.weeks.includes(4) && b.days.some(d => d.items.some(i => i.exId === 'back-squat' && i.rest === 120)))")
        squats = await page.evaluate(ITEMS, "back-squat")
        check(all(x[4] == 120 for x in squats if 4 in x[0]), f"later back squats rest 2 minutes {squats}")
        check(all(x[4] == 120 for x in await page.evaluate(ITEMS, "barbell-bench-press")), "bench keeps its rest")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the squat rest")
        r = await say("set squat rest to 90 seconds")
        await expect(r).to_contain_text("Back squat")
        await expect(r.locator('[data-act="coachChoice"]', has_text="Next workout only")).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the next-or-every question saves nothing")
        await r.locator('[data-act="coachChoice"]', has_text="Every workout from now on").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await page.wait_for_function("async () => (await RWDB.get('programs','pa')).blocks.some(b => b.weeks.includes(4) && b.days.some(d => d.items.some(i => i.exId === 'back-squat' && i.rest === 90)))")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the squat rest again")

        # "Replace all my barbell lifts with dumbbells" swaps every barbell lift through one review with undo
        card = await say("replace all my barbell lifts with dumbbells")
        await expect(card).to_contain_text("Swap barbell lifts for dumbbell versions")
        check(await page.evaluate(BLOCKS) == original, "the equipment swap review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved Swap barbell lifts")
        check(not await page.evaluate(ITEMS, "barbell-bench-press"), "no barbell bench press is left in the plan")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo restored the barbell lifts")

        r = await say("Increase bench by 5 kg")
        await expect(r).to_contain_text("Your weights are in lb")
        r = await say("go 5 lb heavier on lateral raises")
        await expect(r).to_contain_text("don’t have a weight")
        check(await page.evaluate(BLOCKS) == original, "a wrong unit or no starting weight changes nothing")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("coach_scoped_prescription_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
