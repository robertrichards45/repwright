"""Chromium acceptance: cloud backup keeps a finished workout in the account and a new phone gets it back.
Starts its own server with a private temporary account folder. Synthetic data, external hosts blocked."""
import asyncio, os, socket, subprocess, tempfile, urllib.request, time
from pathlib import Path
from playwright.async_api import async_playwright, expect
ROOT = Path(__file__).resolve().parent.parent
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
with socket.socket() as s: s.bind(("127.0.0.1", 0)); PORT = s.getsockname()[1]
BASE = f"http://127.0.0.1:{PORT}"

async def phone(browser, errors):
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
    page = await ctx.new_page(); page.set_default_timeout(10000); page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE + "/#settings/all"); await expect(page.locator("#cloudBackup")).to_be_visible()
    return page

async def sign(page, button):
    await page.locator("#cloudBackup").get_by_role("button", name=button, exact=True).click()
    await page.locator("#memAcctEmail").fill("lost-phone@example.com"); await page.locator("#memAcctPass").fill("synthetic-pass-9")
    await page.locator("#memAcctGo").click()

async def main():
    errors = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        old = await phone(browser, errors)
        await sign(old, "Create account")
        # The recovery code is shown once, right after the account is made.
        code = await old.locator("#memRecoveryCode").inner_text(); assert len(code) == 20, code
        if os.environ.get("SHOT2"): await old.screenshot(path=os.environ["SHOT2"])
        await old.get_by_role("button", name="I saved it").click()
        card = old.locator("#cloudBackup")
        await expect(card).to_contain_text("Off on this phone.")
        # Nothing leaves the phone before the person turns it on.
        async def workout(i):
            await old.evaluate("""i=>RWDB.put("sessions",i,{id:i,name:"Lost phone day",start:Date.now()-6e5,end:Date.now(),volumeLb:675,setCount:1,prs:[],source:"repwright",
              exercises:[{uid:"u1",exId:"barbell-bench-press",name:"Bench press",sets:[{id:"s1",w:135,r:5,u:"lb",t:"n",done:true}]}]})""", i)
        await workout("w-one")
        await old.evaluate("RWCloudBackup.schedule(10)"); await old.wait_for_timeout(500)
        assert (await old.evaluate("RWCloudBackup.refresh()"))["backups"] == []
        await card.get_by_role("button", name="Turn on cloud backup").click()
        await expect(card).to_contain_text("with 1 workout.")
        await expect(card.locator(".tag")).to_have_text("On")
        # An unchanged history isn't uploaded twice; a new workout is, without a tap.
        assert (await old.evaluate("RWCloudBackup.backupNow()")).get("unchanged") is True
        await workout("w-two"); await old.evaluate("RWCloudBackup.schedule(10)")
        await expect(card).to_contain_text("with 2 workouts.")
        # Offline: says so, changes nothing, and recovers by itself.
        await workout("w-three"); await old.context.set_offline(True)
        await card.get_by_role("button", name="Back up now").click(); await expect(card).to_contain_text("Waiting for a connection.")
        await old.context.set_offline(False)
        await expect(card).to_contain_text("with 3 workouts.", timeout=15000)
        assert not await old.evaluate("document.documentElement.scrollWidth>innerWidth")
        if os.environ.get("SHOT"): await card.screenshot(path=os.environ["SHOT"])
        # Never during a workout.
        await old.goto(BASE + "/#today"); await old.get_by_role("button", name="Start blank workout", exact=True).click()
        await expect(old.get_by_role("button", name="Add exercise", exact=True)).to_be_visible(); await old.wait_for_timeout(300)
        await old.evaluate("RWCloudBackup.schedule(10)"); await old.wait_for_timeout(600)
        copies = await old.evaluate("RWCloudBackup.refresh()"); assert len(copies["backups"]) == 3, copies
        await old.goto(BASE + "/#settings/all")
        # The choice survives a restart.
        await old.reload(); await expect(card.locator(".tag")).to_have_text("On")
        # The choice isn't inside the backup, so another device never starts uploading by itself.
        assert "cloudBackup" not in await old.evaluate("fetch('/api/cloud-backup/'+RWCloudBackup.get().backups[0].id,{headers:{'x-rw-memory-scope':RWCloudBackup.get().scope}}).then(r=>r.text())")

        new = await phone(browser, errors)
        # Forgotten password on the new phone: the code opens the account with a new password.
        await new.locator("#cloudBackup").get_by_role("button", name="Sign in", exact=True).click()
        await new.get_by_role("button", name="Forgot your password?").click()
        await new.locator("#memResetEmail").fill("lost-phone@example.com"); await new.locator("#memResetCode").fill(code); await new.locator("#memResetPass").fill("brand-new-pass-7")
        await new.locator("#memResetPwGo").click()
        await expect(new.locator("#memRecoveryCode")).not_to_have_text(code); await new.get_by_role("button", name="I saved it").click()
        await new.evaluate("RWMemoryClient.logout()"); await new.locator("#cloudBackup").get_by_role("button", name="Sign in", exact=True).click()
        await new.locator("#memAcctEmail").fill("lost-phone@example.com"); await new.locator("#memAcctPass").fill("brand-new-pass-7"); await new.locator("#memAcctGo").click()
        await expect(new.get_by_role("heading", name="Bring back your workouts?")).to_be_visible()
        await new.get_by_role("link", name="Open Settings to restore").click()
        await expect(new.locator("#sheet")).to_have_count(0); assert new.url.endswith("#settings/data")
        await expect(new.locator("#cloudBackup")).to_contain_text("more workouts than this phone")
        await new.get_by_role("button", name="Restore from cloud").click()
        await new.get_by_role("button", name="Review", exact=True).first.click()
        await expect(new.locator("[aria-label='Backup restore counts']")).to_contain_text("Workouts: 3 to add")
        await new.locator("#restoreConfirm").click(); await expect(new.locator("#restoreConfirm")).to_have_count(0)
        assert await new.evaluate("RWDB.all('sessions').then(x=>x.length)") == 3
        assert (await new.evaluate("RWCloudBackup.get()"))["on"] is False, "restoring doesn't turn on uploads"
        # Signing out hides the account's copies; deleting them needs a confirmation.
        await old.evaluate("RWMemoryClient.login({email:'lost-phone@example.com',password:'brand-new-pass-7'})")
        await old.locator("#cloudBackup").get_by_role("button", name="Delete cloud copies").click()
        await old.locator("#cloudDeleteGo").click(); await expect(card).to_contain_text("Off on this phone.")
        assert await old.evaluate("RWDB.all('sessions').then(x=>x.length)") == 3
        await new.evaluate("RWMemoryClient.logout()"); await expect(new.locator("#cloudBackup")).to_contain_text("Sign in to keep a copy")
        assert not errors, errors
        await browser.close()
    print("PASS cloud backup: opt-in, automatic after a workout, offline recovery, new-phone restore, delete, sign out")

with tempfile.TemporaryDirectory() as d:
    server = subprocess.Popen(["node", "server.js"], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        env={**os.environ, "PORT": str(PORT), "RW_COACH_MEMORY_FILE": str(Path(d) / "acct" / "coach.sqlite")})
    try:
        for _ in range(80):
            try: urllib.request.urlopen(BASE + "/api/health", timeout=1); break
            except Exception: time.sleep(.25)
        asyncio.run(main())
    finally: server.terminate(); server.wait()
