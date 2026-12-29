"""Automatic AI access, end to end (owner 2026-12-23: Coach shouldn't need an invite code).

Against a private server with a shared built-in key, Coach memory accounts and a (fake) AI provider, on a fake iPhone:
1. While signed out, the phone uses the built-in key.
2. Creating an account turns Coach on for that account automatically: the phone swaps the built-in key for its own
   private token, and Settings says Coach is on for the account.
3. The account's token is accepted for AI.
4. Signing out turns the account's access off on the phone.
5. With the shared key retired, a signed-out phone is offered sign-in first (Sign in with Apple when the app has it).
No page errors."""
import asyncio, json, os, socket, subprocess, tempfile, time, urllib.request
from playwright.async_api import async_playwright, expect

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OWNER = "owner-test-key-accounts-0123456789abcdef"
SHARED = "shared-built-in-key-0123456789abcdefghij"

def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0)); return s.getsockname()[1]

PHONE = "window.RW_NATIVE={platform:'ios', version:'1.4.0', appleSignIn:true, appPass:%s}; window.ReactNativeWebView={postMessage:()=>{}};" % json.dumps(SHARED)

async def ready(page):
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.wait_for_timeout(900)

async def main():
    tmp = tempfile.mkdtemp(prefix="br-acct-ai-")
    port = free_port(); base = f"http://127.0.0.1:{port}"
    env = {**os.environ, "PORT":str(port), "RW_DIAGNOSTICS_DIR":tmp, "RW_OWNER_KEY":OWNER, "APP_PASSCODE":"web-passcode-0123456789",
           "APP_BUILD_KEY_REPOSITORY":"owner/repo", "APP_BUILD_KEY":SHARED, "OPENAI_API_KEY":"sk-test-not-a-real-key",
           "RW_COACH_MEMORY_FILE":os.path.join(tmp, "mem", "coach.sqlite")}
    server = subprocess.Popen(["node", "server.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try: urllib.request.urlopen(base + "/api/health", timeout=1); break
            except Exception: time.sleep(0.1)
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
            errors = []
            ctx = await b.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True, service_workers="block")
            await ctx.add_init_script(PHONE)
            phone = await ctx.new_page(); phone.on("pageerror", lambda e: errors.append(str(e)))
            await phone.goto(base + "/#today"); await ready(phone)
            await phone.evaluate("async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.diagNoticeSeen=true;await RWDB.put('kv','state',s)}")
            await phone.goto(base + "/#settings/all"); await ready(phone)
            assert await phone.evaluate("()=>window.__rw.state.S.settings.aiPass") == SHARED
            print("  ok signed out, the phone uses the built-in key")

            # Create an account from Settings, as a person would.
            await phone.get_by_role("button", name="Create account").first.click()
            await phone.locator("#memAcctEmail").fill("robert@example.com")
            await phone.locator("#memAcctPass").fill("longpassword123")
            await phone.locator("#memAcctGo").click()
            await phone.get_by_role("button", name="I saved it").click()  # the one-time recovery code
            await phone.wait_for_function("()=>(window.__rw.state.S.settings.aiPass||'').startsWith('rwt_')", timeout=10000)
            token = await phone.evaluate("()=>window.__rw.state.S.settings.aiPass")
            assert len(token) == 47 and token != SHARED, "the phone gets its own private token"
            assert await phone.evaluate("()=>window.__rw.state.S.settings.aiAccessKind") == "account"
            await phone.goto(base + "/#settings/all"); await ready(phone)
            await expect(phone.get_by_text("Coach is on for your account")).to_be_visible()
            print("  ok creating an account turns Coach on automatically, no code")

            status = await phone.evaluate("""async(t)=>{const r=await fetch('/api/ai',{method:'POST',headers:{'content-type':'application/json','x-rw-pass':t,'x-rw-provider':'not-the-provider'},body:JSON.stringify({task:'chat'})});return r.status}""", token)
            assert status == 409, f"the account's token is accepted for AI (reaches the provider check), got {status}"
            print("  ok the account's token is accepted for AI")

            await phone.goto(base + "/#coachmemory"); await ready(phone)
            out = phone.locator("[data-act=memLogout]").first
            await out.scroll_into_view_if_needed(); await out.click()
            await phone.wait_for_function("()=>!(window.__rw.state.S.settings.aiPass||'').startsWith('rwt_')", timeout=10000)
            assert not await phone.evaluate("()=>window.__rw.state.S.settings.aiAccessKind")
            print("  ok signing out turns the account's AI access off on this phone")

            # Retire the shared key: a signed-out phone is offered sign-in first.
            req = urllib.request.Request(base + "/api/owner/testers/shared-key", data=json.dumps({"retired":True}).encode(),
                                         headers={"content-type":"application/json", "x-owner-key":OWNER}, method="POST")
            urllib.request.urlopen(req, timeout=5)
            await phone.reload(); await ready(phone)
            await phone.goto(base + "/#settings/all"); await ready(phone)
            await expect(phone.get_by_text("Sign in to turn on Coach.")).to_be_visible()
            await expect(phone.get_by_role("button", name="Sign in with Apple")).to_be_visible()
            await expect(phone.get_by_role("button", name="Sign in with email")).to_be_visible()
            print("  ok with the shared key retired, signed-out phones are offered Sign in with Apple or email")

            assert not errors, errors
            await b.close()
    finally:
        server.terminate()

if __name__ == "__main__":
    asyncio.run(main())
