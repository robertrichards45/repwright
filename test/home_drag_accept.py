"""Playwright browser acceptance for click-and-drag Home screen organization (mouse + touch)."""
from pathlib import Path
from playwright.sync_api import sync_playwright

source = Path("public/app.js").read_text(encoding="utf-8")
logic = source[source.index("const TODAY_PRIMARY_CARDS ="):source.index("// Drag the middle tabs")]

with sync_playwright() as pw:
    browser = pw.chromium.launch(args=["--no-sandbox"])
    page = browser.new_page(has_touch=True, viewport={"width": 390, "height": 844})
    page.set_content("""
      <style>
        body{margin:0;padding:12px;font:16px system-ui}
        .today-primary,.today-secondary{display:grid;gap:12px;margin-bottom:16px}
        section{height:80px;padding:10px;border:1px solid #666;border-radius:12px;box-sizing:border-box}
        .today-drag-bar{height:44px;touch-action:none}
      </style>
      <div class="today-primary"></div>
      <div class="today-secondary"></div>
    """)
    page.add_script_tag(content="""
      let S = { settings: { dashboardLayout: { order: ['recovery','reminders','progress'], hidden: ['nutrition','phases'], primaryOrder: ['workout','coach'] } } };
      let saves = 0, fail = false, clicked = 0;
      const esc = v => String(v ?? '');
      const warnSave = () => {};
      async function saveState() { if (fail) throw Error('offline'); saves++; }
    """ + logic + """
      function render() {
        const l = todayLayout();
        const pRoot = document.querySelector('.today-primary');
        const sRoot = document.querySelector('.today-secondary');
        pRoot.innerHTML = l.primaryOrder.map(id => tagTodayCard(id, '<section><b>'+id+'</b> <button type="button" onclick="clicked++">Open</button></section>', 'data-today-primary', id)).join('');
        sRoot.innerHTML = l.order.filter(id => !l.hidden.includes(id) && ['recovery','reminders','progress'].includes(id))
          .map(id => tagTodayCard(id, '<section><b>'+id+'</b> <button type="button" onclick="clicked++">Action</button></section>', 'data-today-card', id)).join('');
        bindHomeCardDrag(pRoot, { selector: '[data-today-primary]', attr: 'todayPrimary', gripSelector: '[data-home-grip]', gripOnly: false, getKeys: () => todayLayout().primaryOrder, commit: next => saveDraggedTodayLayout('primary', next) });
        bindHomeCardDrag(sRoot, { selector: '[data-today-card]', attr: 'todayCard', gripSelector: '[data-home-grip]', gripOnly: false, getKeys: () => todayLayout().order, commit: next => saveDraggedTodayLayout('secondary', next) });
      }
      render();
    """)

    # 1. Mouse click-and-drag Coach above Workout in primary cards
    coach_box = page.locator('[data-today-primary="coach"]').bounding_box()
    workout_box = page.locator('[data-today-primary="workout"]').bounding_box()
    page.mouse.move(coach_box["x"] + coach_box["width"] - 20, coach_box["y"] + coach_box["height"] / 2)
    page.mouse.down()
    page.mouse.move(workout_box["x"] + workout_box["width"] - 20, workout_box["y"] + 10, steps=10)
    page.mouse.up()
    assert page.evaluate("todayLayout().primaryOrder") == ["coach", "workout"]
    assert page.evaluate("saves === 1")

    # 2. Mouse click-and-drag Progress above Recovery in secondary cards
    prog_box = page.locator('[data-today-card="progress"]').bounding_box()
    rec_box = page.locator('[data-today-card="recovery"]').bounding_box()
    page.mouse.move(prog_box["x"] + prog_box["width"] - 20, prog_box["y"] + prog_box["height"] / 2)
    page.mouse.down()
    page.mouse.move(rec_box["x"] + rec_box["width"] - 20, rec_box["y"] + 10, steps=10)
    page.mouse.up()
    assert page.evaluate("todayLayout().order.slice(0, 3)") == ["progress", "recovery", "reminders"]
    assert page.evaluate("saves === 2")

    # 3. Clicking a button inside a Home card still clicks cleanly without dragging
    page.locator('[data-today-card="progress"] button').click()
    assert page.evaluate("clicked === 1 && saves === 2")

    # 4. Touch long-press drag moves Reminders to the top
    session = page.context.new_cdp_session(page)
    rem_box = page.locator('[data-today-card="reminders"]').bounding_box()
    top_box = page.locator('[data-today-card="progress"]').bounding_box()
    tx = rem_box["x"] + rem_box["width"] - 20
    def touch(event, y):
        session.send("Input.dispatchTouchEvent", dict(
            type=event,
            touchPoints=[] if event in ("touchEnd", "touchCancel") else [dict(x=tx, y=y)]
        ))
    touch("touchStart", rem_box["y"] + rem_box["height"] / 2)
    page.wait_for_timeout(410)
    touch("touchMove", top_box["y"] + 10)
    touch("touchEnd", top_box["y"] + 10)
    page.wait_for_timeout(80)
    assert page.evaluate("todayLayout().order.slice(0, 3)") == ["reminders", "progress", "recovery"]
    assert page.evaluate("saves === 3")

    # 5. Failed save rolls back order cleanly
    page.evaluate("fail = true")
    rec_box = page.locator('[data-today-card="recovery"]').bounding_box()
    top_box = page.locator('[data-today-card="reminders"]').bounding_box()
    page.mouse.move(rec_box["x"] + rec_box["width"] - 20, rec_box["y"] + rec_box["height"] / 2)
    page.mouse.down()
    page.mouse.move(top_box["x"] + top_box["width"] - 20, top_box["y"] + 10, steps=10)
    page.mouse.up()
    assert page.evaluate("todayLayout().order.slice(0, 3)") == ["reminders", "progress", "recovery"]
    assert page.evaluate("saves === 3")

    browser.close()
