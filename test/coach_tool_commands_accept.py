"""Every on-device command the capability registry advertises to the AI is one the app actually handles: each
example is sent as an AI `command` tool call (mocked AI) and must be answered by an on-device handler, never
reported as unknown and never sent back to the AI. Guards against the registry promising commands that don't exist."""
import asyncio, json, os, re, subprocess
from playwright.async_api import async_playwright
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
REG = json.loads(subprocess.check_output(["node", "-e", "const R=require('./public/coach-capabilities.js');console.log(JSON.stringify(R.LIST.filter(c=>c.via==='command'&&c.example&&c.status!=='excluded').map(c=>[c.id,c.example])))"],
                                          cwd=os.path.join(os.path.dirname(__file__), "..")))
TOOLS = lambda calls: "```beyondrep-tools\n" + json.dumps({"calls":calls}) + "\n```"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
        calls, reply = [], {"text":""}
        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if "/api/ai" in u: calls.append(1); return await r.fulfill(json={"text":reply["text"]})
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        bad = []
        for cid, example in REG:
            await page.goto(BASE+"/#import"); await page.wait_for_function(READY); await page.wait_for_timeout(500)
            if await page.locator("text=Import plan").count(): await page.click("text=Import plan"); await page.wait_for_timeout(800)
            await page.evaluate(SEED, True)
            await page.evaluate("async()=>{const s=await RWDB.get('kv','state');Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',nutritionOn:true});await RWDB.put('kv','state',s);}")
            await page.goto(BASE+"/#coach"); await page.reload(); await page.wait_for_function(READY); await page.locator("#coachIn").wait_for()
            reply["text"] = "Sure.\n" + TOOLS([{"tool":"command","text":example}])
            n, c0 = await page.locator("#chat .msg.a").count(), len(calls)
            await page.locator("#coachIn").fill("please do this for me zq"); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n+1&&!document.querySelector('#chat .spin')", arg=n, timeout=15000)
            await page.wait_for_timeout(800)
            text = " // ".join([await page.locator("#chat .msg.a").nth(i).inner_text() for i in range(n, await page.locator("#chat .msg.a").count())])
            ok = "couldn’t do “" not in text and len(calls) - c0 == 1
            print(("  ok " if ok else "  FAIL ") + f"{cid}: {example!r} -> {text[6:150].replace(chr(10),' ')!r}")
            if not ok: bad.append(cid)
        assert not bad, bad
        assert not errors, errors
    print(f"PASS all {len(REG)} advertised Coach commands are handled on the device")
asyncio.run(main())
