"""BR3-18: the plan editor's sticky action bar stays one row (Save + Cancel) at the largest text size on a small phone,
so it does not cover the form; Duplicate is still reachable below."""
import asyncio, os, sys
from playwright.async_api import async_playwright
BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async (ts) => {
  const dow = new Date().getDay();
  await RWDB.put('programs','pe',{id:'pe', name:'P', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[{dow, name:'Upper A', items:[{exId:'barbell-bench-press', kind:'main', sets:3, reps:'5', rest:90}]}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'pe', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  st.settings.textSize = ts; await RWDB.put('kv','state', st); }"""
async def main():
    fails = []
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for (w, h, ts) in [(375, 667, "largest"), (390, 844, "standard"), (430, 932, "larger")]:
            ctx = await b.new_context(viewport={"width": w, "height": h}, is_mobile=True, has_touch=True)
            await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
            pg = await ctx.new_page(); pg.set_default_timeout(6000)
            await pg.goto(BASE + "/#today")
            await pg.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
            await pg.evaluate(SEED, ts); await pg.reload()
            await pg.get_by_role("navigation", name="Workout shortcuts").get_by_role("link",name="Plans",exact=True).click()
            edit = pg.locator('main a[href^="#edit/"]').first
            await edit.evaluate("(link) => link.scrollIntoView({block:'center'})")
            await edit.click(); await pg.wait_for_timeout(500)
            bar = await pg.evaluate("() => { const b = document.querySelector('.sticky-actions'); const r = b.getBoundingClientRect(); return {h: r.height, btns: [...b.querySelectorAll('.btn')].map(x => x.textContent.trim()), tops: [...new Set([...b.querySelectorAll('.btn')].map(x => Math.round(x.getBoundingClientRect().top)))]}; }")
            label = f"{w}x{h} {ts}"
            # Add joined Save and Cancel in the pinned row so exercises can be added without scrolling (owner,
            # 2026-12-29); the row and height limits below still apply.
            if bar["btns"] != ["Add", "Save changes", "Cancel"]: fails.append(f"{label}: sticky buttons {bar['btns']}")
            if len(bar["tops"]) != 1: fails.append(f"{label}: sticky bar wraps to {len(bar['tops'])} rows")
            if bar["h"] > h * 0.13: fails.append(f"{label}: sticky bar {bar['h']:.0f}px is over 13% of the screen")
            await pg.locator("[data-act=edDup]").scroll_into_view_if_needed()
            if not await pg.locator("[data-act=edDup]").is_visible(): fails.append(f"{label}: Duplicate not reachable")
            await pg.locator("#ed_name, input[data-ed=name], main input").first.fill("Upper A2")
            await pg.locator("[data-act=edSave]").click(); await pg.wait_for_timeout(500)
            saved = await pg.evaluate("async () => (await RWDB.get('programs','pe')).blocks[0].days[0].name")
            if saved != "Upper A2": fails.append(f"{label}: save from sticky bar did not persist ({saved!r})")
            print(f"{label}: bar {bar['h']:.0f}px rows {len(bar['tops'])} saved={saved!r}")
            await ctx.close()
        await b.close()
    if fails: print("FAIL", *fails, sep="\n  "); sys.exit(1)
    print("plan_editor_actions_accept: PASS")
asyncio.run(main())
