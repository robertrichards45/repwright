"""Mounted synthetic realtime transcript, local-only opt-in diagnostics and account scope."""
import asyncio, os, json
from playwright.async_api import async_playwright, expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
PEER="""window.fixturePeers=[];
Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{const t={enabled:true,stop(){}};return {getTracks:()=>[t],getAudioTracks:()=>[t]};}});
window.RTCPeerConnection=class{
 constructor(){fixturePeers.push(this)} addTrack(){}
 createDataChannel(){return this.events={sent:[],send(d){this.sent.push(JSON.parse(d))},close(){}}}
 async createOffer(){return {sdp:'mock offer'}} async setLocalDescription(o){this.localDescription=o}
 async setRemoteDescription(){this.events.onopen()} close(){}
 emit(obj){this.events.onmessage({data:JSON.stringify(obj)})}
};"""
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
  ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
  await ctx.grant_permissions(["clipboard-read","clipboard-write"],origin=BASE)
  posts=[]; typed_ai=[]
  async def route(r):
   u=r.request.url.split("?",1)[0]
   if not u.startswith(BASE+"/"): return await r.abort()
   if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
   if u.endswith("/api/live-coach"): return await r.fulfill(body="local mock SDP")
   if "/api/ai" in u:
    typed_ai.append(json.loads(r.request.post_data or "{}"))
    return await r.fulfill(json={"text":"Let me check the recovery countdown.\n```beyondrep-tools\n"+json.dumps({"calls":[{"tool":"timer","action":"status"}]})+"\n```"})
   if r.request.method!="GET": posts.append((u,r.request.post_data)); return await r.abort()
   return await r.continue_()
  await ctx.route("**/*",route); await ctx.add_init_script(PEER)
  page=await ctx.new_page(); page.set_default_timeout(12000)
  await page.goto(BASE+"/#coach"); await page.wait_for_function("()=>!!window.__rw?.state.S")
  await page.evaluate("""async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});
    Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:true,coachMicMuted:false,guideAutoStart:false,coachAutoApply:false});
    await RWDB.put('kv','state',s);await RWDB.put('kv','chat',[]);
    await RWDB.put('kv','active',{id:'trace-workout',name:'Workout',start:Date.now()-120000,swaps:[],
    exercises:[{uid:'bike',exId:'stationary-bike',name:'Stationary bike',kind:'cardio',target:{sets:1,mins:15},sets:[{id:'open',t:'n',done:false,min:'',dist:''}]}]});}""")
  await page.reload(); await page.wait_for_function("()=>!!window.__rw?.state.S")
  async def open_call():
   await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
   panel=page.get_by_role("dialog",name="Talk to Coach",exact=True)
   await page.wait_for_timeout(500)
   start=panel.get_by_role("button",name="Start live voice",exact=True)
   if await start.is_visible(): await start.click()
   await expect(panel.locator("#liveCoachStatus")).to_contain_text("Connected")
   return panel
  async def emit(identity,user,reply):
   await page.evaluate("""([id,user,reply])=>{const peer=fixturePeers.at(-1);
    peer.emit({type:'conversation.item.input_audio_transcription.completed',item_id:id,transcript:user});
    peer.emit({type:'response.audio_transcript.done',item_id:id+'-a',transcript:reply});
    peer.emit({type:'response.output_audio_transcript.done',item_id:id+'-a',transcript:reply});}""",[identity,user,reply])
  user="Actually, one easy bike interval only, please."
  reply="I heard you ask for just one easy interval."
  panel=await open_call(); await emit("off",user,reply)
  await page.wait_for_function("async()=>{const h=await RWDB.get('kv','chat');return h?.some(m=>m.content==='I heard you ask for just one easy interval.')}")
  assert not (await page.evaluate("()=>RWDB.coachTroubleshooting('read')"))["rows"]
  await panel.get_by_role("button",name="Close",exact=True).click()
  await page.reload(); await expect(page.locator("#chat")).to_contain_text(user)
  assert await page.locator("#chat .msg").filter(has_text=reply).count()==1
  print("PASS ordinary voice history preserves actual recognized words and reply across reload; diagnostic off by default")
  await page.goto(BASE+"/#train"); await page.locator(".train-more>summary").click(); await page.locator("[data-act=coachTroubleshoot]").click()
  await expect(page.get_by_role("heading",name="Private Coach troubleshooting")).to_be_visible()
  assert await page.evaluate("()=>window.__rw.state.ACTIVE?.id")=="trace-workout"
  await page.get_by_role("button",name="Report problem without transcript").click()
  await expect(page.locator("#reportLayer")).to_be_visible()
  await expect(page.locator("#rpText")).to_have_value("")
  assert page.url.endswith("#train") and await page.evaluate("()=>window.__rw.state.ACTIVE?.id")=="trace-workout"
  await page.locator("#rpCancel").click()
  await page.get_by_role("button",name="Turn on full local Coach transcript").click()
  await expect(page.get_by_text("Full transcript is on.",exact=False)).to_be_visible()
  await page.get_by_role("button",name="Done",exact=True).click()
  await page.goto(BASE+"/#coach")
  typed="Could you manage the countdown for this recovery block?"
  await page.locator("#coachIn").fill(typed); await page.locator("#coachIn").press("Enter")
  await page.wait_for_function("async(q)=>{const h=await RWDB.get('kv','chat');const t=await RWDB.coachTroubleshooting('read');return h?.some(m=>m.role==='user'&&m.content===q)&&t.rows.some(r=>r.path==='Coach tool'&&r.heard.includes('timer')&&r.heard.includes('status'))}",arg=typed)
  assert typed_ai and typed_ai[-1]["messages"][-1]["content"]==typed, typed_ai
  assert (await page.evaluate("async()=> (await RWDB.get('kv','chat')).filter(m=>m.role==='user').map(m=>m.content)")).count(typed)==1
  await page.reload(); await expect(page.locator("#chat")).to_contain_text(typed)
  print("PASS typed original request survives structured timer tool dispatch and reload")
  panel=await open_call(); await emit("on","Could we do just a short easy ride, not the whole block?","One short easy ride, understood.")
  await page.wait_for_function("async()=>{const x=await RWDB.coachTroubleshooting('read');return x.rows.some(r=>r.reply==='One short easy ride, understood.')}")
  await page.evaluate("""()=>fixturePeers.at(-1).emit({type:'response.function_call_arguments.done',name:'beyondrep_timer',call_id:'fixture-timer',response_id:'fixture-response',arguments:JSON.stringify({action:'invalid synthetic timer action'})})""")
  await page.wait_for_function("async()=>{const x=await RWDB.coachTroubleshooting('read');return x.rows.some(r=>r.path==='Coach tool'&&r.heard.includes('invalid synthetic timer action')&&r.status==='not saved')}")
  assert not await page.evaluate("async()=> (await RWDB.get('kv','chat')).some(m=>m.role==='user'&&m.content.includes('invalid synthetic timer action'))")
  await panel.get_by_role("button",name="Close",exact=True).click()
  await page.goto(BASE+"/#diagnostics"); await page.locator("[data-act=coachTroubleshoot]").click()
  review=page.get_by_role("textbox",name="Review before copying")
  await expect(review).to_have_value(__import__("re").compile("Could we do just a short easy ride"))
  await review.fill("Redacted synthetic exchange"); await page.get_by_role("button",name="Copy reviewed trace").click()
  await expect(page.get_by_text("Trace copied. Share it only if you choose.",exact=True)).to_be_visible()
  assert await page.evaluate("()=>navigator.clipboard.readText()")=="Redacted synthetic exchange"
  await page.get_by_role("button",name="Use reviewed excerpt in report draft").click()
  await expect(page.locator("#rpText")).to_have_value("Redacted synthetic exchange")
  await expect(page.locator("#rpPreview")).to_contain_text("Redacted synthetic exchange")
  assert "short easy ride" not in await page.locator("#rpPreview").text_content()
  assert not any("Redacted synthetic exchange" in (body or "") for _,body in posts)
  await page.locator("#rpCancel").click()
  await page.get_by_role("button",name="Done",exact=True).click()
  # Same local database, simulated signed-in account identity switch.
  await page.evaluate("""()=>{window.realMemoryClient=RWMemoryClient;window.fixtureScope='chat:acct:fixtureB';window.RWMemoryClient={...realMemoryClient,chatKey:()=>fixtureScope};window.dispatchEvent(new Event('rw-coach-memory-scope'));}""")
  assert not (await page.evaluate("()=>RWDB.coachTroubleshooting('read')"))["enabled"]
  await page.evaluate("""()=>{fixtureScope='chat';window.dispatchEvent(new Event('rw-coach-memory-scope'));}""")
  assert (await page.evaluate("()=>RWDB.coachTroubleshooting('read')"))["full"]
  await page.locator("[data-act=coachTroubleshoot]").click()
  await page.get_by_role("button",name="Turn off and clear").click()
  await expect(page.get_by_text("Recording is off.",exact=True)).to_be_visible()
  assert not (await page.evaluate("()=>RWDB.coachTroubleshooting('read')"))["rows"]
  assert not any("short easy ride" in (body or "") for _,body in posts),posts
  print("PASS opt-in exact diagnostic, edited clipboard export, account isolation, revocation and no raw diagnostic submission")
  await browser.close()
asyncio.run(main())
