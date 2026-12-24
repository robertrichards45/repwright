"""External TestFlight safeguard, end to end (owner decision: Option A, invite codes).

Against a private server with an owner key, a shared built-in key and a (fake) AI provider:
1. Owner Center → Testers: the owner makes a one-time code for Paige; it's shown once.
2. A fake iPhone that carries the shared built-in key works without a code (the code box is tucked away).
3. The owner retires the shared key: the phone's built-in key is dropped and Settings asks for a code.
4. A wrong code is refused; Paige's code (typed in lower case) turns AI features on; a reload keeps it and the built-in
   key never replaces it.
5. The owner removes Paige: on her next launch the phone drops the access and asks for a new code.
No page errors; the code and the token never show up in the owner's list."""
import asyncio, json, os, socket, subprocess, tempfile, time, urllib.request
from playwright.async_api import async_playwright, expect

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OWNER = "owner-test-key-testers-0123456789abcdef"
SHARED = "shared-built-in-key-0123456789abcdefghij"

def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0)); return s.getsockname()[1]

PHONE = "window.RW_NATIVE={platform:'ios', version:'1.4.0', appPass:%s}; window.ReactNativeWebView={postMessage:()=>{}};" % json.dumps(SHARED)

async def ready(page):
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.wait_for_timeout(900)

