"""Issue #792: what you wrote in "How it felt" carries to the next time that exercise comes up. The card shows your
note, and a load you asked for ("next time I want to move up to 450") is offered as today's target for review;
Coach sees the number. Nothing changes until you choose it. Synthetic records, no AI, no network."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async () => {
  const now = Date.now(), dow = new Date().getDay();
  await RWDB.put('programs','fc',{id:'fc', name:'Legs', weeksTotal:4, blocks:[{name:'Base', weeks:[1,2,3,4], days:[
    {dow, name:'Lower body — strength', items:[{exId:'leg-press-standard-stance', ex:'Leg press — standard stance', kind:'strength', sets:3, reps:'8', load:'', rest:120}]}]}]});
  await RWDB.put('sessions','last',{id:'last', name:'Lower', programId:'fc', start:now-2*864e5, end:now-2*864e5+3600e3, source:'repwright', volumeLb:9600, setCount:3, prs:[],
    exercises:[{uid:'l1', exId:'leg-press-standard-stance', name:'Leg press — standard stance', kind:'strength', target:{sets:3, reps:'8'},
      feedback:{effort:'easy', note:'Felt good, next time I want to move up to 450'},
      sets:[1,2,3].map(n=>({id:'ls'+n, t:'n', w:'400', u:'lb', r:'8', done:true}))}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'fc', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  st.profile = {...st.profile, equipment:['lp','bn','db']};
  Object.assign(st.settings, {units:'lb', aiConsent:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false, guideAutoStart:false});
  await RWDB.put('kv','state',st);
  await RWDB.put('kv','active',{id:'today', name:'Lower body — strength', programId:'fc', wk:1, dow, start:now-60e3, swaps:[],
    exercises:[{uid:'t1', exId:'leg-press-standard-stance', name:'Leg press — standard stance', kind:'strength', target:{sets:3, reps:'8', rest:120},
      sets:[1,2,3].map(n=>({id:'ts'+n, t:'n', w:'', u:'lb', r:'', done:false}))}]});
}"""

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
        async def lb(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
            return await r.continue_()
        await ctx.route("**/*", lb); page = await ctx.new_page(); page.set_default_timeout(8000); errors=[]; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#today"); await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.goto(BASE+"/#train"); await page.reload(); await page.wait_for_function("()=>!!window.__rw?.state.ACTIVE")
        card = page.locator("#ex-t1")
        await expect(card.locator("[data-last-note]")).to_contain_text("next time I want to move up to 450")
        check(True, "the card shows last time's note")
        await expect(card).to_contain_text("Coach suggests 450 lb today")
        await card.get_by_role("button", name="Review target").click()
        dialog = page.get_by_role("dialog")
        await expect(dialog).to_contain_text("Last time you wrote")
        check((await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["sets"][0]["w"] == "", "nothing changes before choosing")
        await dialog.get_by_role("button", name="Use for this workout").click(); await page.wait_for_timeout(500)
        sets = (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["sets"]
        check(all(z["w"] == "450" for z in sets), f"choosing it sets 450 lb for today's sets: {[z['w'] for z in sets]}")
        sysmsg = await page.evaluate("()=>coachSystem('what should I do on leg press?')")
        check("Leg press — standard stance: 450 lb" in sysmsg and "move up to 450" not in sysmsg, "Coach sees the number, not the note text")
        check(not errors, f"no page errors {errors}")
        await browser.close()
        print("PASS How it felt carries over: note on the next card, stated load offered for review, Coach sees the number")
asyncio.run(main())
