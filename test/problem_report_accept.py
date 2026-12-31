"""Chromium acceptance for Help & status and problem reports (RW-P53.01/02/04/06).
Needs two local servers: REPWRIGHT_TEST_URL without RW_FEEDBACK_FILE and REPWRIGHT_REPORT_URL with it."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
OFF = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ON = os.environ.get("REPWRIGHT_REPORT_URL", "http://127.0.0.1:3188").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def wait_outbox_status(page, expected):
    # Poll the resolved IndexedDB record; a promise returned by a browser
    # predicate is not a reliable signal that the transaction committed.
    deadline = asyncio.get_running_loop().time() + 10
    while True:
        actual = await page.evaluate("async () => (await window.RWDB.get('kv','state'))?.reportOutbox?.at(-1)?.status ?? null")
        if actual == expected:
            return
        if asyncio.get_running_loop().time() >= deadline:
            raise AssertionError(f"Expected durable outbox status {expected!r}, got {actual!r}")
        await asyncio.sleep(0.05)

async def run(p, base, collecting):
    browser = await p.chromium.launch(executable_path=CHROMIUM)
    context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, accept_downloads=True)
    await context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
    page = await context.new_page(); page.set_default_timeout(8000)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    sent = []
    page.on("request", lambda r: sent.append(r.post_data) if r.url.endswith("/api/feedback") else None)
    await page.goto(base + "/#help")
    await expect(page.locator("text=BeyondRep server")).to_be_visible()
    await expect(page.locator(".li", has_text="BeyondRep server")).to_contain_text("Reachable")
    await expect(page.locator(".li", has_text="Problem reports").first).to_contain_text("privately" if collecting else "isn’t collecting")

    # Report from the Coach page; the layer opens over the page and previews exactly what is sent.
    await page.goto(base + "/#coach")
    await page.locator("[data-act=reportProblem]").first.click()
    await expect(page.locator("#reportLayer h3")).to_have_text("Report a problem")
    assert await page.locator("#rpCat").input_value() == "guidance"
    await page.locator("#rpText").fill("Coach told me to add weight. email me@x.com")
    preview = json.loads(await page.locator("#rpPreview").text_content())
    assert preview["diagnostics"] is None and "me@x.com" not in preview["description"], preview
    await page.locator("#rpDiag").check()
    preview = json.loads(await page.locator("#rpPreview").text_content())
    assert preview["diagnostics"]["screen"] == "coach" and "workout" not in preview["diagnostics"], preview

    if collecting:
        await context.set_offline(True)
        await page.locator("#rpSend").click()
        await expect(page.locator("#reportLayer")).to_have_count(0)
        # The layer closes after queuing the draft, before the failed
        # network attempt and its durable status update finish.
        await wait_outbox_status(page, "failed")
        outbox = await page.evaluate("async () => (await window.RWDB.get('kv','state')).reportOutbox")
        assert outbox[-1]["status"] == "failed", outbox
        await context.set_offline(False)
        await page.evaluate("window.dispatchEvent(new Event('online'))")
        await wait_outbox_status(page, "sent")
        await page.goto(base + "/#help")
        await expect(page.locator(".li", has_text="Inaccurate guidance")).to_contain_text("Sent")
        bodies = [b for b in sent if b]
        assert len(bodies) >= 1 and json.loads(bodies[-1])["diagnostics"]["platform"] in ("ios","android","desktop","other")
    else:
        await page.locator("#rpSend").click()
        await wait_outbox_status(page, "not_collected")
        await page.goto(base + "/#help")
        item = page.locator(".li", has_text="Inaccurate guidance")
        await expect(item).to_contain_text("Not collected")
        await expect(item.locator("[data-act=reportShare]")).to_be_visible()
        await item.locator("[data-act=reportDelete]").click()
        await expect(page.locator(".li", has_text="Inaccurate guidance")).to_have_count(0)

    # Backup status (RW-P56.02): never backed up, then a created file is recorded with counts.
    await page.goto(base + "/#help")
    await expect(page.locator(".li", has_text="Backup")).to_contain_text("No")
    await page.goto(base + "/#settings/all")
    async with page.expect_download() as dl:
        await page.locator("[data-act=backup]").click()
    await (await dl.value).path()
    await expect(page.locator("text=Last backup file created")).to_be_visible()
    last = await page.evaluate("async () => (await window.RWDB.get('kv','state')).lastBackup")
    assert last and last["sessions"] == 0 and isinstance(last["at"], int), last

    # Opening a report never disturbs an open sheet underneath.
    await page.goto(base + "/#help")
    await page.evaluate("sheet('<h3 id=underneath>Import review</h3>')")
    await page.evaluate("openReport('import','import')")
    await page.locator("#rpCancel").click()
    await expect(page.locator("#underneath")).to_be_visible()
    assert not errors, errors
    await browser.close()

async def main():
    async with async_playwright() as p:
        await run(p, OFF, False)
        await run(p, ON, True)
    print("PASS Chromium 390px: status page, report preview/redaction, not-collected honesty, offline retry once, layer keeps open sheet")
asyncio.run(main())