async def main():
    tmp = tempfile.mkdtemp(prefix="br-invites-")
    port = free_port(); base = f"http://127.0.0.1:{port}"
    env = {**os.environ, "PORT":str(port), "RW_DIAGNOSTICS_DIR":tmp, "RW_OWNER_KEY":OWNER, "APP_PASSCODE":"web-passcode-0123456789",
           "APP_BUILD_KEY_REPOSITORY":"owner/repo", "APP_BUILD_KEY":SHARED, "OPENAI_API_KEY":"sk-test-not-a-real-key"}
    server = subprocess.Popen(["node", "server.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try: urllib.request.urlopen(base + "/api/health", timeout=1); break
            except Exception: time.sleep(0.1)
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
            errors = []
            owner_ctx = await b.new_context(viewport={"width":900, "height":900}, service_workers="block")
            owner = await owner_ctx.new_page(); owner.on("pageerror", lambda e: errors.append("owner: " + str(e)))
            await owner.goto(base + "/#today"); await ready(owner)
            await owner.evaluate(f"async()=>{{const s=window.__rw.state.S;Object.assign(s,{{imported:true,welcomeDismissed:true}});await RWDB.put('kv','state',s);await RWDB.put('kv','ownerKey',{json.dumps(OWNER)})}}")
            calls = []
            owner.on("request", lambda r: calls.append(r.url.split("?")[0].split("/api/")[-1]) if "/api/owner/" in r.url else None)
            await owner.goto(base + "/#owner"); await ready(owner)
            card = owner.locator("#ownerTesters")
            await expect(card).to_be_visible(timeout=10000)
            await owner.wait_for_timeout(2500)
            # One Owner Center visit fetches each section once (it used to refetch every section still loading on each
            # redraw: about 29 owner requests against a limit of 30 a minute).
            for section in ("owner/feedback", "owner/entitlements", "owner/repairs", "owner/command-center", "owner/testers"):
                assert calls.count(section) <= 1, f"{section} fetched {calls.count(section)} times: {calls}"
            assert len(calls) <= 12, f"{len(calls)} owner requests on one visit: {calls}"
            print(f"  ok one Owner Center visit makes {len(calls)} owner requests, each section once")
            await expect(card.get_by_text("Shared built-in key: still on.")).to_be_visible()
            await card.get_by_role("button", name="Make invite code").click()
            await expect(owner.locator("text=Add the tester's name first.")).to_be_visible()
            await owner.locator("#ownerTesterName").fill("Paige")
            await card.get_by_role("button", name="Make invite code").click()
            code_el = owner.locator("[data-owner-tester-code]")
            await expect(code_el).to_be_visible()
            code = (await code_el.inner_text()).strip()
            assert len(code) == 14 and code.count("-") == 2, code
            await expect(card.get_by_text("Invite code for Paige")).to_be_visible()
            await card.get_by_role("button", name="Done").click()
            await expect(code_el).to_have_count(0)
            await expect(card.get_by_text("1 open invite")).to_be_visible()
            print("  ok owner makes a one-time code for Paige; it's shown once")

            phone_ctx = await b.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True, service_workers="block")
            await phone_ctx.add_init_script(PHONE)
            phone = await phone_ctx.new_page(); phone.on("pageerror", lambda e: errors.append("phone: " + str(e)))
            await phone.goto(base + "/#today"); await ready(phone)
            await phone.evaluate("async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.diagNoticeSeen=true;await RWDB.put('kv','state',s)}")
            await phone.goto(base + "/#settings"); await ready(phone)
            assert await phone.evaluate("()=>window.__rw.state.S.settings.aiPass") == SHARED, "the built-in key works while it's on"
            tucked = phone.locator("details.tester-invite")
            await expect(tucked).to_have_count(1)
            assert not await tucked.evaluate("d=>d.open"), "the code box is tucked away while the built-in key works"
            print("  ok phone with the built-in key works without a code")

            await card.get_by_role("button", name="Retire the shared key").click()
            await owner.locator("#ownerSharedKeyConfirmed").click()
            await expect(card.get_by_text("Shared built-in key: retired.")).to_be_visible()

            await phone.reload(); await ready(phone)
            await phone.wait_for_function("()=>window.__rw.state.S.settings.aiPass===''")
            await phone.goto(base + "/#settings"); await ready(phone)
            # Owner 2026-12-23: signing in turns Coach on automatically; the invite code is the testers' way in.
            await expect(phone.get_by_text("Sign in to turn on Coach.")).to_be_visible()
            await expect(phone.get_by_role("button", name="Sign in with email")).to_be_visible()
            await phone.locator("details.tester-invite summary").click()
            box = phone.locator("details.tester-invite [data-tester-code]")
            await expect(box).to_be_visible()
            print("  ok after retiring, the phone drops the built-in key and offers sign-in, or an invite code")

            await box.fill("AAAA-BBBB-CCCC")
            await phone.get_by_role("button", name="Turn on AI features").click()
            await expect(phone.locator("[data-tester-status]")).to_contain_text("didn't work")
            await box.fill(code.lower().replace("-", " "))
            await phone.get_by_role("button", name="Turn on AI features").click()
            await expect(phone.get_by_text("Tester access is on")).to_be_visible()
            await expect(phone.get_by_text("for Paige")).to_be_visible()
            token = await phone.evaluate("()=>window.__rw.state.S.settings.aiPass")
            assert token.startswith("rwt_") and len(token) == 47, "the phone keeps its own private token"
            await phone.reload(); await ready(phone)
            assert await phone.evaluate("()=>window.__rw.state.S.settings.aiPass") == token, "a reload keeps the tester's own access"
            await phone.evaluate("()=>window.dispatchEvent(new Event('rw-native'))"); await phone.wait_for_timeout(300)
            assert await phone.evaluate("()=>window.__rw.state.S.settings.aiPass") == token, "the built-in key never replaces it"
            print("  ok wrong code refused; Paige's code (lower case, spaces) turns AI on and survives reloads")

            await owner.reload(); await ready(owner)
            await expect(card.get_by_text("1 active")).to_be_visible()
            owner_text = await card.inner_text()
            assert code not in owner_text and token not in owner_text, "no code or token in the owner's list"
            await card.get_by_role("button", name="Remove").click()
            await owner.locator("#ownerTesterRevokeConfirmed").click()
            await expect(card.get_by_text("No active testers.")).to_be_visible()

            await phone.reload(); await ready(phone)
            await phone.wait_for_function("()=>window.__rw.state.S.settings.aiPass===''")
            await phone.goto(base + "/#settings"); await ready(phone)
            await expect(phone.get_by_text("Sign in to turn on Coach.")).to_be_visible()
            await phone.locator("details.tester-invite summary").click()
            await expect(phone.locator("details.tester-invite [data-tester-code]")).to_be_visible()
            print("  ok a removed tester's phone drops the access and offers sign-in or a new code")

            assert not errors, errors
            await b.close()
    finally:
        server.terminate()
    print("PASS Chromium: tester invites — owner codes, retiring the shared key, redeem, revoke")

asyncio.run(main())
