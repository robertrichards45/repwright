"""Owner Command Center → Repairs → "Check GitHub CI & PRs", through the real browser UI.
Verifies progress, success, partial, failure and disconnected states, duplicate-click protection, and that the button
only ever inspects (autoDispatch is always false in the request it sends). Network responses for the success, partial
and rejected cases are fixtures; the disconnected case uses the real server with no GitHub token configured."""
import asyncio, json, os, socket, subprocess, tempfile, time, urllib.request
from playwright.async_api import async_playwright, expect

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEY = "owner-test-key-ghcheck-0123456789"
URL = "**/api/owner/repairs/github-maintenance"

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)
def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p

async def open_repairs(pg, base):
    await pg.goto(base + "/#owner"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
    key_in = pg.locator("#ownerKeyIn")
    # The owner screen draws after its data loads; wait for the key box or the tabs before deciding (CI flake).
    await expect(key_in.or_(pg.locator('[data-oc-tab="repairs"]')).first).to_be_visible(timeout=15000)
    if await key_in.count():
        await key_in.fill(KEY); await pg.locator("#ownerKeyForm button[type=submit]").click()
    tab = pg.locator('[data-oc-tab="repairs"]').first
    await expect(tab).to_be_visible(timeout=15000)
    await tab.click()
    # The plain Repairs screen comes first; developer tools sit under "Technical details".
    await expect(pg.locator("#ownerRepairsPlain")).to_be_visible(timeout=10000)
    tech = pg.locator("#ownerRepairTechnical")
    if not await tech.evaluate("d=>d.open"): await tech.locator(":scope > summary").click()
    await expect(pg.locator("#ownerGhCheckStatus")).to_be_attached(timeout=10000)

async def main():
    tmp = tempfile.mkdtemp(prefix="rwgh-"); os.chmod(tmp, 0o700)
    port = free_port(); base = f"http://127.0.0.1:{port}"
    env = {**os.environ, "PORT": str(port), "RW_DIAGNOSTICS_DIR": tmp, "RW_OWNER_KEY": KEY}
    for k in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "APP_PASSCODE", "RW_REPAIR_DISPATCH_TOKEN", "GITHUB_TOKEN", "RW_FEEDBACK_FILE", "RW_USAGE_LEDGER_FILE"): env.pop(k, None)
    server = subprocess.Popen(["node", "server.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: urllib.request.urlopen(base + "/api/health", timeout=1); break
            except Exception: time.sleep(0.2)
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
            ctx = await b.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
            pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
            await pg.goto(base + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await pg.evaluate("""async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});await RWDB.put('kv','state',s);}""")
            await open_repairs(pg, base)
            # 0. Reporting from the plain screen puts the problem on the list in plain words.
            await pg.locator("#ownerQuickDesc").fill("Timer kept running after I finished the set")
            await pg.locator("#ownerQuickSubmit").click()
            await expect(pg.locator("#ownerRepairsPlain")).to_contain_text("Timer kept running after I finished the set", timeout=15000)
            check(await pg.locator("#ownerRepairTechnical").evaluate("d=>d.open"), "Technical details stays open after a refresh")
            status = pg.locator("#ownerGhCheckStatus")
            btn = lambda: pg.locator('[data-act="ownerGitHubMaintenance"]')

            # 1. Real server, GitHub not configured: says so, never an all-clear.
            await btn().click()
            await expect(status).to_have_attribute("data-state", "disconnected", timeout=10000)
            await expect(status).to_contain_text("not connected")
            check("0 failed" not in await status.inner_text(), "disconnected is never reported as zero problems")

            # 2. Success: progress shown, a double click sends exactly one request, and it only inspects.
            seen = []
            async def slow_ok(route):
                seen.append(json.loads(route.request.post_data or "{}"))
                await asyncio.sleep(1.2)
                await route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "ok": True, "status": "ok", "connected": True, "branch": "main", "openPrCount": 3,
                    "duplicatePrGroups": [{"key": "x", "prNumbers": [1, 2]}], "failedRuns": [{"id": 1}], "dispatchedCount": 0}))
            await pg.route(URL, slow_ok)
            await pg.evaluate("""()=>{const b=document.querySelector('[data-act="ownerGitHubMaintenance"]');b.click();b.click();}""")
            await expect(status).to_have_attribute("data-state", "running", timeout=5000)
            await expect(status).to_contain_text("Checking")
            check(await btn().is_disabled(), "the button is disabled while a check runs")
            await expect(status).to_have_attribute("data-state", "success", timeout=10000)
            await expect(status).to_contain_text("3 open PRs")
            await expect(status).to_contain_text("1 duplicate PR groups")
            await expect(status).to_contain_text("1 failed runs on main")
            check(len(seen) == 1, f"a double click sent one request, not {len(seen)}")
            check(seen[0].get("autoDispatch") is False and seen[0].get("branch") == "main", "the button only inspects: autoDispatch is false")
            check(not await btn().is_disabled(), "the button is usable again afterwards")
            await pg.unroute(URL)

            # 3. Partial lookup is flagged, not shown as a clean result.
            async def partial(route):
                await route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "ok": False, "status": "partial", "connected": True, "errors": ["workflow_runs_unavailable"],
                    "branch": "main", "openPrCount": 2, "duplicatePrGroups": [], "failedRuns": []}))
            await pg.route(URL, partial)
            await btn().click()
            await expect(status).to_have_attribute("data-state", "partial", timeout=10000)
            await expect(status).to_contain_text("workflow_runs_unavailable")
            await pg.unroute(URL)

            # 4. A rejected owner key and a server error each show a failure, with no success text.
            async def rejected(route): await route.fulfill(status=401, content_type="application/json", body=json.dumps({"error": "Owner key required."}))
            await pg.route(URL, rejected)
            await btn().click()
            await expect(status).to_have_attribute("data-state", "failed", timeout=10000)
            await expect(status).to_contain_text("Owner key rejected")
            await pg.unroute(URL)
            async def broken(route): await route.fulfill(status=500, content_type="application/json", body=json.dumps({"error": "boom"}))
            await pg.route(URL, broken)
            await btn().click()
            await expect(status).to_have_attribute("data-state", "failed", timeout=10000)
            await expect(status).to_contain_text("GitHub check failed")
            check("Checked:" not in await status.inner_text(), "a failure never shows success text")

            check(not errors, f"no page errors: {errors}")
            await b.close()
    finally:
        server.terminate()
    print("PASS owner GitHub check: progress, success, partial, failure and disconnected states; duplicate-click protection; inspect-only")

asyncio.run(main())
