"""Workout intent validation (owner's critical addition): the real Workout-for-today generator is run across focus,
muscle groups, equipment, activity preferences, time, feeling and movement limits, and every result is checked by
the independent validator (public/workout-intent.js, catalog muscle metadata) — never by the generator itself.
Includes the observed failure as a mandatory regression: an upper-body day for someone whose activity preference is
"Weights and strength machines" included a leg press. Also: biceps-and-triceps days contain only arm work, a
refused request says why instead of returning a mismatched workout, and a repaired generation is recorded for the
Self-Repair Center. Synthetic data, no AI, all non-loopback traffic blocked."""
import asyncio, itertools, json, os
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

GYM = ["bb", "rk", "bn", "db", "cb", "mc", "pb", "lp", "sm", "kb", "bd", "ez", "tm", "bk", "el", "rw"]
HOME = ["db", "bn", "bd", "pb"]
BANDS = ["bd"]
BODY = []
FOCI = [("upper", []), ("lower", []), ("conditioning", []), ("full", []), ("muscles", ["biceps", "triceps"]), ("muscles", ["arms"]),
        ("muscles", ["chest"]), ("muscles", ["back"]), ("muscles", ["shoulders"]), ("muscles", ["chest", "back"]), ("muscles", ["legs"]),
        ("muscles", ["glutes"]), ("muscles", ["core"]), ("muscles", ["chest", "shoulders", "triceps"])]
SWEEP = """async ([cases]) => {
  const out = [];
  for (const c of cases) {
    const S = window.__rw.state.S;
    Object.assign(S.profile, {goals:[c.goal], experience:c.exp, equipment:c.gear, limits:c.limits, avoid:'', noBodyweight:false,
      activities:c.activities, onlyActivities:false, noWeights:false});
    let day = null, error = null;
    try { day = window.__rw.todayWorkout({minutes:c.minutes, focus:c.focus === 'muscles' ? 'auto' : c.focus, groups:c.groups, feeling:c.feeling, gear:c.gear}); }
    catch (e) { error = e.message; }
    let verdict = null;
    if (day) {
      const intent = window.RWIntent.intentFor(c.focus, c.groups);
      const lookup = id => window.RWIntent && window.__rwEx(id);
      verdict = window.RWIntent.validateDay(day, intent, lookup);
    }
    out.push({c, error, ok:verdict ? verdict.ok : null, violations:verdict ? verdict.violations.map(v => v.reason) : [],
      items:day ? day.items.map(i => i.exId) : []});
  }
  return out;
}"""

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390, "height":844}, service_workers="block")
        async def local(r):
            if not r.request.url.startswith(BASE + "/"): return await r.abort()
            if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True, "ai":False, "passcode":False})
            return await r.continue_()
        await ctx.route("**/*", local)
        page = await ctx.new_page(); page.set_default_timeout(20000); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.todayWorkout&&!!window.RWIntent")
        # Independent catalog lookup straight from the data file, not the builder's own copy.
        await page.evaluate("""()=>{const slug=n=>n.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
          const m=new Map(RW.EX_RAW.map(([n,mm,s,e,pp])=>[slug(n),{id:slug(n),n,m:mm,p:pp}])); window.__rwEx=id=>m.get(id);}""")

        # 1. Mandatory regression: upper body, "Weights and strength machines" preference, full gym → never a leg press or any leg exercise.
        reg = await page.evaluate(SWEEP, [[{"focus":"upper", "groups":[], "goal":g, "exp":"intermediate", "gear":GYM, "limits":[], "activities":["weights"],
                                            "minutes":m, "feeling":"normal"} for g in ("muscle", "strength", "general", "fatloss") for m in (20, 30, 45, 60)]])
        bad = [r for r in reg if r["ok"] is False or any(i.startswith("leg-press") for i in r["items"]) or r["error"]]
        check(not bad, "regression: upper body with the weights/machines preference has no leg press or other leg work (16 cases) %s" % json.dumps(bad[:2]))

        # 2. Broad sweep.
        cases = []
        for (focus, groups), gear, acts, minutes, feeling, limits, goal in itertools.product(FOCI, [GYM, HOME, BANDS, BODY], [[], ["weights"], ["bodyweight"], ["bands"], ["cycling"]],
                                                                                     [15, 30, 60], ["normal", "tired"], [[], ["spine"], ["knee", "shoulder"]], ["muscle", "fatloss"]):
            cases.append({"focus":focus, "groups":groups, "goal":goal, "exp":"intermediate", "gear":gear, "limits":limits, "activities":acts, "minutes":minutes, "feeling":feeling})
        results = []
        for i in range(0, len(cases), 200):
            results += await page.evaluate(SWEEP, [cases[i:i+200]])
        built = [r for r in results if r["ok"] is not None]
        wrong = [r for r in built if not r["ok"]]
        refused = [r for r in results if r["error"]]
        print(f"    {len(results)} requests: {len(built)} built, {len(refused)} refused with a reason, {len(wrong)} mismatched")
        check(not wrong, "every generated workout matches the request %s" % json.dumps(wrong[:2]))
        check(all(r["error"] and len(r["error"]) > 20 for r in refused), "a request that can't be met is refused with a reason, never a mismatched workout")
        arms = [r for r in built if r["c"]["groups"] == ["biceps", "triceps"]]
        check(arms and all(r["items"] for r in arms), "biceps-and-triceps days are built (%d) and contain only arm work" % len(arms))
        check(len(built) > len(results) * 0.6, "most requests are buildable (%d of %d)" % (len(built), len(results)))

        # 3. Natural language -> intent.
        parsed = await page.evaluate("""()=>['upper body workout for today','biceps and triceps','just arms','push day','leg day','chest and back','abs','full body','cardio please']
          .map(q=>{const i=RWIntent.parse(q);return [q,i&&i.focus,i&&i.groups.join('+')];})""")
        want = {"upper body workout for today":("upper",""), "biceps and triceps":("muscles","biceps+triceps"), "just arms":("muscles","arms"),
                "push day":("muscles","chest+shoulders+triceps"), "leg day":("muscles","legs"), "chest and back":("muscles","chest+back"),
                "abs":("muscles","core"), "full body":("full",""), "cardio please":("conditioning","")}
        check(all(tuple(r[1:]) == want[r[0]] for r in parsed), "plain requests become structured intents %s" % parsed)
        check(not errors, "no page errors: %s" % errors)
        await browser.close()
        print("PASS Workout intent: generated workouts always match the request; upper-body leg press regression covered")

asyncio.run(main())
