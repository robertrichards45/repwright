"""Advanced programming through the real plan builder: the owner's 5-day plan (cycling, weights and other cardio) and
full-gym plans have no redundant movements in a session, lifting comes before cardio for strength and muscle goals,
every day name says what it trains, and "I only train indoors" keeps outdoor exercises out. Each plan is checked with
RWBuilderQuality.programIssues on what the preview shows. Deterministic: no AI, no network."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
GYM = ["bb", "rk", "bn", "db", "cb", "mc", "pb", "lp", "sm", "kb", "bd", "bk", "tm", "rw", "el", "ez"]
OWNER = ["db", "bn", "cb", "bk", "tm", "el", "pb", "bd", "mc"]

READ = """()=>{const phase=document.querySelector('.builder-phase');
  return [...phase.querySelectorAll('.builder-session-title')].map((t,i)=>{const list=t.closest('.list');
    return {title:t.querySelector('b').textContent, dow:i+1,
      items:[...list.querySelectorAll('.li[data-ex]')].map(li=>({id:li.dataset.ex, kind:li.dataset.kind, name:li.querySelector('.builder-ex>span').firstChild.textContent.trim()}))};});}"""
ISSUES = """([days, goal])=>{const slug=n=>n.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const m=new Map(RW.EX_RAW.map(([n,mm,s,e,p])=>[slug(n),{id:slug(n),n,m:mm,p,e}]));
  const blocks=[{days:days.map(d=>({dow:d.dow, name:d.title.replace(/^\\w+day · /,''), items:d.items.filter(i=>i.kind!=='warmup').map(i=>({ex:i.name, exId:i.id, kind:i.kind}))}))}];
  return RWBuilderQuality.programIssues(blocks,{goal},{lookup:id=>m.get(id)}).filter(i=>i.level==='hard').map(i=>i.text);}"""

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def build(page, profile, *, days=3, activities=None, notes="", split="auto"):
    base = {"goals": ["muscle"], "experience": "intermediate", "daysPerWeek": days, "sessionMin": 60, "equipment": GYM, "limits": [], "avoid": "",
            "noBodyweight": False, "activities": activities or [], "onlyActivities": False, "noWeights": False, "activityNotes": notes, "maxCardioBlock": ""}
    await page.evaluate("async p=>{const {S}=window.__rw.state;Object.assign(S.profile,p);S.avoidExercises=[];S.favorites=[];await RWDB.put('kv','state',S);}", {**base, **profile})
    await page.goto(BASE + "/#today"); await page.goto(BASE + "/#build"); await page.wait_for_selector("#rwBuildCustomize")
    if not await page.locator("#rwBuildCustomize[open]").count(): await page.locator("#rwBuildCustomize > summary").click()
    await page.locator("#rwBuildSplit").select_option(split)
    if notes: await page.locator("#rwBuildActivities").fill(notes)
    await page.get_by_role("button", name="Build my program", exact=True).click()
    await expect(page.get_by_role("heading", name="Review your plan")).to_be_visible()
    return await page.evaluate(READ)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(15000); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/"); await page.wait_for_function("()=>!!window.__rw?.state.S&&!!window.RWBuilderQuality?.programIssues")
        cases = [("owner 5-day: cycling, weights, other cardio", {"goals": ["general"], "equipment": OWNER}, 5, ["cycling", "weights", "cardio"], "general"),
                 ("strength 4-day full gym", {"goals": ["strength"]}, 4, [], "strength"),
                 ("muscle 6-day full gym with cycling", {"goals": ["muscle"], "sessionMin": 75}, 6, ["cycling"], "muscle"),
                 ("fat loss 3-day dumbbells and treadmill", {"goals": ["fatloss"], "equipment": ["db", "bn", "tm", "bd"]}, 3, ["cardio"], "fatloss")]
        for label, profile, n, acts, goal in cases:
            days = await build(page, profile, days=n, activities=acts)
            hard = await page.evaluate(ISSUES, [days, goal])
            check(not hard, f"{label}: no hard programming defects {hard}")
            names = [d["title"] for d in days]
            check(all(re.search(r" — |Conditioning|Push|Pull|Legs", t) for t in names), f"{label}: every day name says what it trains ({names})")
            check(not any(re.search(r"(?:Cycling|Other cardio|Weights and strength machines) \d", t) for t in names), f"{label}: no activity-numbered names")
            if goal in ("strength", "muscle", "general"):
                for d in days:
                    kinds = [i["kind"] for i in d["items"] if i["kind"] != "warmup"]
                    if "cardio" in kinds and "strength" in kinds:
                        check(max(i for i, k in enumerate(kinds) if k == "strength") < min(i for i, k in enumerate(kinds) if k == "cardio"), f"{label}: {d['title']} lifts before cardio")
        days = await build(page, {"goals": ["conditioning"], "equipment": ["bw", "cy", "db"]}, days=3, activities=["cycling", "cardio"], notes="I only train indoors")
        names = [i["name"] for d in days for i in d["items"]]
        check(not any(re.search(r"outdoor", n, re.I) for n in names), f"indoor only: no outdoor exercises ({sorted(set(names))})")
        check("indoors only" in (await page.locator(".builder-answers").inner_text()), "indoor only: the preview says outdoor exercises were left out")
        await build(page, {"goals": ["strength"]}, days=4)
        plan_why = page.locator("details.builder-why", has_text="Why this plan is built this way").first
        await plan_why.locator("summary").click()
        why = await plan_why.inner_text()
        check("different movements" in why and "day between" in why, "Why this plan explains movement variety and leg recovery")
        check(not errors, "no page errors: %s" % errors)
        await browser.close()
        print("PASS Advanced programming: no redundant movements, lifting before cardio, meaningful names, indoor only, strategy explained")

asyncio.run(main())
