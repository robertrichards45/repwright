"""Workout Builder mandatory scenarios (directive §25). Each named client profile is built offline through the
real builder UI and checked for what that client needs. Deterministic: no AI requests, no network. Scenarios
covered by their own suites are listed at the end of docs/PROGRAM_BUILDER_REGISTER.md."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
GYM = ["bb", "rk", "bn", "db", "cb", "mc", "pb", "lp", "sm", "kb", "bd", "bk", "tm", "rw", "el"]
HOME = ["db", "bn", "pb", "bd"]
WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

# Reads the first phase of the built plan from the preview: days with their exercises.
READ = """()=>{const ex=id=>{const r=RW.EX_RAW.find(r=>r[0].toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')===id)||RW.EX_RAW.find(r=>r[0]===id);return r};
  const phase=document.querySelector('.builder-phase');
  return [...phase.querySelectorAll('.builder-session-title')].map(t=>{const list=t.closest('.list');
    return {title:t.querySelector('b').textContent, minutes:+(/\\d+/.exec(t.querySelector('[data-builder-session-estimate]')?.textContent||'')||[0])[0],
      items:[...list.querySelectorAll('.li[data-ex]')].map(li=>({id:li.dataset.ex, kind:li.dataset.kind, name:li.querySelector('.builder-ex>span').firstChild.textContent.trim(), dose:li.querySelector(':scope>b').textContent}))};});}"""

async def build(page, profile, weekdays=None):
    base = {"goals": ["general"], "experience": "intermediate", "daysPerWeek": 3, "sessionMin": 45, "equipment": GYM, "limits": [], "avoid": "",
            "noBodyweight": False, "activities": [], "onlyActivities": False, "noWeights": False, "activityNotes": "", "maxCardioBlock": ""}
    await page.evaluate("async p=>{const {S}=window.__rw.state;Object.assign(S.profile,p);S.avoidExercises=[];await RWDB.put('kv','state',S);}", {**base, **profile})
    await page.goto(BASE + "/#today"); await page.goto(BASE + "/#build"); await page.wait_for_selector("#rwBuildCustomize")
    if weekdays is not None:
        if not await page.locator("#rwBuildCustomize[open]").count(): await page.locator("#rwBuildCustomize > summary").click()
        for i in range(7):
            box = page.locator(f'[data-rw-weekday][value="{i}"]')
            if await box.is_checked() != (i in weekdays): await box.click()
    await page.get_by_role("button", name="Build my program", exact=True).click()
    await expect(page.get_by_role("heading", name="Review your plan")).to_be_visible()
    await expect(page.locator(".builder-checks")).not_to_contain_text("Fix before saving")
    return await page.evaluate(READ)

async def facts(page, ids):
    """Catalog rows and the app's own rule check for each planned exercise."""
    return await page.evaluate("""names=>names.map(n=>{const r=RW.EX_RAW.find(r=>r[0]===n);
      if(!r) return {n, missing:true}; const x={n:r[0],m:r[1],s:r[2],e:r[3],p:r[4],r:r[5],f:r[6]}; return {...x, ok:allowed(x, trainingProfile())};})""", ids)

def all_items(days): return [i for d in days for i in d["items"]]

async def main():
    errors, results = [], []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(15000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/"); await page.wait_for_function("()=>!!window.__rw?.state.S")

        async def check(label, profile, verify, weekdays=None):
            days = await build(page, profile, weekdays)
            assert days and all(d["items"] for d in days), (label, days)
            info = await facts(page, [i["name"] for i in all_items(days) if i["kind"] != "warmup"])
            assert not any(f.get("missing") for f in info), (label, info)
            assert all(f["ok"] for f in info), (label, [f["n"] for f in info if not f["ok"]])  # every exercise fits equipment and rules
            await verify(days, info)
            results.append(label)

        doses = lambda days: [i["dose"] for i in all_items(days) if i["kind"] == "strength"]
        async def beginner(days, info):
            assert not any(f["p"] == "olympic" for f in info)
            assert not any(re.search(r"× 3–5$", d) for d in doses(days)), doses(days)
        await check("Completely inexperienced beginner", {"experience": "new"}, beginner)
        async def strength_athlete(days, info):
            assert any(re.search(r"× (3–5|5–8)$", d) for d in doses(days)), doses(days)
            assert {"squat", "hinge"} & {f["p"] for f in info}
        await check("Experienced strength athlete", {"goals": ["strength"], "experience": "experienced", "daysPerWeek": 4, "sessionMin": 60}, strength_athlete)
        async def fat_loss(days, info): assert any(i["kind"] == "cardio" for i in all_items(days))
        await check("Fat loss", {"goals": ["fatloss"]}, fat_loss)
        async def hypertrophy(days, info):
            assert sum(bool(re.search(r"× (8–12|10–15|6–10)", d)) for d in doses(days)) >= len(doses(days)) // 2, doses(days)
        await check("Hypertrophy", {"goals": ["muscle"], "daysPerWeek": 4}, hypertrophy)
        async def recomposition(days, info):
            kinds = {i["kind"] for i in all_items(days)}
            assert "strength" in kinds and "cardio" in kinds, kinds
        await check("Body recomposition (fat loss + muscle)", {"goals": ["fatloss", "muscle"], "daysPerWeek": 4}, recomposition)
        async def fits_equipment(days, info): pass  # covered by the allowed() check for every exercise
        await check("Training at home", {"equipment": HOME}, fits_equipment)
        await check("Commercial gym", {"equipment": GYM, "daysPerWeek": 5}, fits_equipment)
        await check("Limited dumbbells only", {"equipment": ["db"]}, fits_equipment)
        async def no_equipment(days, info):
            assert all(any(set(o.split("+")) <= {"bw", ""} for o in f["e"].split("|")) for f in info), [f["n"] for f in info]
        await check("No equipment", {"equipment": []}, no_equipment)
        await check("Lower-back restriction", {"limits": ["spine"], "goals": ["strength"]}, fits_equipment)
        await check("Shoulder limitation", {"limits": ["shoulder"]}, fits_equipment)
        async def knees(days, info): assert not any(f["p"] in ("plyo",) for f in info)
        await check("Knee limitation", {"limits": ["knee"]}, knees)
        async def no_lifting(days, info):
            assert not any(re.search(r"barbell|dumbbell|kettlebell|smith|machine|ez-bar|trap bar|deadlift|bench press", f["n"], re.I) for f in info), [f["n"] for f in info]
        await check("Dislikes traditional weightlifting", {"activityNotes": "I don't like lifting weights", "goals": ["general"]}, no_lifting)
        async def low_impact(days, info): assert not any(f["p"] == "plyo" or re.search(r"run|sprint|jump|burpee", f["n"], re.I) for f in info)
        await check("Low-impact cardio", {"limits": ["impact"], "goals": ["conditioning"]}, low_impact)
        async def night_shift(days, info):
            assert sorted(d["title"].split(" · ")[0] for d in days) == sorted(["Sunday", "Tuesday", "Thursday", "Saturday"]), [d["title"] for d in days]
        await check("Rotating night-shift schedule (Sun/Tue/Thu/Sat)", {"daysPerWeek": 4}, night_shift, weekdays=[0, 2, 4, 6])
        async def fifteen(days, info): assert all(0 < d["minutes"] <= 15 for d in days), [d["minutes"] for d in days]
        await check("Only 15 minutes available", {"sessionMin": 15}, fifteen)
        async def multiple(days, info):
            kinds = {i["kind"] for i in all_items(days)}
            assert "strength" in kinds, kinds
        await check("Multiple objectives (strength, fat loss, routine)", {"goals": ["strength", "fatloss", "consistency"]}, multiple)
        async def no_outdoor(days, info): assert not any(re.search(r"outdoor", f["n"], re.I) for f in info)
        await check("No outdoor exercises", {"avoid": "outdoor", "goals": ["conditioning"]}, no_outdoor)
        async def short_cardio(days, info):
            mins = [int(m) for i in all_items(days) if i["kind"] == "cardio" for m in re.findall(r"(\d+) min", i["dose"])]
            assert mins and max(mins) <= 10, mins
        await check("Shorter cardio segments across machines (10 min max)", {"goals": ["fatloss"], "sessionMin": 60, "maxCardioBlock": "10"}, short_cardio)
        await browser.close()
    assert not errors, errors
    print(f"PASS {len(results)} builder scenarios: " + "; ".join(results))

asyncio.run(main())
