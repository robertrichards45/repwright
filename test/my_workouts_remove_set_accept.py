"""My workouts: remove a set with a tap, as on the iPhone (touch, phone-sized and unfolded widths). The middle set goes,
the sets either side keep their weights and reps (including one still being typed), the last set can't be removed (the
exercise's own remove does that), and the removal survives Save and reopening. Chromium, or WebKit with
REPWRIGHT_BROWSER=webkit. Synthetic data on this device only; external hosts blocked."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ENGINE = os.environ.get("REPWRIGHT_BROWSER", "chromium")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
EX = "Leg press"


async def run(browser, width, height):
    ctx = await browser.new_context(viewport={"width": width, "height": height}, has_touch=True, is_mobile=ENGINE != "firefox",
                                    service_workers="block")
    await ctx.route("**/*", lambda r: r.abort() if not r.request.url.startswith(BASE + "/") else r.continue_())
    page = await ctx.new_page(); page.set_default_timeout(8000)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE + "/#workouts")
    await page.wait_for_function("()=>window.__brLaunch?.isReady?.()!==false && !!window.RWMyWorkouts", timeout=45000)
    await page.wait_for_timeout(400)
    await page.locator(".my-workouts").get_by_role("link", name="New workout").tap()
    await expect(page.get_by_role("heading", name="New workout")).to_be_visible()
    await page.get_by_label("Workout name").fill(f"Legs {width}")
    await page.get_by_role("button", name="Add exercises").tap()
    sh = page.locator("#sheet")
    await sh.locator("#pickQ").fill("leg press")
    box = sh.locator("#pickSafe")
    if await box.count() and await box.is_checked(): await box.uncheck()
    await sh.locator("[data-pick]").filter(has_text=re.compile("^Leg press", re.I)).first.tap()
    # The picker stays open to add several at once (owner request 2026-12-29); Done closes it.
    await sh.locator("#pickDone").tap()
    sets = page.locator(".myw-ex .myw-set")
    await expect(sets).to_have_count(3)
    weight = lambda i: page.get_by_role("textbox", name=re.compile(f"^Weight for set {i} of"))
    reps = lambda i: page.get_by_role("textbox", name=re.compile(f"^Reps for set {i} of"))
    for i, (w, r) in enumerate([("100", "10"), ("110", "8"), ("120", "6")], 1):
        await weight(i).fill(w); await reps(i).fill(r)
    # Still typing in set 3 (keyboard up) when the tap on set 2's remove button comes.
    await reps(3).tap(); await page.keyboard.press("End"); await page.keyboard.type("0")
    remove2 = page.get_by_role("button", name="Remove set 2", exact=True)
    await expect(remove2).to_be_visible(); await expect(remove2).to_be_enabled()
    await remove2.tap()
    await expect(sets).to_have_count(2)
    assert [await weight(1).input_value(), await reps(1).input_value(), await weight(2).input_value(), await reps(2).input_value()] == ["100", "10", "120", "60"]
    print(f"  ok {width}px: tapping a set's remove button takes that set off; the others keep their numbers, even one still being typed")
    # Undo puts the removed set back in place with its numbers.
    await page.get_by_role("button", name="Remove set 1", exact=True).tap()
    await expect(sets).to_have_count(1)
    await page.get_by_label("Workout name").fill(f"Legs {width} renamed")  # typed while the Undo toast is showing
    await page.locator(".toast").get_by_role("button", name=re.compile("Undo")).tap()
    await expect(sets).to_have_count(2)
    assert [await weight(1).input_value(), await reps(1).input_value()] == ["100", "10"]
    assert await page.get_by_label("Workout name").input_value() == f"Legs {width} renamed", "Undo keeps a name typed after the removal"
    await page.get_by_label("Workout name").fill(f"Legs {width}")
    print(f"  ok {width}px: Undo after removing puts the same set back where it was")
    # Swipe left on a set (like Strong). A short drag, or one that starts in a weight box, removes nothing.
    async def swipe(selector, dx):
        # WebKit on Linux has Touch but refuses to construct one from script ("Illegal constructor"); there the swipe
        # can't be synthesized and is covered by the Chromium run. The tap, Undo and save checks still run in WebKit.
        return await page.evaluate("""([sel,dx])=>{const el=document.querySelector(sel);if(!el||typeof Touch!=='function')return false;
          try{new Touch({identifier:0,target:el,clientX:0,clientY:0});}catch{return false;}
          const r=el.getBoundingClientRect(),x=r.left+r.width*0.8,y=r.top+r.height/2;
          const t=(cx)=>new Touch({identifier:1,target:el,clientX:cx,clientY:y,pageX:cx,pageY:y});
          const fire=(type,cx)=>el.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,touches:type==='touchend'?[]:[t(cx)],changedTouches:[t(cx)]}));
          fire('touchstart',x);for(let i=1;i<=6;i++)fire('touchmove',x+dx*i/6);fire('touchend',x+dx);return true}""", [selector, dx])
    if await swipe('.myw-ex .myw-set[data-ri="1"] .mute', -40):
        await page.wait_for_timeout(300); await expect(sets).to_have_count(2)
        await swipe('.myw-ex .myw-set[data-ri="1"] input[data-wb="w"]', -160)
        await page.wait_for_timeout(300); await expect(sets).to_have_count(2)
        await swipe('.myw-ex .myw-set[data-ri="1"] .mute', -160)
        await expect(sets).to_have_count(1)
        assert [await weight(1).input_value(), await reps(1).input_value()] == ["100", "10"]
        print(f"  ok {width}px: swiping a set left removes it; a short drag or one that starts in a box doesn't")
    else:
        print(f"  skip {width}px: this browser can't synthesize touch swipes")
        await page.get_by_role("button", name="Remove set 2", exact=True).tap()
        await expect(sets).to_have_count(1)
    await expect(page.get_by_role("button", name="Remove set 1", exact=True)).to_be_disabled()
    print(f"  ok {width}px: the last set stays (remove the exercise instead)")
    await page.get_by_role("button", name="Add set").tap(); await page.get_by_role("button", name="Add set").tap()
    await expect(sets).to_have_count(3)
    await page.get_by_role("button", name="Remove set 3", exact=True).tap()
    await page.get_by_role("button", name="Save workout").tap()
    count = 0
    for _ in range(40):  # an async predicate's Promise counts as truthy to wait_for_function, so poll here
        count = await page.evaluate(f"""async()=>{{const v=(await RWDB.get('kv','myWorkouts'))?.list||[];
          const w=v.find(x=>x.name==='Legs {width}');return w?w.exercises[0].rows.length:0}}""")
        if count: break
        await page.wait_for_timeout(150)
    assert count == 2, count
    await page.goto(BASE + "/#workouts"); await page.reload()
    await page.wait_for_function("()=>!!window.RWMyWorkouts", timeout=45000)
    await page.locator(".my-workouts").get_by_role("link", name=re.compile(f"^Edit Legs {width}")).first.tap()
    await expect(page.locator(".myw-ex .myw-set")).to_have_count(2)
    print(f"  ok {width}px: the removal is saved and still there after reopening the workout")
    assert not errors, errors
    await ctx.close()


async def main():
    async with async_playwright() as p:
        kind = getattr(p, ENGINE)
        browser = await kind.launch(**({"executable_path": CHROMIUM} if CHROMIUM and ENGINE == "chromium" else {}))
        await run(browser, 390, 844)      # folded / regular iPhone
        await run(browser, 1148, 808)     # unfolded
        await browser.close()
    print(f"PASS my_workouts_remove_set_accept ({ENGINE})")

asyncio.run(main())
