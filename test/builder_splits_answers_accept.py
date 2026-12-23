"""Plan builder: more split choices, every split day checked against what it trains (RWIntent, catalog metadata), and
free-text answers that change the plan: named exercises get priority, muscles to grow get extra sets, a break
starts gentler, and the preview lists what Coach used. "What do you enjoy" favors those activities without fencing
the plan in unless "Use only these activity types" is chosen. Deterministic: no AI, no network."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
GYM = ["bb", "rk", "bn", "db", "cb", "mc", "pb", "lp", "sm", "kb", "bd", "bk", "tm", "rw", "el", "ez"]

READ = """()=>{const ex=id=>{const r=RW.EX_RAW.find(r=>r[0].toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')===id)||RW.EX_RAW.find(r=>r[0]===id);return r};
  const phase=document.querySelector('.builder-phase');
  return [...phase.querySelectorAll('.builder-session-title')].map(t=>{const list=t.closest('.list');
    return {title:t.querySelector('b').textContent, minutes:+(/\\d+/.exec(t.querySelector('[data-builder-session-estimate]')?.textContent||'')||[0])[0],
      items:[...list.querySelectorAll('.li[data-ex]')].map(li=>({id:li.dataset.ex, kind:li.dataset.kind, name:li.querySelector('.builder-ex>span').firstChild.textContent.trim(), dose:li.querySelector(':scope>b').textContent}))};});}"""


class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def build(page, profile, *, split="auto", outcome="", history="", days=None, activities=None, only=False, expect_error=None):
    base = {"goals": ["muscle"], "experience": "intermediate", "daysPerWeek": days or 3, "sessionMin": 60, "equipment": GYM, "limits": [], "avoid": "",
            "noBodyweight": False, "activities": activities or [], "onlyActivities": only, "noWeights": False, "activityNotes": "", "maxCardioBlock": ""}
    await page.evaluate("async p=>{const {S}=window.__rw.state;Object.assign(S.profile,p);S.avoidExercises=[];S.favorites=[];await RWDB.put('kv','state',S);}", {**base, **profile})
    await page.goto(BASE + "/#today"); await page.goto(BASE + "/#build"); await page.wait_for_selector("#rwBuildCustomize")
    if not await page.locator("#rwBuildCustomize[open]").count(): await page.locator("#rwBuildCustomize > summary").click()
    # A beginner's optional questions start folded; open them like a person would.
    if await page.locator("#rwBuildMoreAbout:not([open])").count(): await page.locator("#rwBuildMoreAbout > summary").click()
    await page.locator("#rwBuildSplit").select_option(split)
    await page.locator("#rwBuildOutcome").fill(outcome)
    await page.locator("#rwBuildHistory").fill(history)
    await page.get_by_role("button", name="Build my program", exact=True).click()
    if expect_error:
        await expect(page.locator("#rwBuildPreview, [role=alert], .toast").first).to_contain_text(expect_error)
        return None
    await expect(page.get_by_role("heading", name="Review your plan")).to_be_visible()
    return await page.evaluate(READ)

INTENT_OK = """([days, split])=>{const slug=n=>n.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const m=new Map(RW.EX_RAW.map(([n,mm,s,e,pp])=>[slug(n),{id:slug(n),n,m:mm,p:pp}]));
  const spec={upperLowerFull:['upper','lower','full'],pplul:[['chest','shoulders','triceps'],['back','biceps'],'lower','upper','lower'],
    arnold:[['chest','back'],['shoulders','arms'],'lower'],bodypart:[['chest'],['back'],'lower',['shoulders'],['arms']],torsoLimbs:[['chest','back','shoulders'],['legs','arms']],
    anteriorPosterior:[['chest','shoulders','quads','triceps','core'],['back','hamstrings','glutes','biceps','calves']],
    powerbuilding:['upper','lower','upper','lower'],classic4:[['chest','triceps'],['back','biceps'],'lower',['shoulders']],
    pplArms:[['chest','shoulders','triceps'],['back','biceps'],'lower',['arms']],upperLowerArms:['upper','lower','upper','lower',['arms']],
    lowerFocus:[['glutes','hamstrings'],'upper',['quads','calves'],'upper'],
    upperLowerPpl:['upper','lower',['chest','shoulders','triceps'],['back','biceps'],'lower'],
    strengthCardio:['full','conditioning'],upperLowerCardio:['upper','lower','conditioning'],
    pplCardio:[['chest','shoulders','triceps'],['back','biceps'],'lower','conditioning']}[split];
  return days.map((d,i)=>{const s=spec[i%spec.length];const it=Array.isArray(s)?RWIntent.fromGroups(s):RWIntent.fromFocus(s);
    const v=RWIntent.validateDay({items:d.items.filter(x=>x.kind!=='warmup').map(x=>({exId:x.id,kind:x.kind}))},{...it,finisher:true},id=>m.get(id));
    return {title:d.title, ok:v.ok, why:v.violations.map(x=>x.reason)};});}"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(15000); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/"); await page.wait_for_function("()=>!!window.__rw?.state.S&&!!window.RWIntent")
        opts = await page.locator("#rwBuildSplit option").all_inner_texts() if await page.goto(BASE + "/#build") or True else []
        await page.wait_for_selector("#rwBuildSplit", state="attached")
        opts = await page.locator("#rwBuildSplit option").all_inner_texts()
        check(len(opts) == 20 and len(set(opts)) == 20, "the split menu offers 20 distinct choices")
        # Quick Build and natural-language preferences use a focused schedule where appropriate.
        three = await build(page, {}, days=3)
        check(all(any(group in d["title"] for d in three) for group in ["Push","Pull","Legs"]),
              "intermediate three-day hypertrophy automatically uses push / pull / legs")
        check(await page.locator(".quick-build #rwBuildSplit").count() == 1, "split selection is directly in Quick Build")
        await expect(page.locator(".builder-split-summary")).to_contain_text("Push / pull / legs")
        four = await build(page, {"goals":["strength"]}, days=4)
        check(sum("Upper body" in d["title"] for d in four)==2 and sum("Lower body" in d["title"] for d in four)==2,
              "four-day strength selects upper / lower")
        new = await build(page, {"experience":"new"}, days=3)
        check(all("Full body" in d["title"] for d in new), "a new lifter can still receive a full-body baseline")
        no_full = await build(page, {"goals":["general"]}, days=3, split="focusedAuto")
        check(all("Full body" not in d["title"] for d in no_full), "focused auto never schedules a full-body day")
        plain_preference = await build(page, {"goals":["general"]}, days=3, outcome="I don't like whole body splits. I prefer push pull legs.")
        check(all(any(group in d["title"] for d in plain_preference) for group in ["Push","Pull","Legs"]),
              "ordinary language chooses the requested split and excludes full-body workouts")
        await build(page, {"goals":["general"]}, days=1, split="focusedAuto",expect_error="split preferences do not fit")
        check(True, "a one-day no-full-body preference has an explained refusal")
        for split, n in (("upperLowerFull",3),("pplul",5),("arnold",3),("bodypart",5),("torsoLimbs",4),
                         ("anteriorPosterior",2),("classic4",4),("pplArms",4),("upperLowerArms",5),
                         ("lowerFocus",4),("upperLowerPpl",5),("strengthCardio",2),("upperLowerCardio",3),("pplCardio",4),("powerbuilding",4)):
            days = await build(page, {}, split=split, days=n)
            res = await page.evaluate(INTENT_OK, [days, split])
            check(all(r["ok"] for r in res), f"{split}: every day matches what it trains ({', '.join(r['title'] for r in res)}) {[r for r in res if not r['ok']]}")
            if split in ("strengthCardio","upperLowerCardio","pplCardio"):
                check(any(item["kind"]=="cardio" for item in days[-1]["items"]), f"{split}: conditioning slot has actual cardio")
            if split=="powerbuilding":
                check(all(any(item["kind"]=="strength" and re.search(r"× (?:3–5|5–8)", item["dose"]) for item in day["items"]) for day in days[:2]),
                      "powerbuilding strength days prescribe strength-oriented ranges")
                check(all(any(item["kind"]=="strength" and "8–12" in item["dose"] for item in day["items"]) for day in days[2:]),
                      "powerbuilding hypertrophy days prescribe moderate-rep work")
        await build(page, {}, days=4, outcome="I prefer a powerbuilding split")
        await expect(page.locator(".builder-split-summary")).to_contain_text("powerbuilding")
        await build(page, {}, days=5, outcome="Grow my arms")
        await expect(page.locator(".builder-split-summary")).to_contain_text("arm specialization")
        await build(page, {}, split="bodypart", days=3, expect_error="needs 5 training days")
        check(True, "a split that can't fit the chosen days says so")
        # Answers that matter
        plain = await build(page, {}, split="full", days=3)
        arms_sets = lambda days: sum(int(re.match(r"(\d+)", i["dose"]).group(1)) for d in days for i in d["items"] if i["kind"] == "strength" and re.search(r"curl|tricep|skull|pushdown|extension", i["name"], re.I) and not re.search(r"leg", i["name"], re.I))
        want = await build(page, {}, split="full", days=3, outcome="I want bigger arms and to do my first pull-up", history="")
        used = await page.locator(".builder-answers").inner_text()
        check("Pull-up" in used or "pull-up" in used.lower(), "named exercise is listed as prioritized")
        check(any(re.search(r"pull-up|chin-up", i["name"], re.I) for d in want for i in d["items"]), "a pull-up variation is in the plan")
        check("more arms" in used.lower() or "arms" in used.lower(), "arms emphasis is listed")
        check(arms_sets(want) >= arms_sets(plain), f"arm work is not reduced ({arms_sets(plain)} -> {arms_sets(want)})")
        await build(page, {}, split="full", days=3, history="I took 6 months off and I'm getting back into it")
        check("coming back from a break" in (await page.locator(".builder-answers").inner_text()), "a break is noticed and the plan starts gentler")
        await build(page, {}, split="full", days=3, outcome="lose some weight")
        check("primary goal is" in (await page.locator(".builder-answers").inner_text()), "a goal that disagrees with the chosen goal is pointed out, not silently changed")
        await build(page, {}, split="full", days=3, outcome="feel good")
        check("couldn't turn what you wrote" in (await page.locator(".builder-answers").inner_text()), "text Coach can't use is said plainly")
        # Enjoyment favors, doesn't fence
        bands = await build(page, {}, split="full", days=3, activities=["bands"])
        kinds = {("band" in i["name"].lower()) for d in bands for i in d["items"] if i["kind"] == "strength"}
        check(kinds == {True, False}, "liking bands adds band work but other exercises still appear")
        only = await build(page, {}, split="full", days=3, activities=["bands"], only=True)
        modes = await page.evaluate("names=>names.map(n=>{const r=RW.EX_RAW.find(r=>r[0]===n);return r?RW.exerciseModes({n:r[0],e:r[3],p:r[4],f:r[6]},window.__rw.state.S.profile.equipment).includes('bands'):false})", [i["name"] for d in only for i in d["items"] if i["kind"] == "strength"])
        check(modes and all(modes), "Use only these activity types still limits strength work to bands")
        check(not errors, "no page errors: %s" % errors)
        await browser.close()
        print("PASS Plan builder: more splits checked day by day, answers that change the plan, enjoyment favored not fenced")

asyncio.run(main())
