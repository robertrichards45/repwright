"""Owner report 2026-12-18: in Talk to Coach, a plan change Coach proposed said "waiting for your approval" with
nothing on screen. Through the live call's change tool, the proposal must show in the voice sheet with Confirm and
Cancel, nothing may be saved before Confirm, and Confirm must save it. Mocked realtime peer and AI, no network."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
BLOCK = lambda ops, title: "```beyondrep-change\n" + json.dumps({"title":title, "reason":"Easier on the elbows.", "scope":"program", "operations":ops}) + "\n```"
PEER = """window.fixturePeers=[];
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{const t={enabled:true,stop(){}};return {getTracks:()=>[t],getAudioTracks:()=>[t]};}});
  window.RTCPeerConnection=class{
    constructor(){fixturePeers.push(this);} addTrack(){}
    createDataChannel(){return this.events={sent:[],send(d){this.sent.push(JSON.parse(d));},close(){}};}
    async createOffer(){return {sdp:'mock offer'};} async setLocalDescription(o){this.localDescription=o;}
    async setRemoteDescription(){this.events.onopen();} close(){}
    emit(obj){this.events.onmessage({data:JSON.stringify(obj)});}
  };"""

async def run(b, request, ai_text, expect_text, decide="confirm"):
    ctx = await b.new_context(viewport={"width":390,"height":844}, is_mobile=True, service_workers="block")
    reply = {"text":ai_text}
    async def route(r):
        u = r.request.url.split("?",1)[0]
        if not u.startswith(BASE+"/"): return await r.abort()
        if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        if u.endswith("/api/live-coach"): return await r.fulfill(body="local mock SDP")
        if "/api/ai" in u: return await r.fulfill(json={"text":reply["text"]})
        return await r.continue_()
    await ctx.route("**/*", route)
    await ctx.add_init_script(PEER)
    page = await ctx.new_page(); page.set_default_timeout(10000); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE+"/#coach"); await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{const s=window.__rw.state.S;
      Object.assign(s,{imported:true,welcomeDismissed:true});
      Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:true,coachMicMuted:false,coachAutoApply:false,guideAutoStart:false,units:'lb'});
      await RWDB.put('programs','keep',{id:'keep',name:'Saved plan',weeksTotal:4,blocks:[{name:'Base',weeks:[1,2,3,4],days:[{dow:1,name:'Upper A',items:[
        {exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:3,reps:'8',load:'',rest:120},
        {exId:'dumbbell-curl',ex:'Dumbbell curl',kind:'accessory',sets:3,reps:'12',load:'',rest:60}]}]}]});
      s.activeProgramId='keep';s.startDate=new Date().toISOString().slice(0,10);
      await RWDB.put('kv','state',s);await RWDB.put('kv','chat',[]);}""")
    await page.reload(); await page.wait_for_function("()=>!!window.__rw?.state.S")
    plan = lambda: page.evaluate("async()=>{const p=(await RWDB.all('programs')).map(x=>Array.isArray(x)?x[1]:x).find(x=>x.id==='keep');return JSON.stringify(p)}")
    before = await plan()
    await page.get_by_role("button", name="Talk to Coach", exact=True).first.click()
    panel = page.get_by_role("dialog", name="Talk to Coach", exact=True)
    start = panel.get_by_role("button", name="Start live voice", exact=True)
    await page.wait_for_timeout(500)
    if await start.is_visible(): await start.click()
    await expect(panel.locator("#liveCoachStatus")).to_contain_text("Connected")
    await page.evaluate("""words=>fixturePeers.at(-1).emit({type:'response.function_call_arguments.done',name:'beyondrep_change',call_id:'c1',response_id:'r1',
      arguments:JSON.stringify({request:words})})""", request)
    await page.wait_for_function("()=>fixturePeers.at(-1).events.sent.some(m=>m.type==='conversation.item.create')", timeout=15000)
    said = await page.evaluate("()=>JSON.parse(fixturePeers.at(-1).events.sent.find(m=>m.type==='conversation.item.create').item.output)")
    pending = panel.locator("#liveCoachPending")
    plan_panel = panel.locator("#liveCoachPlanReview")
    shown = pending if await pending.is_visible() else plan_panel
    await expect(shown).to_be_visible()
    await expect(shown).to_contain_text(expect_text)
    assert said["awaitingAnswer"] is True and "saved" in said and said["saved"] is False, said
    assert await plan() == before, "nothing saved before Confirm"
    if shown == pending:
        await panel.locator("#liveCoachConfirm" if decide == "confirm" else "#liveCoachCancel").click()
        await expect(pending).to_be_hidden(timeout=10000)
        await page.wait_for_timeout(600)
        if decide == "confirm": assert await plan() != before and "hammer" in (await plan()).lower(), "Confirm saved the plan change"
        else: assert await plan() == before, "Cancel left the plan unchanged"
        note = await page.evaluate("()=>fixturePeers.at(-1).events.sent.filter(m=>m.type==='conversation.item.create'&&m.item.type==='message').map(m=>m.item.content[0].text)")
        assert note and ("Confirm" if decide == "confirm" else "Cancel") in note[-1], note
    assert not errors, errors
    await ctx.close()
    return "pending" if shown == pending else "plan-review"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        how = await run(b, "my elbows hurt, can my plan use something gentler than curls from now on",
            "Hammer curls keep your wrists neutral, which is usually kinder to elbows.\n" + BLOCK([{"op":"replace","from":"Dumbbell curl","to":"Hammer curl"}], "Hammer curls instead of curls in your plan"),
            "Hammer curls")
        await run(b, "my elbows hurt, can my plan use something gentler than curls from now on",
            "Hammer curls are kinder.\n" + BLOCK([{"op":"replace","from":"Dumbbell curl","to":"Hammer curl"}], "Hammer curls instead of curls in your plan"),
            "Hammer curls", decide="cancel")
        await b.close()
    print(f"PASS Talk to Coach: a proposed plan change from the live call shows on screen ({how}); nothing saved before Confirm; Confirm saves, Cancel leaves it, the voice model is told")
asyncio.run(main())
