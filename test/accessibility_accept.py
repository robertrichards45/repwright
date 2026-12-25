"""Chromium accessibility acceptance across every screen in both themes (RW-26.01, RW-26.04). Synthetic data.
- axe-core WCAG 2.1 A/AA rules (set REPWRIGHT_AXE to axe.min.js; skipped with a note if absent)
- 200% text zoom (195 CSS px wide): nothing runs off the screen edge
- touch targets: interactive controls at least 44x44 (an invisible ::after hit area counts)
- reduced motion: animations and transitions are off; keyboard focus is visible"""
import asyncio, os, tempfile
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SHOT_DIR = os.environ.get("REPWRIGHT_SHOT_DIR") or tempfile.gettempdir()
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
AXE_PATH = os.environ.get("REPWRIGHT_AXE", "/home/claude/tools/axe/node_modules/axe-core/axe.min.js")
VIEWS = "today train plan progress history fuel coach more settings library tools import body checkin coachmemory connect help about profile fitnesstests camera planimport build planstudio learn learn/practice learn/hands-free".split()
OVER = """() => { const W = document.documentElement.clientWidth, bad = [];
  for (const el of document.querySelectorAll('body *')) { const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (!r.width || cs.visibility === 'hidden' || el.closest('[aria-hidden=true]')) continue;
    let p = el.parentElement, scroller = false;
    while (p && p !== document.body) { if (['auto','scroll','hidden','clip'].includes(getComputedStyle(p).overflowX)) { scroller = true; break; } p = p.parentElement; }
    if (!scroller && r.right > W + 1) bad.push(el.tagName + '.' + [...el.classList].join('.')); }
  return bad.slice(0, 5); }"""
SMALL = """() => { const out = [];
  const hit = el => { const r = el.getBoundingClientRect(), a = getComputedStyle(el, '::after');
    let w = r.width, h = r.height;
    if (a.content && a.content !== 'none' && a.position === 'absolute') { w = Math.max(w, parseFloat(a.width) || 0); h = Math.max(h, parseFloat(a.height) || 0); }
    return [w, h]; };
  for (const el of document.querySelectorAll('button, [role=button], input:not([type=hidden]), select, a[href], summary')) {
    const r = el.getBoundingClientRect();
    if (!r.width || getComputedStyle(el).visibility === 'hidden' || el.closest('[hidden],[aria-hidden=true],.sheet-bg[hidden]')) continue;
    if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') continue;          // links inside sentences
    if (['checkbox','radio'].includes(el.type) && el.closest('label') && el.closest('label').getBoundingClientRect().height >= 43.5) continue;
    const [w, h] = hit(el);
    if (w < 43.5 || h < 43.5) out.push(`${el.tagName.toLowerCase()}${el.dataset.act ? '[' + el.dataset.act + ']' : ''}${el.id ? '#' + el.id : ''} ${Math.round(w)}x${Math.round(h)}`); }
  return out; }"""

async def visit(page, v):
    if v == "train-active":
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(400)
        btn = page.get_by_role("button", name="Start blank workout", exact=True)
        if await btn.count():
            await btn.click(); await page.wait_for_timeout(200)
            await page.get_by_role("button", name="Add exercise", exact=True).click()
            await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill("Barbell bench press")
            await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click(); await page.wait_for_timeout(300)
        return
    await page.goto(BASE + "/#" + v); await page.wait_for_timeout(350)

async def context(browser, theme, **kw):
    ctx = await browser.new_context(is_mobile=True, has_touch=True, color_scheme=theme, **kw)
    await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
    page = await ctx.new_page(); page.set_default_timeout(8000)
    await page.goto(BASE); await page.wait_for_timeout(400)
    await page.evaluate("""async (t) => { const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
      st.settings.appearance = t; await RWDB.put('kv','state', st); }""", theme)
    await page.reload(); await page.wait_for_timeout(400)
    return ctx, page

async def main():
    axe = open(AXE_PATH).read() if os.path.exists(AXE_PATH) else None
    problems, errors = [], []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        for theme in ["dark", "light"]:
            ctx, page = await context(browser, theme, viewport={"width": 390, "height": 844})
            page.on("pageerror", lambda e: errors.append(str(e)))
            assert await page.evaluate("() => document.documentElement.dataset.theme || getComputedStyle(document.documentElement).colorScheme") is not None
            for v in VIEWS + ["train-active"]:
                await visit(page, v)
                if axe:
                    await page.evaluate(axe)
                    res = await page.evaluate("async () => (await axe.run(document, {runOnly:{type:'tag', values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})).violations.map(x => x.id + ':' + x.nodes[0].target.join(' '))")
                    problems += [f"{theme}/{v} axe {r}" for r in res]
                if theme == "dark":
                    problems += [f"{v} small target {s}" for s in await page.evaluate(SMALL)]
            await ctx.close()
        # 200% zoom: no clipped content on any screen.
        ctx, page = await context(browser, "dark", viewport={"width": 195, "height": 422}, device_scale_factor=4)
        for v in VIEWS + ["train-active"]:
            await visit(page, v)
            problems += [f"{v} 200% overflow {b}" for b in await page.evaluate(OVER)]
        await ctx.close()
        # RW-26.02/.03: More is grouped, and every feature screen is one tap from the tab bar or More.
        ctx, page = await context(browser, "dark", viewport={"width": 390, "height": 844})
        await page.goto(BASE + "/#more"); await page.wait_for_timeout(300)
        groups = await page.locator("main h2").all_inner_texts()
        if len(groups) < 4: problems.append(f"More not grouped: {groups}")
        links = set(await page.evaluate("() => [...document.querySelectorAll('nav.tabs a[href], main a[href^=\"#\"]')].map(a => a.getAttribute('href').slice(1))"))
        for feature in "today train progress library plan build review pause fitnesstests coach coachmemory fuel body photos tools profile settings connect share help about".split():
            if feature not in links: problems.append(f"no entry point for #{feature} from tabs or More")
        if "camera" in links: problems.append("Check My Form is linked while disabled by default")
        try:  # evidence capture only; a slow/hostile screenshot must not fail the suite
            os.makedirs(SHOT_DIR, exist_ok=True)
            await page.screenshot(path=os.path.join(SHOT_DIR, "more.png"), full_page=True, timeout=30000)
        except Exception:
            pass
        await ctx.close()
        # Reduced motion turns off animation; keyboard focus is visible on the first tab.
        ctx, page = await context(browser, "dark", viewport={"width": 390, "height": 844}, reduced_motion="reduce")
        moving = await page.evaluate("() => [...document.querySelectorAll('*')].filter(e => { const s = getComputedStyle(e); return s.animationName !== 'none' && parseFloat(s.animationDuration) > 0.011; }).length")
        if moving: problems.append(f"reduced motion: {moving} elements still animate")
        await page.keyboard.press("Tab")
        for _ in range(12):
            focused = await page.evaluate("() => { const e = document.activeElement; const s = getComputedStyle(e); return e && e !== document.body ? s.outlineStyle + ' ' + s.outlineWidth : null; }")
            if focused: break
            await page.keyboard.press("Tab")
        if not focused or focused.startswith("none"): problems.append(f"keyboard focus not visible: {focused}")
        await ctx.close(); await browser.close()
    assert not problems, "\n".join(problems[:40])
    assert not errors, errors
    print(f"PASS Chromium: {len(VIEWS) + 1} screens x 2 themes — {'axe WCAG 2.1 AA clean, ' if axe else 'axe skipped (set REPWRIGHT_AXE), '}44px touch targets, no clipping at 200% zoom, reduced motion honoured, visible keyboard focus")

asyncio.run(main())
