"""Saves survive a lost on-device database connection (owner Command Center: critical "A save to this device failed").
iOS closes IndexedDB connections while the app is suspended; the app used to keep the dead connection, so every
later save failed until restart. Now a closed connection is detected and reopened, and a transaction that fails
because of the connection (not the data) is retried once. Real data errors still surface."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ENGINE = os.environ.get("REPWRIGHT_BROWSER", "chromium")
INIT = """
  window.__dbs = new Set(); window.__failNext = 0; window.toasts = [];
  const original = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...args) {
    __dbs.add(this);
    if (__failNext > 0) { __failNext--; throw new DOMException("Connection to Indexed Database server lost. Refresh the page to try again", "UnknownError"); }
    return original.apply(this, args);
  };
  // Like iOS suspending the app: every open connection is closed underneath the page.
  window.__loseConnection = () => { for (const db of __dbs) db.close(); __dbs.clear(); };
  document.addEventListener('DOMContentLoaded',()=>new MutationObserver(m=>m.forEach(r=>r.addedNodes.forEach(n=>{
    if(n.classList&&n.classList.contains('toast'))toasts.push(n.innerText.trim())}))).observe(document.body,{childList:true}));
"""


async def main():
    async with async_playwright() as p:
        browser = await (p.webkit.launch() if ENGINE == "webkit" else p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM")))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
        async def route(r):
            u = r.request.url
            if not u.startswith(BASE + "/"):
                return await r.abort()
            if u.endswith("/api/health"):
                return await r.fulfill(json={"ok": True, "ai": False, "passcode": False})
            return await r.continue_()
        await ctx.route("**/*", route)
        await ctx.add_init_script(INIT)
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#train")
        await expect(page.get_by_role("button", name="Blank workout", exact=True)).to_be_visible()
        await page.evaluate("""async()=>{const now=Date.now();
          await RWDB.put('kv','active',{id:'w',name:'Workout',start:now-10000,swaps:[],exercises:[
            {uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',target:{sets:3,reps:8,rest:90},
             sets:[1,2,3].map(i=>({id:'b'+i,t:'n',r:'8',w:'135',u:'lb',done:false}))}]});}""")
        await page.reload()
        await expect(page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]')).to_be_visible()

        async def done_sets():
            return sum(1 for z in (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["sets"] if z.get("done"))

        # 1. The connection is closed underneath the app (iOS suspend), then a set is logged.
        await page.evaluate("()=>__loseConnection()")
        await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].sets[0].done===true")
        assert await done_sets() == 1

        # 2. The browser reports the connection lost when the save starts: retried once on a fresh connection.
        skip = page.get_by_role("button", name="Skip rest")
        if await skip.count():
            await skip.first.click()
        await page.evaluate("()=>{__failNext=1;}")
        await page.locator('[data-act=doneSet][data-ei="0"][data-si="1"]').click()
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].sets[1].done===true")
        assert await page.evaluate("()=>__failNext") == 0

        # 3. Direct reads and writes after another loss.
        await page.evaluate("()=>__loseConnection()")
        assert await page.evaluate("async()=>{await RWDB.put('kv','reconnectProbe',{ok:1});return (await RWDB.get('kv','reconnectProbe')).ok}") == 1
        await page.evaluate("()=>RWDB.del('kv','reconnectProbe')")

        # 4. A multi-store operation that fails on a lost connection resets it, so the next save works.
        await page.evaluate("()=>{__failNext=1;}")
        try:
            await page.evaluate("()=>RWDB.readActiveAndSessions()")
        except Exception:
            pass
        assert await page.evaluate("async()=>{await RWDB.put('kv','reconnectProbe',{ok:2});const v=(await RWDB.get('kv','reconnectProbe')).ok;await RWDB.del('kv','reconnectProbe');return v}") == 2

        # 5. Real data errors are not hidden by the retry.
        err = await page.evaluate("async()=>{try{await RWDB.put('kv','bad',{fn:()=>1});return 'saved'}catch(e){return e.name}}")
        assert err == "DataCloneError", err

        # 6. No "couldn't save" warning was shown and no save failure was recorded.
        toasts = await page.evaluate("()=>toasts")
        assert not any("Couldn't save" in t or "Couldn’t save" in t for t in toasts), toasts
        queue = await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','diagQueue')||[])")
        assert "save.failed" not in queue, queue
        assert not errors, errors
        await browser.close()
    print(f"PASS storage reconnect ({ENGINE}): saves survive a lost database connection; real data errors still surface")


asyncio.run(main())
