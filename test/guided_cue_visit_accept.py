"""Delayed Guided preview audio must stay within the requesting screen visit. All speech is mocked."""
import asyncio,json,os
from playwright.async_api import async_playwright,expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
async def check(browser,displacement):
  ctx=await browser.new_context(viewport={'width':390,'height':844},service_workers='block')
  await ctx.add_init_script("""window.cueTrace=[];window.RW_NATIVE={guidedCoach:true,platform:'ios'};
    window.ReactNativeWebView={postMessage(raw){cueTrace.push(JSON.parse(raw))}};""")
  held,release,finished=(asyncio.Event() for _ in range(3))
  async def route(r):
    url=r.request.url
    if not url.startswith(BASE+'/'): return await r.abort()
    if url.endswith('/api/health'):
      return await r.fulfill(json=dict(ok=True,ai=True,passcode=True,provider='openai',guidedCueLookup=False))
    if url.endswith('/api/guided-voice'):
      b=json.loads(r.request.post_data)
      if not b.get('cacheOnly') and 'Barbell bench press' in b['text'] and not held.is_set():
        print('Held:',b['text'])
        held.set()
        await release.wait()
        try: return await r.fulfill(status=200,body=b'ID3stale-fixture',headers={'content-type':'audio/mpeg'})
        finally: finished.set()
      return await r.fulfill(status=404,json={'error':'fixture'})
    if r.request.method!='GET': return await r.abort()
    return await r.continue_()
  await ctx.route('**/*',route)
  page=await ctx.new_page()
  await page.goto(BASE)
  await page.wait_for_function('()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S')
  await page.evaluate("""async()=>{const s=__rw.state.S; Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',aiPass:'fixture',guideSpoken:true,readinessCheckIn:false});
    s.imported=true;s.welcomeDismissed=true;await RWDB.put('kv','state',s)}""")
  await page.reload()
  button=lambda name:page.get_by_role('button',name=name,exact=True)
  await button('Start blank workout').click()
  await button('Add exercise').click()
  await page.locator('#pickSafe').uncheck()
  await page.locator('#pickQ').fill('Barbell bench press')
  await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
  if not await page.locator('#guidedStatus').count():
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await button('Guided Coach options').click()
    if await page.locator('#guideSpoken').count(): await page.locator('#guideSpoken').check()
    if await page.locator('#guideStart').count(): await page.locator('#guideStart').click()
  await asyncio.wait_for(held.wait(),6)
  if displacement in ("away","round-trip"):
    await page.evaluate("""()=>new Promise(resolve=>{window.addEventListener('hashchange',resolve,{once:true});location.hash='#today';})""")
    await expect(page).to_have_url(BASE+'/#today')
    if displacement=='round-trip':
      await page.evaluate("()=>new Promise(resolve=>{window.addEventListener('hashchange',resolve,{once:true});location.hash='#train';})")
      await expect(page).to_have_url(BASE+'/#train')
  if displacement=='pagehide':
    await page.evaluate("()=>window.dispatchEvent(new Event('pagehide'))")
  release.set()
  await asyncio.wait_for(finished.wait(),4)
  await page.wait_for_timeout(500)
  delivered=await page.evaluate("""()=>cueTrace.some(x=>x.type==='guidedCue'&&atob(x.audio)==='ID3stale-fixture')""")
  print('Guided cue visit:', displacement, 'mock cue delivered:', delivered)
  await ctx.close()
  assert delivered == (displacement=="same")
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path=os.environ.get('REPWRIGHT_CHROMIUM'))
    for displacement in ("same","away","round-trip","pagehide"): await check(b,displacement)
asyncio.run(main())
