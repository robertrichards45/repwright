"""Startup and screen-switch timing (UI lane). 390x844 mobile, 4x CPU throttle (older-iPhone proxy), cold cache,
loopback server, no AI. Prints median of N runs: first contentful paint, app ready, bytes transferred, and the time
to switch to each main tab. Usage: python3 tools/perf_probe.py [runs]"""
import asyncio, json, os, statistics, sys
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
RUNS = int(sys.argv[1]) if len(sys.argv) > 1 else 3
async def once(b):
    ctx = await b.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True, service_workers="block")
    await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
    page = await ctx.new_page(); cdp = await ctx.new_cdp_session(page)
    await cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4}); await cdp.send("Network.enable")
    total = {"b": 0}
    cdp.on("Network.loadingFinished", lambda e: total.__setitem__("b", total["b"] + e.get("encodedDataLength", 0)))
    t0 = await page.evaluate("()=>0") if False else None
    await page.goto(BASE + "/#today", wait_until="commit")
    await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S", timeout=60000)
    m = await page.evaluate("""()=>{const p=performance.getEntriesByType('paint').find(e=>e.name==='first-contentful-paint');
      const n=performance.getEntriesByType('navigation')[0];return {fcp:p?Math.round(p.startTime):null, dcl:Math.round(n.domContentLoadedEventEnd), ready:Math.round(performance.now())}}""")
    cls = await page.evaluate("""()=>new Promise(r=>{let v=0;new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput)v+=e.value}).observe({type:'layout-shift',buffered:true});setTimeout(()=>r(Math.round(v*1000)/1000),300)})""")
    sw = {}
    for tab in ("train", "progress", "library", "more", "today"):
        sw[tab] = await page.evaluate("""async t=>{const s=performance.now();location.hash=t;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return Math.round(performance.now()-s)}""", tab)
    m.update(cls=cls, kb=round(total["b"]/1024), **{"to_"+k: v for k, v in sw.items()})
    await ctx.close(); return m
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        runs = [await once(b) for _ in range(RUNS)]
        await b.close()
    med = {k: statistics.median([r[k] for r in runs if r[k] is not None]) for k in runs[0]}
    print(json.dumps(med))
asyncio.run(main())
