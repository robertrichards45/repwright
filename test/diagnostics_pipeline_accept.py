"""Live sandbox diagnostics end to end (TestFlight QA directive §16), against a private server started here with a
temporary diagnostics folder and owner key. Two testers (separate browser profiles) record the same Coach stall; one
is offline first and its events wait and send after reconnecting; nothing a tester types reaches the server; quick
feedback attaches the last request's trail; the Owner Center refuses a wrong key, groups the stall as one issue with
two testers (automated traffic shown only when chosen), saves a status and produces a repair directive; turning
diagnostics off stops recording. No AI requests."""
import asyncio, json, os, shutil, socket, subprocess, tempfile, time, urllib.request
from playwright.async_api import async_playwright, expect

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEY = "owner-test-key-0123456789"

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p

async def until(page, js, timeout=20):
    end = time.time() + timeout
    while time.time() < end:
        if await page.evaluate(js): return True
        await page.wait_for_timeout(250)
    raise Fail("timed out waiting for " + js[:80])

def lines(path):
    try: return [json.loads(l) for l in open(path) if l.strip()]
    except FileNotFoundError: return []

async def main():
    tmp = tempfile.mkdtemp(prefix="rwdiag-"); os.chmod(tmp, 0o700)
    port = free_port(); base = f"http://127.0.0.1:{port}"
    env = {**os.environ, "PORT":str(port), "RW_DIAGNOSTICS_DIR":tmp, "RW_OWNER_KEY":KEY}
    for name in ("RW_ASC_REPORTING_APP_ID", "RW_ASC_REPORTING_ISSUER_ID", "RW_ASC_REPORTING_KEY_ID", "RW_ASC_REPORTING_PRIVATE_KEY"):
        env.pop(name, None)
    for k in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "APP_PASSCODE", "RW_FEEDBACK_FILE", "RW_USAGE_LEDGER_FILE"): env.pop(k, None)
    server = subprocess.Popen(["node", "server.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    store = os.path.join(tmp, "diagnostics.jsonl")
    try:
        for _ in range(50):
            try: urllib.request.urlopen(base + "/api/health", timeout=1); break
            except Exception: time.sleep(0.2)
        health = json.loads(urllib.request.urlopen(base + "/api/health").read())
        check(health.get("diagnostics") is True and health.get("owner") is True, "server collects diagnostics and has an Owner Center")
        try: urllib.request.urlopen(base + "/api/owner/diagnostics"); check(False, "owner data without key")
        except urllib.error.HTTPError as e: check(e.code == 401, "the Owner Center refuses requests without the key")
        async with async_playwright() as p:
            browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
            async def tester():
                ctx = await browser.new_context(viewport={"width":390, "height":844}, service_workers="block")
                await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
                page = await ctx.new_page(); page.set_default_timeout(10000); errs = []
                page.on("pageerror", lambda e: errs.append(str(e)))
                await page.goto(base + "/#coach"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S&&!!window.RWDiagRecord")
                await page.evaluate("async()=>{const st=(await RWDB.get('kv','state'))||JSON.parse(JSON.stringify(window.__rw.state.S)); st.welcomeDismissed=true; await RWDB.put('kv','state',st);}")
                # Launch readiness can precede diagnostics initialization. The saved
                # installation ID is the signal that the fixture is ready to report.
                await until(page, """async()=>/^t[a-z0-9]{15}$/.test((await RWDB.get('kv','diagTester'))||'')""")
                return ctx, page, errs
            queue = "async()=>((await RWDB.get('kv','diagQueue'))||[]).map(e=>e.code)"
            # Tester A goes offline, records a stall; it waits on the device.
            ca, pa, ea = await tester()
            await ca.set_offline(True)
            await pa.evaluate("()=>window.RWDiagRecord('coach.no_response',{stage:'ai-sent',op:'text',class:'suspected'})")
            await until(pa, "async()=>((await RWDB.get('kv','diagQueue'))||[]).some(e=>e.code==='coach.no_response')")
            await pa.evaluate("()=>RWDiagFlush()")
            check("coach.no_response" in await pa.evaluate(queue) and not any(e["code"] == "coach.no_response" for e in lines(store)), "offline: the event waits on the device")
            # Typed words never travel, even in a Coach request.
            await ca.set_offline(False)
            await pa.evaluate("()=>window.dispatchEvent(new Event('online'))")
            await until(pa, "async()=>!((await RWDB.get('kv','diagQueue'))||[]).some(e=>e.code==='coach.no_response')")
            check(any(e["code"] == "coach.no_response" for e in lines(store)), "back online: the buffered event is sent and leaves the queue")
            # A real same-origin peer would treat a generic kv write as a
            # workout change and could revoke an in-progress Coach action.
            peer = await ca.new_page()
            await peer.goto(base + "/api/health")
            await peer.evaluate("""()=>{ window.diagPeerPulses=[];
              window.diagPeerChannel=new BroadcastChannel("beyondrep-data");
              diagPeerChannel.onmessage=event=>diagPeerPulses.push(event.data.store);
            }""")
            await pa.evaluate("()=>RWDiagRecord('app.freeze',{ms:9000,class:'suspected'})")
            await until(pa, "async()=>((await RWDB.get('kv','diagQueue'))||[]).some(e=>e.code==='app.freeze')")
            await pa.evaluate("()=>RWDiagFlush()")
            await until(pa, "async()=>!((await RWDB.get('kv','diagQueue'))||[]).some(e=>e.code==='app.freeze')")
            # Await a normal write from the same sender. Channel ordering makes
            # it a barrier for any earlier diagnostic queue or ack broadcasts.
            await pa.evaluate("async()=>{const saved=await RWDB.get('kv','state');await RWDB.put('kv','state',saved);}")
            await until(peer, "()=>diagPeerPulses.includes('kv')")
            check(await peer.evaluate("()=>diagPeerPulses") == ["kv"], "diagnostic queue and ack stay quiet; a normal state write still notifies a peer")
            await peer.close()
            await pa.locator("#coachIn").fill("secretword squat plan please do something"); await pa.locator("#coachIn").press("Enter")
            await pa.wait_for_timeout(1500)
            # Quick feedback attaches the last request's trail.
            await pa.locator('[data-act="quickIssue"]').click()
            await pa.locator('[data-act="quickIssueSend"][data-kind="no-response"]').click()
            await pa.evaluate("()=>RWDiagFlush()")
            await until(pa, "async()=>!((await RWDB.get('kv','diagQueue'))||[]).some(e=>e.code==='feedback.tester')")
            fb = [e for e in lines(store) if e["code"] == "feedback.tester"]
            check(fb and fb[-1].get("kind") == "no-response" and fb[-1].get("corr"), "quick feedback is sent with the last request's correlation id")
            check("secretword" not in open(store).read(), "nothing the tester typed reaches the server")
            # Tester B records the same stall.
            cb, pb, eb = await tester()
            check(await pb.evaluate("()=>window.RWDiagRecord('coach.no_response',{stage:'ai-sent',op:'text',class:'suspected'})"),
                  "tester B accepts the diagnostic")
            ids = [await page.evaluate("()=>RWDB.get('kv','diagTester')") for page in (pa, pb)]
            check(len(set(ids)) == 2, "tester profiles use separate installation ids")
            # Flush only after the async enqueue, then verify exact server attribution.
            await until(pb, "async()=>((await RWDB.get('kv','diagQueue'))||[]).some(e=>e.code==='coach.no_response')")
            await pb.evaluate("()=>RWDiagFlush()")
            await until(pb, "async()=>!((await RWDB.get('kv','diagQueue'))||[]).some(e=>e.code==='coach.no_response')")
            testers = {e.get("tester") for e in lines(store) if e["code"] == "coach.no_response"}
            check(testers == set(ids), "two testers, each a random pseudonymous id")
            check(all(e["env"] == "automated" for e in lines(store)), "automated test traffic is labelled automated")
            # Hold the first real unauthenticated response until after both
            # form submissions. A stale 401 must not close a verified view.
            initial_started, release_initial, initial_delivered = (asyncio.Event() for _ in range(3))
            async def defer_initial_owner(route):
                if not initial_started.is_set() and not route.request.headers.get("x-owner-key"):
                    initial_started.set()
                    response = await route.fetch()
                    await release_initial.wait()
                    await route.fulfill(response=response)
                    initial_delivered.set()
                else:
                    await route.continue_()
            await pa.route("**/api/owner/diagnostics?*", defer_initial_owner)
            # Owner Center.
            await pa.goto(base + "/#owner")
            await asyncio.wait_for(initial_started.wait(), 5)
            await pa.locator("#ownerKeyIn").fill("wrong"); await pa.locator("#ownerKeyForm button[type=submit]").click()
            await expect(pa.locator("#ownerKeyForm")).to_contain_text("wasn’t accepted")
            await pa.locator("#ownerKeyIn").fill(KEY); await pa.locator("#ownerKeyForm button[type=submit]").click()
            await expect(pa.locator(".owner-center h2", has_text="Overview")).to_be_visible()
            await expect(pa.locator("#ownerTestFlightRoster")).to_contain_text("Not connected")
            await expect(pa.locator("#ownerDiagnosticSources")).to_contain_text("Automated tests")
            await expect(pa.get_by_text("Reporting installations", exact=True)).to_be_visible()
            release_initial.set()
            await asyncio.wait_for(initial_delivered.wait(), 5)
            await pa.wait_for_timeout(250)  # let the delayed response settle
            await expect(pa.locator(".owner-center h2", has_text="Overview")).to_be_visible()
            await expect(pa.locator(".owner-issue")).to_have_count(0)
            check(True, "real-tester view excludes automated traffic")
            await pa.locator('[data-owner-filter="env"]').select_option("automated")
            issue = pa.locator(".owner-issue", has_text="Coach didn't answer a request")
            await expect(issue).to_contain_text("2 reporting installations")
            await issue.locator("summary").click()
            await expect(issue).to_contain_text("stopped at: ai-sent")
            # Capture the repair directive while the issue is still visible. The Owner Center intentionally removes
            # resolved issues from the default list, so looking it up again after saving resolved is stale UI state.
            await issue.locator('[data-act="ownerDirective"]').click()
            directive = await pa.locator("#sheet textarea").input_value()
            check("# Repair: Coach didn't answer a request" in directive and "secretword" not in directive and "Suggested owner: Dot" in directive, "repair directive is sanitized and names the owner")
            await pa.evaluate("()=>closeSheet()")
            await issue.locator("[data-owner-status]").select_option("resolved")
            await expect(pa.locator(".toast")).to_contain_text("Saved: resolved")
            check(json.load(open(os.path.join(tmp, "diagnostics-status.json"))), "the status is saved on the server")
            # Turning diagnostics off stops recording.
            await pb.evaluate("async()=>{window.__rw.state.S.settings.shareDiagnostics=false; await RWDB.put('kv','diagQueue',[]);}")
            check(await pb.evaluate("()=>window.RWDiagRecord('timer.silent',{})") is False, "with diagnostics off nothing is recorded")
            check(not ea and not eb, "no page errors: %s %s" % (ea, eb))
            await browser.close()
        print("PASS Diagnostics: offline buffering, two testers grouped, privacy, quick feedback, Owner Center")
    finally:
        server.terminate(); shutil.rmtree(tmp, ignore_errors=True)

asyncio.run(main())
