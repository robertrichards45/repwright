"""Coach memory in plain typed words (AI Coach directive, persistent client memory): "remember that I hate lunges" and
"I prefer dumbbells over barbells" are saved only after a review; "what do you know about me" reads goals and notes on
the device; "forget that I hate lunges" deletes that one note after a review. Nothing leaves the device; no AI."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
MEM = "async()=>JSON.stringify(((await RWDB.get('kv','state')).coachMemory||[]).map(e=>[e.kind,e.text]))"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
        sent = []
        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
            if r.request.method != "GET": sent.append(u); return await r.abort()
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
          Object.assign(s,{imported:true,welcomeDismissed:true,coachMemory:[]});s.profile={...(s.profile||{}),goals:['strength'],daysPerWeek:4,sessionMin:60};
          await RWDB.put('kv','state',s);}""")
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()")
        await page.goto(BASE+"/#coach"); await expect(page.locator("#coachIn")).to_be_visible()
        async def ask(q):
            await page.locator("#coachIn").fill(q); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("""q=>{const rows=[...document.querySelectorAll('#chat .msg')];
              const i=rows.findLastIndex(r=>r.classList.contains('u'));
              return i>=0&&rows[i].innerText.trim()===q&&rows.slice(i+1).some(r=>r.classList.contains('a'));}""", arg=q)
            return page.locator("#chat .msg.a").last
        async def yes(text):
            await page.locator("[data-act=coachChangeConfirm]").last.click()
            await expect(page.locator("#chat .msg.a").last).to_contain_text(text)

        await expect(await ask("remember that I hate lunges")).to_contain_text("Save “I hate lunges” to Coach memory?")
        assert await page.evaluate(MEM) == "[]", "nothing saved before confirming"
        await yes("Saved to Coach memory: “I hate lunges”.")
        await expect(await ask("I prefer dumbbells over barbells")).to_contain_text("Save “Likes dumbbells over barbells” to Coach memory?")
        await yes("Saved to Coach memory")
        mem = json.loads(await page.evaluate(MEM))
        assert ["dislike","I hate lunges"] in mem and ["like","Likes dumbbells over barbells"] in mem, mem
        print("  ok notes are saved only after a yes, with their kind")

        r = await ask("what do you know about me")
        await expect(r).to_contain_text("Training 4 days a week, about 60 minutes.")
        await expect(r).to_contain_text("I hate lunges; Likes dumbbells over barbells")
        print("  ok 'what do you know about me' reads goals and notes on the device")

        await expect(await ask("forget that I hate lunges")).to_contain_text("Delete “I hate lunges” from Coach memory?")
        await yes("Deleted from Coach memory: “I hate lunges”.")
        assert json.loads(await page.evaluate(MEM)) == [["like","Likes dumbbells over barbells"]]
        await expect(await ask("forget that I love burpees")).to_contain_text("Nothing was deleted.")
        print("  ok 'forget that…' deletes exactly one matching note after a yes")
        assert not errors, errors
        assert not sent, sent
        await b.close()
    print("PASS Coach memory from plain words: reviewed saves and deletes, on-device readback")
asyncio.run(main())
