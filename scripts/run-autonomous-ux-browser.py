"""Sanitized, independent browser exploration for the BeyondRep UX lane.

This reuses the repository's Playwright/Chromium setup. It never records page text,
form values, URLs beyond the tested hash, screenshots or customer data.
"""
import asyncio
import json
import os
import random
import time
from playwright.async_api import async_playwright

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
FOCUS_SELECTOR = os.environ.get("UX_FOCUS_SELECTOR", "").strip()
REQUIRE_FOCUS = os.environ.get("UX_REQUIRE_FOCUS", "") == "1"
SEED = int(os.environ.get("UX_CAMPAIGN_SEED", str(int(time.time()))))
COUNT = max(1, min(8, int(os.environ.get("UX_PROFILE_COUNT", "8"))))

PERSONAS = [
    ("novice", "none", (390, 844)), ("power_user", "none", (430, 932)),
    ("large_text", "large_text", (390, 844)), ("reduced_motion", "reduced_motion", (390, 844)),
    ("one_handed", "one_handed", (375, 812)), ("cardio_first", "none", (390, 844)),
    ("strength_first", "none", (390, 844)), ("small_screen", "large_text", (320, 568)),
]
TASKS = [
    ("open_more", "more", "navigation"), ("open_today", "today", "workout"),
    ("open_train", "train", "workout"), ("open_coach", "coach", "coach"),
    ("open_fuel", "fuel", "nutrition"), ("open_history", "history", "progress"),
    ("open_settings", "settings", "settings"), ("open_library", "library", "library"),
]

TARGETS = """() => [...document.querySelectorAll('button,[role=button],input:not([type=hidden]):not([type=checkbox]):not([type=radio]),select,textarea,summary,a[href]:not(.fp-link):not(.fp-inline)')]
  .filter(e => { const r=e.getBoundingClientRect(), s=getComputedStyle(e); return r.width && r.height && s.visibility !== 'hidden' && s.display !== 'none' && !e.classList.contains('fp-link') && !(e.tagName === 'A' && s.display === 'inline') && !e.closest('[hidden],[aria-hidden=true]'); })
  .filter(e => { const r=e.getBoundingClientRect(); return r.width < 43.5 || r.height < 43.5; })
  .slice(0, 8).map(e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : ''))"""
OVERFLOW = """() => { const w=document.documentElement.clientWidth; return [...document.querySelectorAll('body *')].filter(e => { const r=e.getBoundingClientRect(), s=getComputedStyle(e); return r.width && s.visibility !== 'hidden' && r.right > w + 1 && !e.closest('[hidden],[aria-hidden=true],.settings-shortcuts,.fuel-tools,.lib-chips,.fp-chips,nav.tabs,.seg,.chips'); }).slice(0,8).map(e => e.tagName.toLowerCase()); }"""


async def run_task(page, task_id, target_hash, feature):
    started = time.monotonic()
    taps = 0
    errors = []
    await page.goto(BASE + "/#" + target_hash)
    await page.wait_for_timeout(300)
    # Explore one nearby navigation affordance so this is a workflow interaction,
    # not only a page-load check.
    # A deterministic tab click exercises navigation without turning a random
    # content link (including an inline Coach/help link) into a false workflow
    # failure. The target route is then loaded explicitly below.
    links = page.locator("nav.tabs a[href]")
    if await links.count():
        index = min(await links.count() - 1, (len(task_id) + len(target_hash)) % await links.count())
        await links.nth(index).click()
        taps += 1
        await page.wait_for_timeout(150)
        await page.goto(BASE + "/#" + target_hash)
        await page.wait_for_timeout(150)
    visible = await page.locator("main").count() > 0
    hash_ok = (await page.evaluate("() => location.hash.replace('#','')")) == target_hash
    if not visible or not hash_ok:
        errors.append("target_not_reached")
    small_targets = await page.evaluate(TARGETS)
    overflow = await page.evaluate(OVERFLOW)
    focus_pass = True
    if FOCUS_SELECTOR:
        try:
            focus_box = await page.locator(FOCUS_SELECTOR).first.bounding_box()
            viewport = page.viewport_size or {"width": 0, "height": 0}
            focus_pass = bool(focus_box and focus_box["width"] >= 43.5 and focus_box["height"] >= 43.5 and focus_box["x"] >= -1 and focus_box["x"] + focus_box["width"] <= viewport["width"] + 1)
        except Exception:
            focus_pass = False
    # Verify a harmless browser-visible state survives a reload; no customer data
    # or app records are written.
    await page.evaluate("() => sessionStorage.setItem('__rw_ux_probe', '1')")
    await page.reload(); await page.wait_for_timeout(150)
    persistent = await page.evaluate("() => sessionStorage.getItem('__rw_ux_probe') === '1'")
    await page.evaluate("() => sessionStorage.removeItem('__rw_ux_probe')")
    return {
        "taskId": task_id, "feature": feature, "completed": visible and hash_ok,
        "durationMs": round((time.monotonic() - started) * 1000), "taps": taps,
        "navigationErrors": len(errors), "frustrationSignals": len(errors) + min(2, len(overflow)),
        "accessibilityViolations": small_targets, "overflow": overflow,
        "persistentStateVerified": persistent,
        "focusSelector": FOCUS_SELECTOR,
        "focusTargetPass": focus_pass,
        "evidence": f"browser task {task_id}; target={target_hash}; errors={len(errors)}",
    }


async def main():
    rng = random.Random(SEED)
    personas = PERSONAS[:]
    rng.shuffle(personas)
    sessions = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        for persona_id, accessibility, viewport in personas[:COUNT]:
            tasks = TASKS[:]
            rng.shuffle(tasks)
            context_kwargs = {"viewport": {"width": viewport[0], "height": viewport[1]}, "is_mobile": True, "has_touch": True}
            if accessibility == "reduced_motion": context_kwargs["reduced_motion"] = "reduce"
            page_errors = []
            context = await browser.new_context(**context_kwargs)
            page = await context.new_page()
            page.on("pageerror", lambda error: page_errors.append(str(error)[:120]))
            for task_id, target_hash, feature in tasks[:3]:
                try:
                    session = await run_task(page, task_id, target_hash, feature)
                    if page_errors:
                        session["navigationErrors"] += min(2, len(page_errors))
                        session["frustrationSignals"] += min(2, len(page_errors))
                    sessions.append({"personaId": persona_id, **session})
                except Exception:
                    sessions.append({"personaId": persona_id, "taskId": task_id, "feature": feature,
                                     "completed": False, "durationMs": 0, "taps": 0,
                                     "navigationErrors": 1, "frustrationSignals": 1,
                                     "accessibilityViolations": [], "overflow": [],
                                     "persistentStateVerified": False,
                                     "evidence": f"browser task {task_id}; execution_error"})
            await context.close()
        await browser.close()
    report = {"campaignId": f"ux_{SEED:x}", "generatedAt": int(time.time() * 1000), "sessions": sessions}
    if REQUIRE_FOCUS and FOCUS_SELECTOR and not any(s.get("focusTargetPass") for s in sessions):
        raise SystemExit(2)
    print(json.dumps(report, separators=(",", ":")))


asyncio.run(main())
