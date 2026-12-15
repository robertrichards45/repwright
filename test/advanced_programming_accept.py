"""Advanced programming, through the real plan builder UI: the owner's 5-day cycling/weights/cardio plan and gym
profiles have no redundant movements, lift before cardio, name each day by what it trains, include rows when rows
are available, explain the strategy, and leave out outdoor exercises when the person says they train indoors only.
Deterministic: no AI, no network."""
import asyncio, os, re, json
from playwright.async_api import async_playwright
import importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("bsa", os.path.join(HERE, "builder_splits_answers_accept.py"))
src = open(spec.origin).read().replace("asyncio.run(main())", "")
ns = {"__file__": spec.origin}; exec(compile(src, "bsa", "exec"), ns)
BASE, build, check, GYM = ns["BASE"], ns["build"], ns["check"], ns["GYM"]

ISSUES = """days=>{const slug=n=>n.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const m=new Map(RW.EX_RAW.map(([n,mm,s,e,p])=>[slug(n),{id:slug(n),n,m:mm,p,e}]));
  const dows={Monday:1,Tuesday:2,Wednesday:3,Thursday:4,Friday:5,Saturday:6,Sunday:0};
  const blocks=[{days:days.map(d=>({dow:dows[d.title.split(' · ')[0]]??0,name:d.title.split(' · ').slice(1).join(' · '),
    items:d.items.filter(i=>i.kind!=='warmup').map(i=>({ex:i.name,exId:i.id,kind:i.kind}))}))}];
  const eligible=new Set([...m.values()].filter(x=>!x.e||x.e.split('|').some(g=>g.split('+').every(k=>k==='bw'||window.__rw.state.S.profile.equipment.includes(k)))).map(x=>x.id));
  return RWBuilderQuality.programIssues(blocks,{goal:window.__rw.state.S.profile.goals[0]},{lookup:id=>m.get(id),eligible}).filter(i=>i.level==='hard');}"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(15000); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/"); await page.wait_for_function("()=>!!window.__rw?.state.S&&!!window.RWBuilderQuality?.programIssues")
        # The owner's screenshot case: Coach decides the split, cycling + weights + other cardio enjoyed, 5 days.
        owner = {"goals": ["general"], "equipment": ["db", "bn", "cb", "bk", "tm", "el", "pb", "bd", "mc"]}
        for goal in ("general", "strength", "muscle", "fatloss"):
            days = await build(page, {**owner, "goals": [goal]}, days=5, activities=["cycling", "weights", "cardio"])
            hard = await page.evaluate(ISSUES, days)
            check(not hard, f"{goal}: owner-style 5-day plan has no programming defects {json.dumps(hard)[:300]}")
            check(all(" — " in d["title"] or "Conditioning" in d["title"] for d in days), f"{goal}: every day says what it trains: {[d['title'].split(' · ')[1] for d in days]}")
            check(not any(re.search(r"\b(?:Cycling|Other cardio|Weights and strength machines) \d", d["title"]) for d in days), f"{goal}: no activity-numbered day names")
            if goal != "fatloss":
                for d in days:
                    kinds = [i["kind"] for i in d["items"] if i["kind"] in ("strength", "cardio")]
                    if "strength" in kinds and "cardio" in kinds:
                        check(kinds.index("cardio") > max(i for i, k in enumerate(kinds) if k == "strength"), f"{goal}: {d['title']} lifts before cardio")
        # Regression: "bigger arms" put a curl first on an upper day (the liked cycling sat first when arms were placed).
        arms = await build(page, owner, days=5, activities=["cycling", "weights", "cardio"], outcome="I want bigger arms")
        hard = await page.evaluate(ISSUES, arms)
        check(not hard, f"bigger arms: main lifts still come first {json.dumps(hard)[:300]}")
        await build(page, owner, days=5, activities=["cycling", "weights", "cardio"])
        why = await page.locator("details.builder-why", has_text="Why this plan is built this way").first.text_content()
        check("different movements" in why or "lifting" in why.lower(), "the plan explains its strategy")
        check("Progression:" in why, "the plan explains how it progresses")
        prog = await page.locator(".builder-progress").first.text_content()
        check("How to progress" in prog and ("weight step" in prog or "minutes a week" in prog), f"each session says how to progress: {prog[:120]}")
        # Full gym, several splits and day counts: no redundant movements, rows present.
        for days_n, split in ((4, "upperLower"), (5, "auto"), (6, "auto"), (3, "full"), (5, "ppl")):
            days = await build(page, {"goals": ["muscle"], "equipment": GYM, "sessionMin": 75}, split=split, days=days_n)
            hard = await page.evaluate(ISSUES, days)
            check(not hard, f"gym {split} x{days_n}: no programming defects {json.dumps(hard)[:300]}")
        # Indoors only, said in plain words, keeps every outdoor exercise out.
        await build(page, {"goals": ["fatloss"], "equipment": ["bw", "db"], "activityNotes": ""}, days=4, activities=["cardio"], outcome="I don't want to run outside")
        used = await page.locator(".builder-answers").inner_text()
        check("indoors only" in used, "Coach says it read 'indoors only'")
        names = await page.evaluate("()=>[...document.querySelectorAll('.builder-phase .li[data-ex]')].map(li=>li.dataset.ex)")
        check(not any(re.search(r"outdoor", n) for n in names), f"no outdoor exercise is planned ({[n for n in names if 'outdoor' in n]})")
        check(not errors, "no page errors: %s" % errors)
        await browser.close()
        print("PASS Advanced programming: no redundant movements, lifting before cardio, day names say what they train, strategy explained, indoors-only respected")

asyncio.run(main())
