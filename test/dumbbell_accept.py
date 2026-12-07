"""Chromium acceptance for dumbbell weight basis (RW-P54.03). Synthetic data, external hosts blocked."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await context.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        async def add(name, pick):
            await page.get_by_role("button", name="Add exercise", exact=True).click()
            await page.locator("#pickSafe").uncheck()
            await page.locator("#pickQ").fill(name)
            await page.locator(f'#pickList [data-pick="{pick}"]').click()
        ids = await page.evaluate("() => RW.EX_RAW.map(r => r[0]).filter(n => ['Dumbbell bench press','Suitcase carry (one dumbbell)','Barbell bench press'].includes(n)).map(n => [n, n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')])")
        ids = dict(ids)
        for n in ["Dumbbell bench press", "Suitcase carry (one dumbbell)", "Barbell bench press"]:
            await add(n, ids[n])
        basis = await page.evaluate("async () => (await window.RWDB.get('kv','active')).exercises.map(e => [e.name, e.loadBasis ?? null])")
        assert basis == [["Dumbbell bench press","each"],["Suitcase carry (one dumbbell)",None],["Barbell bench press",None]], basis
        button = page.locator("[data-act=loadBasis]")
        await expect(button).to_have_count(1)
        await expect(button).to_contain_text("EACH")
        await button.click()
        await expect(page.locator("[data-act=loadBasis]")).to_contain_text("TOTAL")
        assert await page.evaluate("async () => (await window.RWDB.get('kv','state')).loadBasis") == {ids["Dumbbell bench press"]: "total"}
        await page.locator("[data-act=loadBasis]").click()   # back to EACH, the default
        await expect(page.locator("[data-act=loadBasis]")).to_contain_text("EACH")
        # Volume counts both hands on per-hand dumbbell work (owner decision), single for barbell.
        db, bb = ids["Dumbbell bench press"], ids["Barbell bench press"]
        vol = await page.evaluate("""([db, bb]) => [
          strengthVolumeLb([{exId:db, kind:'strength', loadBasis:'each', sets:[{t:'n', w:'60', u:'lb', r:'10', done:true}]}]),
          strengthVolumeLb([{exId:db, kind:'strength', loadBasis:'total', sets:[{t:'n', w:'120', u:'lb', r:'10', done:true}]}]),
          strengthVolumeLb([{exId:bb, kind:'strength', sets:[{t:'n', w:'135', u:'lb', r:'5', done:true}]}]),
          strengthVolumeLb([{exId:db, kind:'strength', sets:[{t:'n', w:'60', u:'lb', r:'10', done:true}]}])]""", [db, bb])
        assert vol == [1200, 1200, 675, 1200], vol
        # One-time recalculation of saved history: old dumbbell sessions double, barbell sessions stay.
        await page.evaluate("""async ([db, bb]) => {
          await window.RWDB.put('sessions','old-db',{id:'old-db',name:'Old DB',start:Date.now()-864e5,end:Date.now()-864e5+3e6,volumeLb:600,
            exercises:[{exId:db,name:'Dumbbell bench press',kind:'strength',sets:[{t:'n',w:'60',u:'lb',r:'10',done:true}]}]});
          await window.RWDB.put('sessions','old-bb',{id:'old-bb',name:'Old BB',start:Date.now()-2*864e5,end:Date.now()-2*864e5+3e6,volumeLb:675,
            exercises:[{exId:bb,name:'Barbell bench press',kind:'strength',sets:[{t:'n',w:'135',u:'lb',r:'5',done:true}]}]});
          const s = await window.RWDB.get('kv','state'); delete s.volumeBasisVersion; await window.RWDB.put('kv','state',s); }""", [db, bb])
        await page.reload(); await page.wait_for_timeout(1200)
        got = await page.evaluate("async () => [(await window.RWDB.get('sessions','old-db')).volumeLb, (await window.RWDB.get('sessions','old-bb')).volumeLb, (await window.RWDB.get('kv','state')).volumeBasisVersion, (await window.RWDB.get('sessions','old-db')).exercises[0].sets[0].w]")
        assert got == [1200, 675, 1, '60'], got
        await page.reload(); await page.wait_for_timeout(800)
        assert await page.evaluate("async () => (await window.RWDB.get('sessions','old-db')).volumeLb") == 1200, "recalculation runs once"
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: dumbbell exercises show EACH, single-dumbbell and barbell do not, toggle to TOTAL is saved; volume counts both hands; history recalculated once")
asyncio.run(main())
