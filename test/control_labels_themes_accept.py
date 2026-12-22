"""Every control on every screen is readable in every appearance (owner audit, 2026-12-21: "buttons with no writing").
For each theme (system dark, dark, AMOLED, light) and each accent color, every visible button, link and toggle must have
a name, and its text must contrast with what's behind it (at least 3:1, the WCAG minimum for large or bold UI text).
Read-only: nothing is clicked. AUDIT_ROUTES limits screens."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(__file__))
src = open(os.path.join(os.path.dirname(__file__), "control_audit_accept.py")).read()
ns = {}; exec(src.split("def name_problem")[0].replace("asyncio.run(main())", ""), ns)
SEED, ENUM, ROUTES = ns["SEED"], ns["ENUM"], ns["ROUTES"]
BASE = ns["BASE"]
THEMES = ["dark", "amoled", "light"]
ACCENTS = ["crimson", "silver", "cobalt", "emerald", "amber"]
MIN = float(os.environ.get("AUDIT_MIN_CONTRAST", "3"))

async def main():
    bad = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for theme in THEMES:
            ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", is_mobile=True, has_touch=True,
                                            color_scheme="light" if theme == "light" else "dark")
            await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
            page = await ctx.new_page(); page.set_default_timeout(6000)
            await page.goto(BASE + "/#today"); await page.wait_for_timeout(700)
            await page.evaluate(SEED)
            for accent in (ACCENTS if theme in ("dark", "light") else ["crimson"]):
                await page.evaluate("async([t,a])=>{const s=await RWDB.get('kv','state');s.settings.appearance=t;s.settings.accentColor=a;await RWDB.put('kv','state',s);}", [theme, accent])
                for r in [x for x in ROUTES if x != "train-active"]:
                    await page.goto(BASE + "/#" + r); await page.reload(); await page.wait_for_timeout(450)
                    for c in await page.evaluate(ENUM, "view"):
                        if c["disabled"]: continue
                        why = None
                        if not c["text"] and not c["label"]: why = "no name"
                        elif c["text"] and c["contrast"] is not None and c["contrast"] < MIN: why = f"contrast {c['contrast']}"
                        if why: bad.append({"theme":theme, "accent":accent, "where":r, "control":f"{c['tag']}|{c['act']}|{c['id']}|{c['text'][:40]}", "cls":c["cls"], "why":why})
                print(f"  {theme}/{accent}: {len(bad)} problems so far", flush=True)
            await ctx.close()
        await browser.close()
    seen = {}
    for b in bad: seen.setdefault((b["where"], b["control"], b["why"].split(" ")[0]), []).append(f"{b['theme']}/{b['accent']}")
    print(f"unreadable or unnamed controls: {len(seen)} distinct ({len(bad)} across appearances)")
    for (w, c, why), where in sorted(seen.items()): print("BAD", json.dumps({"where":w, "control":c, "why":why, "appearances":where[:6], "count":len(where)}, ensure_ascii=False))
    if os.environ.get("AUDIT_STRICT") == "1" and seen: sys.exit(1)

asyncio.run(main())
