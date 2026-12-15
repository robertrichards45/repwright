"""Warm-up and cool-down tracked like working sets (owner request 2026-12-15): the warm-up card before the first
exercise lists exercises with set rows and checks, a loaded warm-up set starts a 1-minute rest, checking every row
records the warm-up, skipping removes the rows, and the cool-down rows unlock after the last working set. Warm-up
rows never change records, volume or the working sets. Synthetic plan, no AI, no network."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async () => {
  const dow = new Date().getDay();
  await RWDB.put('programs','pi',{id:'pi', name:'Phase plan', weeksTotal:4, blocks:[{name:'Base', weeks:[1,2,3,4], days:[
    {dow, name:'Upper body — strength', items:[{exId:'barbell-bench-press', ex:'Barbell bench press', kind:'main', sets:1, reps:'8', load:'', rest:120}]}]}]});
  const now = Date.now();
  await RWDB.put('sessions','prev',{id:'prev', name:'Upper', start:now-3*864e5, end:now-3*864e5+3600e3, source:'repwright', volumeLb:1280, setCount:1, prs:[],
    exercises:[{uid:'p1', exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', sets:[{id:'p1s', t:'n', w:'160', u:'lb', r:'8', done:true}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'pi', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  st.profile = {...st.profile, equipment:['bb','rk','bn','bk']};
  Object.assign(st.settings, {units:'lb', aiConsent:false, guideAutoStart:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state',st);
  await RWDB.put('kv','active',{id:'w1', name:'Upper body — strength', programId:'pi', wk:1, dow, start:now-60e3, swaps:[],
    exercises:[{uid:'b1', exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', role:'main', target:{sets:1, reps:'8', rest:120},
      sets:[{id:'bs1', t:'n', w:'165', u:'lb', r:'8', done:false}]}]});
}"""

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True, service_workers="block")
        async def lb(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
            return await r.continue_()
        await ctx.route("**/*", lb); page = await ctx.new_page(); page.set_default_timeout(8000)
        errors=[]; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#today"); await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.goto(BASE+"/#train"); await page.reload(); await page.wait_for_function("()=>!!window.__rw?.state.ACTIVE")
        warm = page.locator("[data-phase-card=warmup]")
        await expect(warm).to_be_visible()
        order = await page.evaluate("()=>[...document.querySelectorAll('[data-phase-card],.exc[id^=ex-]')].map(x=>x.dataset.phaseCard||'exercise')")
        check(order[0] == "warmup" and order[-1] == "cooldown", f"warm-up comes first and cool-down last: {order}")
        rows = warm.locator("[data-act=phaseItemDone]")
        check(await rows.count() >= 5, "warm-up exercises have set rows with checks")
        check("Stationary bike" in await warm.inner_text() and "Barbell bench press warm-up" in await warm.inner_text(), "bike, drills and bench warm-up sets listed")
        ramp = await page.evaluate("()=>[...document.querySelectorAll('[data-phase-card=warmup] input[data-phase-in=w]')].map(i=>i.value)")
        check(ramp == ["65", "100", "130"], f"bench warm-up loads come from the working weight: {ramp}")
        cool = page.locator("[data-phase-card=cooldown] [data-act=phaseItemDone]")
        check(await cool.count() >= 2 and await cool.first.is_disabled(), "cool-down rows are shown but locked until the working sets are done")
        # Check every warm-up row; a loaded warm-up set starts a 1-minute rest.
        n = await rows.count()
        for i in range(n):
            await warm.locator("[data-act=phaseItemDone]").nth(i).click(); await page.wait_for_timeout(250)
            if i == n - 3:
                rest = await page.evaluate("()=>{const a=window.__rw.state.ACTIVE;return [a.restFor, Math.round((a.restEnd-Date.now())/1000)]}")
                check(rest[0] == "Warm-up" and 50 <= rest[1] <= 60, f"a loaded warm-up set starts a 1-minute rest {rest}")
        await page.wait_for_timeout(600)
        active = await page.evaluate("()=>RWDB.get('kv','active')")
        toasts = await page.evaluate("()=>[...document.querySelectorAll('.toast')].map(x=>x.innerText).join(' / ')")
        check(active.get("prePost", {}).get("warmup", {}).get("status") == "performed", f"checking every row records the warm-up {active.get('prePost')} {toasts} {[[z.get('done') for z in i['sets']] for i in (active.get('phaseItems') or {}).get('warmup',[])]}")
        check(active["exercises"][0]["sets"] == [{"id":"bs1","t":"n","w":"165","u":"lb","r":"8","done":False}], "working sets untouched")
        check(await warm.locator("[data-act=phaseItemDone]").count() == 0, "a recorded warm-up collapses to its summary")
        # Undo, then skip: the rows go away.
        await warm.get_by_role("button", name="Undo warm-up record").click(); await page.wait_for_timeout(400)
        await warm.get_by_role("button", name="Skip warm-up", exact=True).click(); await page.wait_for_timeout(400)
        check(await warm.locator("[data-act=phaseItemDone]").count() == 0, "skipping removes the warm-up rows")
        check(not errors, f"no page errors {errors}")
        await browser.close()
        print("PASS Warm-up and cool-down tracked like working sets: rows with checks, warm-up rest, auto-record, skip removes them")
asyncio.run(main())
