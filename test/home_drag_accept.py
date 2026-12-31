"""Playwright browser acceptance for unified click-and-drag Home screen organization (1-col touch + 2-col desktop)."""
from pathlib import Path
from playwright.sync_api import sync_playwright

source = Path("public/app.js").read_text(encoding="utf-8")
logic = source[source.index("const TODAY_PRIMARY_CARDS ="):source.index("// Drag the middle tabs")]

with sync_playwright() as pw:
    browser = pw.chromium.launch(args=["--no-sandbox"])

    # 1. Mobile single-column: drag any card across primary/secondary + touch long-press + button guard + rollback
    page = browser.new_page(has_touch=True, viewport={"width": 390, "height": 844})
    page.set_content("""
      <style>
        body{margin:0;padding:12px;font:16px system-ui}
        .today-dashboard,.today-primary,.today-secondary{display:grid;gap:12px}
        section{height:80px;padding:10px;border:1px solid #666;border-radius:12px;box-sizing:border-box}
        .today-drag-bar{height:44px;touch-action:none}
      </style>
      <div class="today-dashboard"><div class="today-primary"></div><div class="today-secondary"></div></div>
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
        const visible = l.allOrder.filter(id => ['workout','coach','steps','recovery','progress'].includes(id));
        const dash = document.querySelector('.today-dashboard');
        const pRoot = dash.querySelector('.today-primary');
        const sRoot = dash.querySelector('.today-secondary');
        pRoot.innerHTML = visible.slice(0, 2).map(id => tagTodayCard(id, '<section><b>'+id+'</b> <button type="button" onclick="clicked++">Open</button></section>', 'data-today-card', id)).join('');
        sRoot.innerHTML = visible.slice(2).map(id => tagTodayCard(id, '<section><b>'+id+'</b> <button type="button" onclick="clicked++">Action</button></section>', 'data-today-card', id)).join('');
        bindHomeCardDrag(dash, { selector: '[data-today-card]', attr: 'todayCard', gripSelector: '[data-home-grip]', gripOnly: false, getKeys: () => todayLayout().allOrder, commit: next => saveDraggedTodayLayout('all', next) });
      }
      render();
    """)

    # Drag Progress (from secondary) all the way above Workout (in primary)
    prog_box = page.locator('[data-today-card="progress"]').bounding_box()
    work_box = page.locator('[data-today-card="workout"]').bounding_box()
    page.mouse.move(prog_box["x"] + prog_box["width"] - 20, prog_box["y"] + prog_box["height"] / 2)
    page.mouse.down()
    page.mouse.move(work_box["x"] + work_box["width"] - 20, work_box["y"] + 10, steps=12)
    page.mouse.up()
    order_after = page.evaluate("todayLayout().allOrder.filter(id => ['workout','coach','steps','recovery','progress'].includes(id))")
    assert order_after[0] == "progress" and order_after[1] == "workout", order_after
    assert page.evaluate("saves === 1")

    # Clicking a button inside a Home card still clicks cleanly without dragging
    page.locator('[data-today-card="progress"] button').click()
    assert page.evaluate("clicked === 1 && saves === 1")

    # Touch long-press drag moves Steps above Progress
    session = page.context.new_cdp_session(page)
    steps_box = page.locator('[data-today-card="steps"]').bounding_box()
    top_box = page.locator('[data-today-card="progress"]').bounding_box()
    tx = steps_box["x"] + steps_box["width"] - 20
    def touch(event, y):
        session.send("Input.dispatchTouchEvent", dict(
            type=event,
            touchPoints=[] if event in ("touchEnd", "touchCancel") else [dict(x=tx, y=y)]
        ))
    touch("touchStart", steps_box["y"] + steps_box["height"] / 2)
    page.wait_for_timeout(410)
    touch("touchMove", top_box["y"] + 10)
    touch("touchEnd", top_box["y"] + 10)
    page.wait_for_timeout(80)
    order_touch = page.evaluate("todayLayout().allOrder.filter(id => ['workout','coach','steps','recovery','progress'].includes(id))")
    assert order_touch[0] == "steps", order_touch
    assert page.evaluate("saves === 2")

    # Save failure rolls back cleanly
    page.evaluate("fail = true")
    rec_box = page.locator('[data-today-card="recovery"]').bounding_box()
    top_box = page.locator('[data-today-card="steps"]').bounding_box()
    page.mouse.move(rec_box["x"] + rec_box["width"] - 20, rec_box["y"] + rec_box["height"] / 2)
    page.mouse.down()
    page.mouse.move(top_box["x"] + top_box["width"] - 20, top_box["y"] + 10, steps=10)
    page.mouse.up()
    assert page.evaluate("todayLayout().allOrder.filter(id => ['workout','coach','steps','recovery','progress'].includes(id))") == order_touch
    assert page.evaluate("saves === 2")

    # 2. Desktop 2-column grid: drag card diagonally from right column to top of left column
    desktop = browser.new_page(viewport={"width": 1100, "height": 800})
    desktop.set_content("""
      <style>
        body{margin:0;padding:16px;font:16px system-ui}
        .today-dashboard{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}
        .today-primary,.today-secondary{display:grid;gap:12px}
        section{height:100px;padding:10px;border:1px solid #666;border-radius:12px;box-sizing:border-box}
      </style>
      <div class="today-dashboard"><div class="today-primary"></div><div class="today-secondary"></div></div>
    """)
    desktop.add_script_tag(content="""
      let S = { settings: {} }, saves = 0;
      const esc = v => String(v ?? ''), warnSave = () => {};
      async function saveState() { saves++; }
    """ + logic + """
      function render() {
        const l = todayLayout();
        const visible = l.allOrder.filter(id => ['workout','coach','steps','progress'].includes(id));
        const dash = document.querySelector('.today-dashboard');
        dash.querySelector('.today-primary').innerHTML = visible.slice(0, 2).map(id => tagTodayCard(id, '<section>'+id+'</section>', 'data-today-card', id)).join('');
        dash.querySelector('.today-secondary').innerHTML = visible.slice(2).map(id => tagTodayCard(id, '<section>'+id+'</section>', 'data-today-card', id)).join('');
        bindHomeCardDrag(dash, { selector: '[data-today-card]', attr: 'todayCard', gripSelector: '[data-home-grip]', gripOnly: false, getKeys: () => todayLayout().allOrder, commit: next => saveDraggedTodayLayout('all', next) });
      }
      render();
    """)
    right_box = desktop.locator('[data-today-card="progress"]').bounding_box()
    left_box = desktop.locator('[data-today-card="workout"]').bounding_box()
    assert right_box["x"] > left_box["x"] + 200
    desktop.mouse.move(right_box["x"] + right_box["width"] / 2, right_box["y"] + right_box["height"] / 2)
    desktop.mouse.down()
    desktop.mouse.move(left_box["x"] + left_box["width"] / 2, left_box["y"] + left_box["height"] / 2, steps=12)
    desktop.mouse.up()
    desktop_order = desktop.evaluate("todayLayout().allOrder.filter(id => ['workout','coach','steps','progress'].includes(id))")
    assert desktop_order[0] == "progress" and desktop_order[1] == "workout", desktop_order
    assert desktop.evaluate("saves === 1")

    browser.close()
