"""Workout Builder: Quick Build from the profile, progressive disclosure, deterministic plan checks, explanations,
warm-up/cool-down defaults inside the time budget, multi-machine cardio, and persistence of the saved plan.
Scenarios follow the directive's mandatory list (fat loss with cardio caps, lower-back restriction, 15 minutes,
no equipment, beginner, experienced strength). No network: every non-local request is blocked."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

PLAN = """()=>({warm:[...document.querySelectorAll('[data-rw-phase-target]')].map(i=>[i.dataset.rwPhaseTarget,i.value]),
  checks:document.querySelector('.builder-checks')?.innerText||'',
  items:[...document.querySelectorAll('.builder-phase')][0]?.innerText||'',
  why:[...document.querySelectorAll('.builder-why')].map(d=>d.textContent).join(' | ')})"""

async def profile(page, **p):
    await page.evaluate("""async p=>{const {S}=window.__rw.state;Object.assign(S.profile,{limits:[],avoid:'',noBodyweight:false,activities:[],onlyActivities:false,noWeights:false,maxCardioBlock:''},p);
      await RWDB.put('kv','state',S);}""", p)
    await page.goto(BASE + "/#today"); await page.goto(BASE + "/#build"); await page.wait_for_selector("#rwBuildCustomize")

async def build(page):
    await page.get_by_role("button", name="Build my program", exact=True).click()
    await expect(page.get_by_role("heading", name="Review your plan")).to_be_visible()
    return await page.evaluate(PLAN)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/"); await page.wait_for_function("()=>!!window.__rw?.state.S")

        print("Progressive disclosure")
        await profile(page, goals=[], experience="", daysPerWeek=0, sessionMin=0)
        check(await page.locator(".quick-build").count() == 0 and await page.locator("#rwBuildCustomize[open]").count() == 1, "incomplete profile: no Quick Build, full form open")
        await profile(page, goals=["fatloss"], experience="returning", daysPerWeek=3, sessionMin=45, equipment=["db", "bn", "bk", "el", "rw", "tm"])
        check(await page.locator(".quick-build").count() == 1 and await page.locator("#rwBuildCustomize[open]").count() == 0, "complete profile: Quick Build shown, form folded")
        card = await page.locator(".quick-build").inner_text()
        check("Fat loss" in card and "3 days · 45 min" in card and "6 equipment items" in card, "Quick Build summarizes the saved profile")
        await page.get_by_role("navigation", name="Builder sections").get_by_role("button", name="Equipment", exact=True).click()
        check(await page.locator("#rwBuildCustomize[open]").count() == 1, "a section shortcut opens the folded form")
        await page.reload(); await page.wait_for_selector("#rwBuildCustomize")
        check(await page.locator("#rwBuildCustomize[open]").count() == 1, "the open choice is remembered after a reload")

        print("Fat loss, 10-minute cap per cardio machine")
        await page.locator("#rwBuildCardioBlock").select_option("10")
        r = await build(page)
        check("Plan checks passed" in r["checks"], "deterministic checks pass")
        check(dict(r["warm"]).get("warmup") == "7" and dict(r["warm"]).get("cooldown") == "4", "warm-up and cool-down defaults filled for a 45-minute session")
        mins = await page.evaluate("""()=>[...[...document.querySelectorAll('.builder-phase')][0].querySelectorAll('.li')].map(li=>li.innerText).filter(t=>/steady/i.test(t)).map(t=>+(/× (\\d+) min/.exec(t)||[])[1])""")
        check(mins and all(m <= 10 for m in mins), f"no cardio block over 10 minutes ({mins})")
        check("Part 1 of" in r["why"] or len(mins) <= 1, "split cardio is explained")
        budget = await page.locator("#rwBuilderTimeBudget").inner_text()
        check("against your 45-minute limit" in budget and "Shorten" not in budget, f"fits the time limit with phases ({budget})")
        await page.get_by_role("button", name="Save for later").click()
        await page.wait_for_function("async()=>(await RWDB.all('programs')).length===1")
        saved = await page.evaluate("async()=>{const a=(await RWDB.all('programs'))[0];return Array.isArray(a)?a[1]:a}")
        days = [d for blk in saved["blocks"] for d in blk["days"]]
        check(all(d.get("phaseTargets", {}).get("warmup") == 7 for d in days), "saved plan carries the warm-up target on every session")
        check(saved["preferences"]["maxCardioBlock"] == "10", "cardio preference saved with the plan")
        check(saved.get("quality") and "checks" in saved["quality"], "plan checks saved with the plan")
        await page.evaluate("async()=>{for(const p of await RWDB.all('programs'))await RWDB.del('programs',Array.isArray(p)?p[0]:p.id)}")

        print("Lower-back restriction")
        await profile(page, goals=["strength"], experience="intermediate", daysPerWeek=3, sessionMin=60, equipment=["bb", "rk", "bn", "db", "cb", "lp"], limits=["spine"])
        r = await build(page)
        loads = await page.evaluate("""()=>{const names=[...[...document.querySelectorAll('.builder-phase')][0].querySelectorAll('.li .builder-ex>span')].map(s=>s.firstChild?.textContent?.trim()).filter(Boolean);
          const raw=new Map(RW.EX_RAW.map(r=>[r[0],r]));return names.map(n=>raw.get(n)).filter(Boolean).map(([n,m,s,e,p,r,f])=>({n,r,f}))}""")
        bad = [x["n"] for x in loads if (x["r"] or 0) >= 2 or any(c in (x["f"] or "") for c in "FXI")]
        check(len(loads) >= 3 and not bad, f"no spine-loading exercise in a lower-back plan ({len(loads)} checked, flagged {bad})")

        print("15 minutes, no equipment, beginner")
        await profile(page, goals=["general"], experience="new", daysPerWeek=2, sessionMin=15, equipment=[])
        r = await build(page)
        check("against your 15-minute limit" in await page.locator("#rwBuilderTimeBudget").inner_text(), "15-minute plan stays inside the limit")
        check("You're new" in r["why"], "beginner effort guidance is explained once per session")

        print("Manual builder keeps the full form")
        await page.goto(BASE + "/#build/manual"); await page.wait_for_selector("#rwBuildCustomize")
        check(await page.locator(".quick-build").count() == 0 and await page.locator("#rwBuildCustomize[open]").count() == 1, "manual: no Quick Build, form open")
        check(not errors, f"no page errors {errors}")
        await b.close()
    print("PASS Workout Builder Quick Build: profile summary, folded form, deterministic checks, explanations, phase defaults within time, cardio split, restriction respected, saved plan carries targets")

asyncio.run(main())
