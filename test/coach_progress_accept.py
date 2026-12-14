"""Longitudinal questions: Coach answers "how is my bench going?", "am I plateauing on back squat?", "how often do I bench?"
"how consistent have I been?", "how many sets did I do for chest this week?" and "how has my recovery been?" from saved workouts on the device, explains when evidence is too thin, and changes
nothing. Synthetic records, no AI consent, all non-loopback traffic blocked."""
import asyncio, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const at = (daysAgo, h = 18) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(h, 0, 0, 0); return d.getTime(); };
  const lift = (id, daysAgo, exId, name, w, reps) => ({id, source:'repwright', name:'Workout', start:at(daysAgo), end:at(daysAgo) + 3600e3, prs:[],
    exercises:[{uid:'u' + id, exId, name, kind:'strength', target:{sets:3, reps:String(reps)},
      sets:[1,2,3].map(k => ({id:id + k, t:'n', w:String(w), u:'lb', r:String(reps), rpe:'8', done:true}))}]});
  const bench = [[25, 185], [18, 185], [11, 195], [4, 200]];
  for (const [d, w] of bench) await RWDB.put('sessions', 'b' + d, lift('b' + d, d, 'barbell-bench-press', 'Barbell bench press', w, 8));
  // Two pre-workout check-ins with poor sleep that Coach kept as planned, for the recovery question.
  for (const d of [4, 11]) { const s = await RWDB.get('sessions', 'b' + d);
    s.readiness = {at:s.start, answers:{sleep:'poor', energy:'ok', soreness:'some'}, level:'keep', applied:false}; await RWDB.put('sessions', s.id, s); }
  // Not evidence of bench work: a completion-only record keeping the planned exercise (from another plan, so it doesn't
  // interrupt the squat plateau review), and a session with no finished sets.
  await RWDB.put('sessions', 'bc8', {...lift('bc8', 8, 'barbell-bench-press', 'Barbell bench press', 205, 8), completionOnly:true, programId:'another-plan',
    exercises:[{uid:'ubc8', exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', target:{sets:3, reps:'8'}, sets:[]}]});
  const undone = lift('bu27', 27, 'barbell-bench-press', 'Barbell bench press', 205, 8);
  undone.exercises[0].sets.forEach(z => { z.done = false; });
  await RWDB.put('sessions', 'bu27', undone);
  for (const d of [2, 9, 16, 23, 30, 37]) await RWDB.put('sessions', 's' + d, lift('s' + d, d, 'back-squat', 'Back squat', 225, 5));
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  Object.assign(st, {imported:true, welcomeDismissed:true});
  st.profile = {...st.profile, daysPerWeek:3};
  Object.assign(st.settings, {units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st); }"""
FREQUENT = """async () => {
  const at = (daysAgo, h = 18) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(h, 0, 0, 0); return d.getTime(); };
  const lift = (id, daysAgo, w, reps) => ({id, source:'repwright', name:'Workout', start:at(daysAgo), end:at(daysAgo) + 3600e3, prs:[],
    exercises:[{uid:'u' + id, exId:'close-grip-bench-press', name:'Close-grip bench press', kind:'strength', target:{sets:3, reps:String(reps)},
      sets:[1,2,3].map(k => ({id:id + k, t:'n', w:String(w), u:'lb', r:String(reps), rpe:'8', done:true}))}]});
  for (const [d, w] of [[29, 135], [22, 135], [15, 145], [8, 150]]) await RWDB.put('sessions', 'cg' + d, lift('cg' + d, d, w, 8));
  // The oldest heavy day started an hour later, so the four calendar weeks span just under 21 elapsed days.
  const late = lift('cg29', 29, 135, 8); late.start = at(29, 19); late.end = late.start + 3600e3; await RWDB.put('sessions', 'cg29', late);
  for (const d of [10, 12, 17, 19, 24, 26]) await RWDB.put('sessions', 'cl' + d, lift('cl' + d, d, 95, 12)); }"""
SNAP = "async () => JSON.stringify(await RWDB.all('sessions'))"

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
        before = await page.evaluate(SNAP)
        await page.goto(BASE + "/#coach")
        field = page.locator("#coachIn")
        answers = page.locator("#chat .msg.a")
        async def say(text):
            i = await answers.count()
            await field.fill(text); await field.press("Enter")
            await expect(answers.nth(i)).to_be_visible()
            return answers.nth(i)

        r = await say("How is my bench going?")
        await expect(r).to_contain_text("is going up")
        await expect(r).to_contain_text("from 185 lb to 200 lb")
        r = await say("am I plateauing on back squat?")
        await expect(r).to_contain_text("looks like a plateau")
        await expect(r).to_contain_text("make next week a deload")
        r = await say("how often do I bench")
        await expect(r).to_contain_text("on 4 days in the last 4 weeks")
        await expect(r).not_to_contain_text("5 days")
        r = await say("how consistent have I been?")
        await expect(r).to_contain_text("2 days in the last 7 days")
        await expect(r).to_contain_text("Your profile plans 3 a week")
        # Weekly volume in finished working sets; the completion-only and unfinished bench records add nothing.
        r = await say("How many sets did I do for chest this week?")
        await expect(r).to_contain_text("In the last 7 days you did 3 working sets for chest on 1 day")
        await expect(r).to_contain_text("averaged about 2.3 a week")
        await expect(r).to_contain_text("not pounds")
        r = await say("what's my weekly volume")
        await expect(r).to_contain_text("6 working sets for strength work on 2 days")
        await expect(r).to_contain_text("averaged about 5.3 a week")
        r = await say("how many sets of bench did I do last week")
        await expect(r).to_contain_text("you did 3 working sets of barbell bench press on 1 day")
        r = await say("Should I deload?")
        await expect(r).to_contain_text("Only one lift points that way: back squat looks stalled")
        await expect(r).to_contain_text("isn’t a strong case")
        # A muscle group reads every lift in it, never one lift matched by a shared word ("legs" is not leg extension).
        r = await say("How are my legs going?")
        await expect(r).to_contain_text("Here’s how each leg lift you trained in the last 12 weeks is going")
        await expect(r).to_contain_text("Back squat looks stalled")
        r = await say("how is my chest going")
        await expect(r).to_contain_text("Barbell bench press is going up")
        await expect(r).not_to_contain_text("machine chest press")
        r = await say("How has my recovery been?")
        await expect(r).to_contain_text("you checked in before 2 of")
        await expect(r).to_contain_text("sleep was poor 2 times")
        await expect(r).to_contain_text("not a medical judgment")
        r = await say("how is my deadlift going?")
        await expect(r).to_contain_text("enough comparable")
        await expect(r).to_contain_text("last 12 weeks")
        # A lift trained three times a week: the newest four sessions span under three weeks, so Coach compares the same
        # weekday one week apart (the heavy day here) and says so; the light days use other targets and are not mixed in.
        await page.evaluate(FREQUENT); await page.reload()
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        before = await page.evaluate(SNAP)
        await page.goto(BASE + "/#coach")
        r = await say("How is my close-grip bench press going?")
        await expect(r).to_contain_text("times a week, so for the trend I compared your")
        await expect(r).to_contain_text("is going up")
        await expect(r).to_contain_text("from 135 lb to 150 lb")
        check(await page.evaluate(SNAP) == before, "questions never change saved workouts")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("coach_progress_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
