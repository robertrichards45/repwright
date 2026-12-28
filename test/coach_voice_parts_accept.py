"""Live voice, several things in one breath (real-AI run 7, 2026-12-28): the parts after the first review used to be
dropped while Coach said everything was saved. Real voice client, plan engine and storage; the voice model is scripted."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright, expect
sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("REPWRIGHT_LIVE_URL", os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3123")); os.environ.setdefault("REPWRIGHT_LIVE_PASSCODE", "x")
from real_ai_coach_first import SEED, PEER
BASE = os.environ["REPWRIGHT_LIVE_URL"].rstrip("/")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", bypass_csp=True, timezone_id="America/New_York")
        async def route(r):
            u = r.request.url
            if not u.startswith(BASE + "/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"live":True,"provider":"openai","openai":True,"passcodeRequired":True})
            if u.endswith("/api/live-coach"): return await r.fulfill(body="v=0\r\nm=audio 1 x\r\n", content_type="application/sdp")
            return await (r.continue_() if r.request.method == "GET" else r.abort())
        await ctx.route("**/*", route)
        outputs, n = [], 0
        async def sent(_s, data):
            e = json.loads(data)
            if e.get("item", {}).get("type") == "function_call_output": outputs.append(json.loads(e["item"]["output"]))
        await ctx.expose_binding("cfSend", sent); await ctx.add_init_script(PEER)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#coach"); await expect(page.locator("#coachIn")).to_be_visible(timeout=20000)
        await page.evaluate(SEED, False); await page.reload(); await expect(page.locator("#coachIn")).to_be_visible(timeout=20000)
        await page.get_by_role("button", name="Talk to Coach", exact=True).first.click(); await page.wait_for_timeout(800)
        start = page.locator("#liveCoachStart")
        if await start.is_visible() and await start.is_enabled(): await start.click()
        await page.wait_for_function("()=>window.cfPeers.length&&cfPeers.at(-1).localDescription", timeout=15000); await page.wait_for_timeout(1000)
        emit = lambda e: page.evaluate("e=>cfPeers.at(-1).emit(e)", e)
        async def turn(words, name, args):
            nonlocal n; n += 1; item, rid, had = f"i{n}", f"r{n}", len(outputs)
            for e in ({"type":"input_audio_buffer.speech_started","item_id":item}, {"type":"input_audio_buffer.speech_stopped","item_id":item}, {"type":"input_audio_buffer.committed","item_id":item},
                      {"type":"conversation.item.input_audio_transcription.completed","item_id":item,"transcript":words}, {"type":"response.created","response":{"id":rid}},
                      {"type":"response.function_call_arguments.done","response_id":rid,"item_id":"f"+rid,"call_id":"c"+rid,"name":name,"arguments":json.dumps(args)},
                      {"type":"response.done","response":{"id":rid,"status":"completed","output":[]}}): await emit(e)
            for _ in range(60):
                if len(outputs) > had: return outputs[-1]
                await page.wait_for_timeout(200)
            raise AssertionError(f"no answer to {name}")
        saved = lambda: page.evaluate("async()=>{const p=await RWDB.get('programs','base'),s=await RWDB.get('kv','state'),d=n=>p.blocks.at(-1).days.find(x=>x.dow===n).items;return [d(2).find(i=>i.exId==='barbell-curl').rest,d(5).find(i=>i.exId==='barbell-bent-over-row').sets,s.settings.restDefault]}")
        edit = lambda op: {"tool":"beyondrep_workout_edit","scope":"program","operations":[op]}
        first = await turn("45 seconds on tuesday curls, friday rows to four sets, and default rest 75", "beyondrep_batch", {"calls":[
            edit({"op":"update","exercise":"Barbell curl","rest":45,"day":"Tuesday"}), edit({"op":"update","exercise":"Barbell bent-over row","sets":4,"day":"Friday"}),
            {"tool":"beyondrep_settings","changes":[{"key":"restDefault","value":75}],"summary":"rest"}]})
        assert first["awaitingAnswer"] and not first["saved"], first
        assert await saved() == [120, 3, 90], "nothing is saved before the yes"
        second = await turn("yes", "beyondrep_confirm", {"heard":"yes"})
        assert await saved() == [45, 4, 90], (second, "both plan edits are one change")
        assert second["awaitingAnswer"] and "NOT saved yet" in second["say"] and "75 s" in second["say"], second
        third = await turn("yes", "beyondrep_confirm", {"heard":"yes"})
        assert await saved() == [45, 4, 75], third
        assert third["saved"] and not third["awaitingAnswer"], third
        # Letting Coach change things without asking still takes a tap.
        await turn("stop asking me before changes", "beyondrep_settings", {"changes":[{"key":"coachAutoApply","value":True}]})
        fourth = await turn("yes", "beyondrep_confirm", {"heard":"yes"})
        assert not fourth["saved"] and not await page.evaluate("async()=>(await RWDB.get('kv','state')).settings.coachAutoApply"), fourth
        assert not errors, errors
        await browser.close(); print("coach_voice_parts_accept OK")
asyncio.run(main())
