"""Long programs (builder directive §14): 16- and 24-week plans cycle five training weeks with a recovery-and-
reassessment week, cover every week exactly once, keep the same exercises across phases so logged
performance carries forward, and save with the right length. Synthetic data, no network."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
GYM = ["bb", "rk", "bn", "db", "cb", "mc", "pb", "lp"]

async def main():
    errors = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(10000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/"); await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate("""async gym=>{const {S}=window.__rw.state;Object.assign(S.profile,{goals:['strength'],experience:'intermediate',daysPerWeek:4,sessionMin:60,equipment:gym,limits:[],avoid:''});await RWDB.put('kv','state',S);}""", GYM)
        expected = {16: [("Foundation", [1, 2, 3, 4, 5]), ("Recovery and reassessment 1", [6]), ("Build 2", [7, 8, 9, 10, 11]), ("Recovery and reassessment 2", [12]), ("Progression and review", [13, 14, 15, 16])],
                    24: [("Foundation", [1, 2, 3, 4, 5]), ("Recovery and reassessment 1", [6]), ("Build 2", [7, 8, 9, 10, 11]), ("Recovery and reassessment 2", [12]), ("Build 3", [13, 14, 15, 16, 17]), ("Recovery and reassessment 3", [18]), ("Progression and review", [19, 20, 21, 22, 23, 24])]}
        for weeks, phases in expected.items():
            await page.goto(BASE + "/#today"); await page.goto(BASE + "/#build"); await page.wait_for_selector("#rwBuildCustomize")
            if not await page.locator("#rwBuildCustomize[open]").count(): await page.locator("#rwBuildCustomize > summary").click()
            await page.locator("#rwBuildWeeks").select_option(str(weeks))
            await page.get_by_role("button", name="Build my program", exact=True).click()
            await expect(page.get_by_role("heading", name="Review your plan")).to_be_visible()
            await expect(page.locator(".builder-preview .builder-metrics dd").first).to_have_text(str(weeks))
            previous = await page.evaluate("()=>window.__rw.state.S.activeProgramId || null")
            await page.get_by_role("button", name="Save & start plan").click()
            # Wait for the actual handoff to Today before starting the next build.
            # Read the active ID and its saved blocks from a single snapshot.
            await page.wait_for_function("""previous=>{
                const {S,PROGS}=window.__rw.state;
                return location.hash==="#today" && S.activeProgramId && S.activeProgramId!==previous && !!PROGS[S.activeProgramId];
            }""", arg=previous)
            saved = await page.evaluate("""async()=>{
                const {S}=window.__rw.state, active=S.activeProgramId;
                const st=await RWDB.get('kv','state');
                const p=await RWDB.get('programs',st.activeProgramId);
                return {active,storedId:st.activeProgramId,id:p.id,weeks:p.weeksTotal,
                    blocks:p.blocks.map(b=>[b.name,b.weeks]),
                    ids:p.blocks.map(b=>b.days.map(d=>d.items.map(i=>i.exId).join()).join('|'))};
            }""")
            assert saved["id"] == saved["storedId"] == saved["active"] != previous
            assert saved["weeks"] == weeks, (weeks, saved["weeks"])
            got = [(n, w) for n, w in saved["blocks"]]
            assert got == [(n, w) for n, w in phases], (weeks, got)
            assert len(set(saved["ids"])) == 1, "phases should keep the same exercises"
            covered = sorted(w for _, ws in got for w in ws)
            assert covered == list(range(1, weeks + 1)), covered
        await browser.close()
    assert not errors, errors
    print("PASS Long programs: 16 and 24 weeks cycle training and recovery weeks, cover every week once, keep exercises, save the right length")

asyncio.run(main())
