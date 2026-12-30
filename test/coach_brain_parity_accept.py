"""Free, scripted tool outputs. Compare five actual write/readback pairs across typed chat and the live voice data channel.
Audio recognition and model decisions are separate device and dialogue tests. No external hosts or accounts."""
import asyncio
import json
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
os.environ.setdefault("REPWRIGHT_LIVE_URL", BASE)
os.environ.setdefault("REPWRIGHT_LIVE_PASSCODE", "fixture")
from real_ai_coach_first import PEER, SEED

# A change of mind, a shorter visit, a progression, and a later revision.
REQUESTS = [
    ("Can you make the gaps between my Tuesday curls a minute from now on?", 2, "Barbell curl", "rest", 60),
    ("Actually, I need another quarter minute between those Tuesday curls.", 2, "Barbell curl", "rest", 75),
    ("Friday is rushed. Trim the Friday barbell rows to two sets going forward.", 5, "Barbell bent-over row", "sets", 2),
    ("Let's make the Thursday squat four sets each week.", 4, "Back squat", "sets", 4),
    ("Change only the Tuesday bench break to two and a half minutes every week.", 2, "Barbell bench press", "rest", 150),
]

STORED = """async specs=>{
  const p=await RWDB.get('programs','base'),s=await RWDB.get('kv','state');
  if(s.activeProgramId!=='base'||s.settings.coachAutoApply!==false)throw Error("settings changed");
  return specs.map(([,dow,exercise,key])=>p.blocks.at(-1).days.find(d=>d.dow===dow).items.find(z=>z.ex===exercise)[key]);
}"""

async def run(browser, live):
    ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", bypass_csp=True, timezone_id="America/New_York")
    pending, outputs, errors = [], [], []

    async def route(r):
        u = r.request.url
        if not u.startswith(BASE+"/"): return await r.abort()
        if u.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"live":True,"provider":"openai","openai":True,"passcodeRequired":True})
        if u.endswith("/api/live-coach"):
            return await r.fulfill(body="v=0\r\nm=audio 1 x\r\n",content_type="application/sdp")
        if u.endswith("/api/ai"):
            data = r.request.post_data_json
            if data.get("task")!="coach" or live or not pending:
                return await r.fulfill(json={"text":"Check the current review."})
            assert data.get("unifiedTools")
            out = pending.pop(0)
            return await r.fulfill(json={"text":"```beyondrep-tools\n"+json.dumps([out])+"\n```","nativeTools":True})
        return await (r.continue_() if r.request.method=="GET" else r.abort())

    async def sent(_source, raw):
        item = json.loads(raw).get("item",{})
        if item.get("type")=="function_call_output": outputs.append(json.loads(item["output"]))

    await ctx.route("**/*",route)
    if live:
        await ctx.expose_binding("cfSend",sent)
        await ctx.add_init_script(PEER)
    page = await ctx.new_page()
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#coach")
    await expect(page.locator("#coachIn")).to_be_visible(timeout=20000)
    await page.evaluate(SEED,False)
    await page.reload()
    await expect(page.locator("#coachIn")).to_be_visible(timeout=20000)
    if live:
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        start = page.locator("#liveCoachStart")
        await page.wait_for_timeout(800)
        if await start.is_visible() and await start.is_enabled(): await start.click()
        await page.wait_for_function("()=>window.cfPeers.length&&cfPeers.at(-1).localDescription")
        await page.wait_for_timeout(1000)

    async def speak(words,name,args):
        count = len(outputs)
        item,rid = f"i{count}",f"r{count}"
        events = [
            {"type":"input_audio_buffer.speech_started","item_id":item},
            {"type":"input_audio_buffer.speech_stopped","item_id":item},
            {"type":"input_audio_buffer.committed","item_id":item},
            {"type":"conversation.item.input_audio_transcription.completed","item_id":item,"transcript":words},
            {"type":"response.created","response":{"id":rid}},
            {"type":"response.function_call_arguments.done","response_id":rid,"item_id":"f"+rid,"call_id":"c"+rid,"name":name,"arguments":json.dumps(args)},
            {"type":"response.done","response":{"id":rid,"status":"completed","output":[]}}]
        for e in events: await page.evaluate("e=>cfPeers.at(-1).emit(e)",e)
        for _ in range(60):
            if len(outputs)>count: return outputs[-1]
            await page.wait_for_timeout(200)
        raise AssertionError(f"No output for {name}")

    history = []
    saved = lambda: page.evaluate(STORED,REQUESTS)
    for words,dow,exercise,key,value in REQUESTS:
        before = await saved()
        expected = [value if (d,e,k)==(dow,exercise,key) else old
                    for (_,d,e,k,_),old in zip(REQUESTS,before)]
        assert expected!=before
        day = {2:"Tuesday",4:"Thursday",5:"Friday"}[dow]
        args = {"scope":"program","operations":[{"op":"update","exercise":exercise,"day":day,key:value}]}
        if live:
            first = await speak(words,"beyondrep_workout_edit",args)
            assert first.get("awaitingAnswer") and not first.get("saved"),first
            assert await saved()==before
            result = await speak("Yes, go ahead.","beyondrep_confirm",{"heard":"Yes, go ahead."})
            assert result.get("saved") and not result.get("awaitingAnswer"),result
        else:
            pending.append({"tool":"workout_edit",**args})
            await page.locator("#coachIn").fill(words)
            await page.locator("#coachIn").press("Enter")
            action=page.locator("#chat [data-act=coachChangeConfirm]").last
            try: await expect(action).to_be_visible(timeout=10000)
            except AssertionError:
                print((await page.locator("#chat").inner_text())[-500:])
                raise
            assert await saved()==before
            await action.click()
            await expect(page.locator("#chat .cc-card").last).to_contain_text("Saved",timeout=10000)
        actual=await saved()
        assert actual==expected,(words,before,expected,actual)
        history.append(actual)
        print("Voice" if live else "Typed",day,exercise,key,value,"verified")
    await page.reload()
    await expect(page.locator("#coachIn")).to_be_visible(timeout=20000)
    assert await saved()==history[-1]
    assert not errors,errors
    await ctx.close()
    return history

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        typed=await run(b,False)
        assert await run(b,True)==typed
        await b.close()
        print("PASS Five paired changes, each saved once after approval, same results after reload")

if __name__=="__main__": asyncio.run(main())
