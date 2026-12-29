"""Chromium acceptance: the owner model check page. Reached from Settings; loads the fixed lines and questions;
plays each voice side with the user's own voice and style; shows both Coach answers side by side (and a friendly
message when the replacement isn't available); picks persist; the summary lists every pick. OpenAI is mocked."""
import asyncio, os, json, struct
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
HEALTH = {"ok":True, "ai":True, "provider":"openai", "passcode":True}
CATALOG = {"voiceLines":["Line one.", "Line two.", "Line three.", "Line four.", "Line five.", "Line six."],
           "textQuestions":["Q one?", "Q two?", "Q three?", "Q four?"],
           "speech":{"current":"gpt-4o-mini-tts", "replacement":"gpt-realtime-2.1-mini"},
           "text":{"current":"gpt-4.1-mini", "replacement":"gpt-6-luna"}, "shutdowns":{"speech":"2027-01-06", "text":"2027-01-14"}}
def wav():
    data = b"\x00\x00" * 800
    return b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 8000, 16000, 2, 16) + b"data" + struct.pack("<I", len(data)) + data
SEED = """async () => { const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  Object.assign(st.settings, {aiConsent:true, aiConsentProvider:'openai', aiPass:'pw'}); st.voiceStyle = 'intense'; await RWDB.put('kv','state', st); }"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM, args=["--autoplay-policy=no-user-gesture-required"])
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
        await ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE)
        calls = []
        async def handle(route):
            u = route.request.url
            if u.endswith("/api/health"): return await route.fulfill(status=200, content_type="application/json", body=json.dumps(HEALTH))
            if u.endswith("/api/model-check"):
                b = json.loads(route.request.post_data); calls.append(b)
                assert route.request.headers.get("x-rw-pass") == "pw"
                if b["kind"] == "catalog": return await route.fulfill(status=200, content_type="application/json", body=json.dumps(CATALOG))
                if b["kind"] == "voice": return await route.fulfill(status=200, content_type="audio/wav", body=wav(), headers={"X-RW-Model":CATALOG["speech"][b["engine"]], "X-RW-Ms":"900"})
                if b["engine"] == "replacement" and b["index"] == 1:
                    return await route.fulfill(status=502, content_type="application/json", body=json.dumps({"error":"OpenAI rejected this model — it may not be available on your account yet."}))
                return await route.fulfill(status=200, content_type="application/json", body=json.dumps({"text":f"{b['engine']} answer {b['index']}", "model":CATALOG["text"][b["engine"]], "ms":1500}))
            return await route.continue_() if u.startswith(BASE + "/") else await route.abort()
        await ctx.route("**/*", handle)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(300)
        await page.evaluate(SEED); await page.reload(); await page.wait_for_timeout(600)
        await page.goto(BASE + "/#settings/all"); await page.wait_for_timeout(400)
        await page.locator('a[href="#modelcheck"]').click()
        await expect(page.get_by_role("heading", name="Model check")).to_be_visible()
        await expect(page.locator("main")).to_contain_text("gpt-4o-mini-tts stops Jan 6, 2027")
        await expect(page.locator("main")).to_contain_text("gpt-4.1-mini stops Jan 14, 2027")
        await page.locator('[data-act=mcPlay][data-i="0"][data-engine="replacement"]').click()
        await expect(page.locator("#mcVoice0")).to_contain_text("Replacement (gpt-realtime-2.1-mini) · ready in 0.9 s")
        v = [c for c in calls if c["kind"] == "voice"][0]
        assert v == {"kind":"voice", "engine":"replacement", "index":0, "voice":v["voice"], "style":"intense"} and v["voice"], v
        await page.locator('[data-act=mcAsk][data-i="0"]').click()
        await expect(page.locator("#mcText0")).to_contain_text("current answer 0")
        await expect(page.locator("#mcText0")).to_contain_text("replacement answer 0")
        await expect(page.locator("#mcText0")).to_contain_text("gpt-6-luna · 1.5 s")
        await page.locator('[data-act=mcAsk][data-i="1"]').click()
        await expect(page.locator("#mcText1")).to_contain_text("may not be available on your account yet")
        await page.locator('[data-act=mcPick][data-kind="voice"][data-i="0"][data-v="replacement"]').click()
        await page.locator('[data-act=mcPick][data-kind="text"][data-i="0"][data-v="same"]').click()
        await expect(page.locator('[data-act=mcPick][data-kind="voice"][data-i="0"][data-v="replacement"]')).to_have_attribute("aria-checked", "true")
        await page.wait_for_timeout(300)
        await page.reload(); await page.wait_for_timeout(800)
        await expect(page.locator('[data-act=mcPick][data-kind="voice"][data-i="0"][data-v="replacement"]')).to_have_attribute("aria-checked", "true")
        await expect(page.locator("main")).to_contain_text("Voice: current 0 · replacement 1 · no difference 0")
        await page.locator("[data-act=mcCopy]").click(); await page.wait_for_timeout(300)
        summary = await page.evaluate("() => navigator.clipboard.readText()")
        assert "1. replacement" in summary and "Q1. no difference" in summary and "Q2. not rated" in summary, summary
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: model check reached from Settings; shutdown dates shown; replacement voice plays with the user's voice and style; both Coach answers side by side; unavailable model explained; picks persist across reload; summary copied")

asyncio.run(main())
