"""Chromium acceptance: finishing a workout shows specific, comparable records (RW-P52.02). Synthetic data."""
import asyncio, os, re
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect
from unfold import UNFOLD

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
async def date_only_travel(browser):
    fixture = b"date,time,workout,exercise,weight,unit,reps\n2026-12-07,,Travel workout,Barbell bench press,135,lb,5\n"
    async def import_workout(page):
        await page.get_by_role("button",name="Add past workout",exact=True).click()
        await page.locator("#pastFile").set_input_files(
            {"name":"beyondrep-sets.csv","mimeType":"text/csv","buffer":fixture})
        await expect(page.locator("#pastStatus")).to_contain_text("1 workout")
        await page.get_by_role("button",name="Save selected workouts",exact=True).click()
        await expect(page.get_by_role("dialog",name="Add past workout")).to_have_count(0)

    source = await browser.new_context(timezone_id="Pacific/Kiritimati", locale="en-US", service_workers="block")
    await source.add_init_script(UNFOLD)
    destination = await browser.new_context(timezone_id="America/Los_Angeles", locale="en-US", service_workers="block")
    await destination.add_init_script(UNFOLD)
    try:
        for context in (source, destination):
            await context.route("**/*", lambda route: route.continue_() if route.request.url.startswith(BASE+"/") else route.abort())
        original = await source.new_page()
        await original.clock.set_fixed_time(datetime(2026,12,12,15,tzinfo=timezone.utc))
        await original.goto(BASE+"/#history")
        await import_workout(original)
        [[key,workout]] = await original.evaluate("()=>RWDB.all('sessions')")
        assert workout["dateOnly"] is True and workout["recordedDate"] == "2026-12-07"
        moved = await destination.new_page()
        await moved.clock.set_fixed_time(datetime(2026,12,12,15,tzinfo=timezone.utc))
        await moved.goto(BASE+"/#history")
        await moved.wait_for_function("()=>!!window.__rw?.state.S")
        await moved.evaluate("([key,workout])=>RWDB.put('sessions',key,workout)", [key,workout])
        await moved.reload()
        await expect(moved.locator("#history-day-2026-12-07")).to_be_visible()
        await expect(moved.locator("#history-day-2026-12-06")).to_have_count(0)
        await import_workout(moved)
        assert await moved.evaluate("()=>RWDB.all('sessions')") == [[key,workout]]
        await moved.get_by_role("link",name=re.compile("Travel workout")).click()
        await expect(moved.locator(".fp-sess .tag")).to_have_text("Mon, Dec 7")
        await moved.get_by_role("button",name="Share workout",exact=True).click()
        await expect(moved.locator("#shareText")).to_have_value(re.compile("Monday, December 7, 2026"))
        await moved.get_by_role("button",name="Close",exact=True).click()
        await moved.goto(BASE+"/#progress")
        async with moved.expect_download() as exported:
            await moved.goto(BASE+"/#settings/data"); await moved.get_by_role("button",name="Sets (CSV)",exact=True).click()
        path = await (await exported.value).path()
        assert "2026-12-07,,Travel workout," in path.read_text(encoding="utf-8")
    finally:
        await destination.close()
        await source.close()


async def strength_trend_evidence(browser):
    c=await browser.new_context(locale="en-US",timezone_id="UTC",service_workers="block")
    await c.add_init_script(UNFOLD)
    try:
        await c.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") and r.request.method=="GET" else r.abort())
        pg=await c.new_page()
        await pg.clock.set_fixed_time(datetime(2026,12,12,15,tzinfo=timezone.utc))
        await pg.goto(BASE+"/#today")
        await pg.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        saved=await pg.evaluate("""async()=>{
          await RWDB.put('kv','state',{...__rw.state.S,volumeBasisVersion:1,settings:{...__rw.state.S.settings,units:'lb'}});
          const z=(w,r,o={})=>({t:'n',w:String(w),u:'lb',r:String(r),done:true,...o});
          const data=[
            ['each-first',1,'each',[z(45,5),z(300,5,{done:false}),z(100,6,{t:'w'}),z(120,8,{t:'d'})]],
            ['each-second',2,'each',[z(25,6,{u:'kg'})]],
            ['total',3,'total',[z(110,5)]],
            ['invalid',4,'each',[z(999,5,{u:'stone'}),z(140,18)]],
            ['legacy',5,undefined,[z(200,6)]],
            ['skipped',6,'each',[z(400,5)],{skipped:true}],
            ['future',20,'each',[z(600,5)]]
          ];
          for(const [id,day,loadBasis,sets,extra] of data){
            const start=Date.UTC(2026,11,day,12);
            await RWDB.put('sessions',id,{id,name:id,start,end:start+1000,prs:[],
              exercises:[{uid:id,exId:'dumbbell-bench-press',kind:'strength',name:'Dumbbell bench press',loadBasis,sets,...extra}]});
          }
          return RWDB.all('sessions');
        }""")
        await pg.goto(BASE+"/#progress")
        await pg.reload()
        await pg.locator("#progEx").select_option("dumbbell-bench-press")
        await expect(pg.locator("#exFig circle")).to_have_count(2)
        await expect(pg.locator("#strengthTrendLatest")).to_contain_text("66 lb")
        await expect(pg.locator("#strengthTrendLatest")).to_contain_text("55.1 lb")
        mode=pg.get_by_label("Logged weight convention")
        await expect(mode.locator("option")).to_have_count(2)
        await mode.select_option("total")
        await expect(pg.locator("#exFig circle")).to_have_count(0)
        await expect(pg.locator("#strengthTrendLatest")).to_contain_text("128 lb")
        await expect(pg.locator("#exFig")).to_contain_text("at least 2 sessions")
        await mode.select_option("each")
        await expect(pg.locator("#exFig circle")).to_have_count(2)
        await pg.wait_for_function("()=>{const d=document.querySelector('.progress-more');if(d)d.open=true;return !!d}"); bests=pg.locator(".card").filter(has=pg.get_by_role("heading",name="Best estimated lifts",exact=True))
        await expect(bests.locator("a")).to_have_count(2)
        await expect(bests.get_by_role("link").filter(has_text="per dumbbell")).to_have_attribute("href","#session/each-second")
        await expect(bests.get_by_role("link").filter(has_text="total")).to_have_attribute("href","#session/total")
        await expect(bests.get_by_role("link").filter(has_text="total")).to_contain_text("128 lb")
        await bests.get_by_role("link").filter(has_text="per dumbbell").click()
        await expect(pg.get_by_role("heading",name="each-second",exact=True)).to_be_visible()
        reread=await pg.evaluate("()=>RWDB.all('sessions')")
        assert reread==saved, [(key, before.get("volumeLb"), after.get("volumeLb")) for (key,before),(_,after) in zip(saved,reread) if before != after]
    finally:
        await c.close()


async def progress_uses_entered_calendar_day(browser):
    c=await browser.new_context(locale="en-US",timezone_id="UTC",service_workers="block")
    await c.add_init_script(UNFOLD)
    try:
        await c.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") and r.request.method=="GET" else r.abort())
        pg=await c.new_page()
        await pg.clock.set_fixed_time(datetime(2026,12,12,9,tzinfo=timezone.utc))
        await pg.goto(BASE+"/#progress")
        await pg.wait_for_function("()=>window.__brLaunch?.isReady()")
        saved=await pg.evaluate("""async()=>{
          const rows=[
            ['known-day',12,135,{dateOnly:true,recordedDate:'2026-12-12'}],
            ['actual-future-time',12,450,{}],
            ['future-entered-day',11,500,{dateOnly:true,recordedDate:'2026-12-13'}],
            ['old-day',10,100,{}]
          ];
          for(const [id,day,weight,extra] of rows){
            const start=Date.UTC(2026,11,day,12);
            const exercise={uid:id,exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',loadBasis:'total',
              sets:[{t:'n',u:'lb',w:weight,r:5,done:true}]};
            await RWDB.put('sessions',id,{id,name:id,start,end:start+1000,prs:[],exercises:[exercise],...extra});
          }
          return RWDB.all('sessions');
        }""")
        await pg.reload()
        await expect(pg.locator("#strengthTrendLatest")).to_contain_text("135 lb")
        await expect(pg.locator("#exFig circle")).to_have_count(2)
        await pg.wait_for_function("()=>{const d=document.querySelector('.progress-more');if(d)d.open=true;return !!d}"); best=pg.locator(".card").filter(has=pg.get_by_role("heading",name="Best estimated lifts",exact=True)).get_by_role("link")
        await expect(best).to_have_attribute("href","#session/known-day")
        await best.click()
        await expect(pg.get_by_role("heading",name="known-day",exact=True)).to_be_visible()
        assert await pg.evaluate("()=>RWDB.all('sessions')")==saved
    finally:
        await c.close()


async def older_history_is_searchable(browser):
    c=await browser.new_context(locale="en-US",timezone_id="UTC",service_workers="block")
    await c.add_init_script(UNFOLD)
    try:
        await c.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") and r.request.method=="GET" else r.abort())
        pg=await c.new_page()
        await pg.clock.set_fixed_time(datetime(2026,12,12,15,tzinfo=timezone.utc))
        await pg.goto(BASE+"/#history")
        await pg.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await pg.evaluate("""async()=>{
          await RWDB.put('kv','state',{...__rw.state.S,volumeBasisVersion:1});
          for(let i=0;i<=301;i++){
            const id="long-history-"+i, start=Date.UTC(2026,11,12-i,12);
            const dateOnly=i===301?{dateOnly:true,recordedDate:"2026-01-01",start:Date.UTC(2026,11,11,14),end:Date.UTC(2026,11,11,14)}:{};
            await RWDB.put('sessions',id,{id,name:i===301?'Original foundation workout':'Training session '+i,start,end:start+60000,prs:[],exercises:[],...dateOnly});
          }
          const start=Date.UTC(2025,0,1,12);
          await RWDB.put('sessions','recent-date-only',{id:'recent-date-only',name:'Recently entered travel lift',
            start,end:start,recordedDate:"2026-12-11",dateOnly:true,prs:[],exercises:[]});
        }""")
        await pg.reload()
        await expect(pg.locator('section[aria-labelledby="history-day-2026-12-11"]')).to_contain_text("Recently entered travel lift")
        search=pg.get_by_role("searchbox",name="Find a workout")
        await expect(search).to_be_visible()
        await search.fill("foundation original")
        await expect(pg.locator("#historyMatches")).to_have_text("1 workout found")
        await expect(search).to_be_focused()
        await pg.get_by_role("link",name="Original foundation workout").click()
        await expect(pg.get_by_role("heading",name="Original foundation workout",exact=True)).to_be_visible()
        await pg.get_by_role("link",name="Back to history").click()
        await expect(search).to_have_value("foundation original")
        await search.fill("")
        await expect(pg.get_by_role("link",name="Original foundation workout")).to_have_count(0)
        await pg.get_by_role("button",name="Show older workouts").click()
        await expect(pg.get_by_role("link",name="Original foundation workout")).to_be_visible()
        await expect(pg.get_by_role("link",name="Training session 299")).to_be_focused()
        assert await pg.evaluate("async()=> (await RWDB.all('sessions')).length")==303
    finally:
        await c.close()


async def progress_distinguishes_logged_workouts(browser):
    context=await browser.new_context(locale="en-US",timezone_id="UTC",service_workers="block")
    await context.add_init_script(UNFOLD)
    try:
        await context.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") and r.request.method=="GET" else r.abort())
        page=await context.new_page()
        await page.clock.set_fixed_time(datetime(2026,12,12,15,tzinfo=timezone.utc))
        await page.goto(BASE+"/#progress")
        await page.wait_for_function("()=>window.__brLaunch?.isReady()")
        saved=await page.evaluate("""async()=>{
          const start=Date.UTC(2026,11,9,12),set={t:'n',w:'100',u:'lb',r:'5',done:true};
          const logged={id:'logged-row',name:'Logged workout',start,end:start+3600000,prs:[],exercises:[{exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[set]}]};
          const marker={id:'marker-row',name:'Marked workout',start:start+86400000,end:start+86400000,completionOnly:true,
            prs:[{kind:'weight',exId:'barbell-row'}],exercises:[{exId:'barbell-row',name:'Barbell row',kind:'strength',sets:[set]}]};
          await RWDB.put('sessions',logged.id,logged);
          await RWDB.put('sessions',marker.id,marker);
          return RWDB.all('sessions');
        }""")
        await page.reload()
        await expect(page.locator("#consFig .bv").last).to_have_attribute("title",re.compile(r": 1 workouts$"))
        await expect(page.get_by_role("region",name="Training totals").locator(".fp-tile").filter(has_text="Records set")).to_have_text(re.compile(r"0\s*Records set"))
        await expect(page.locator("#progEx option")).to_have_count(1)
        await expect(page.locator("#progEx")).to_have_value("barbell-bench-press")
        marker=page.get_by_role("button",name=re.compile("10, 2026-12-10: Marked workout"))
        await marker.click()
        sheet=page.locator("#sheet")
        await expect(sheet.get_by_text("Completion only",exact=True)).to_be_visible()
        await expect(sheet.get_by_text("Workout details",exact=True)).to_have_count(0)
        await sheet.get_by_role("button",name="Share day recap").click()
        share=await page.locator("#shareText").input_value()
        assert "Completion only" in share and "Barbell row" not in share, share
        await page.locator("#sheet").get_by_role("button",name="Close",exact=True).click()
        await marker.click()
        await page.locator("#sheet").get_by_role("button",name="Open workout").click()
        await expect(page.get_by_text("Completion only",exact=True)).to_be_visible()
        assert await page.evaluate("()=>RWDB.all('sessions')")==saved
    finally:
        await context.close()


async def progress_milestones_show_verified_dates(browser):
    context=await browser.new_context(locale="en-US",timezone_id="UTC",service_workers="block")
    await context.add_init_script(UNFOLD)
    try:
        await context.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") and r.request.method=="GET" else r.abort())
        page=await context.new_page()
        await page.clock.set_fixed_time(datetime(2026,12,12,15,tzinfo=timezone.utc))
        await page.goto(BASE+"/#progress")
        await page.wait_for_function("()=>window.__brLaunch?.isReady()")
        saved=await page.evaluate("""async()=>{
          const make=(id,name,placeholder,entered,dist)=>({id,name,start:Date.UTC(2026,11,placeholder,12),
            exercises:[{uid:'bike',kind:'cardio',exId:'spin-bike-steady',name:'Spin bike',distanceMode:'cumulative',
              distanceUnit:'mi',odometerStart:'1 mi',sets:[{id:'round-1',t:'n',done:true,min:15,dist}]}],
            ...(entered==null?{}:{dateOnly:true,recordedDate:entered}),prs:[{name,text:'New best'}]});
          for(const s of [make('old','Earlier record',20,'2026-12-07','2.6'),make('new','Latest record',2,'2026-12-10','4.2'),
             make('timed','Timed record',9,null,'3.5'),make('invalid','Unverified date',11,'2026-12-99','6'),
             make('future','Future date',6,'2026-12-18','7'),make('aged','Outside range',5,'2026-08-21','8')])
            await RWDB.put('sessions',s.id,s.id==='aged'?{...s,prs:[]}:s);
          const legacy=Date.UTC(2026,7,20,12);
          await RWDB.put('sessions','legacy-date-only',{id:'legacy-date-only',name:'Legacy date only',start:legacy,
            dateOnly:true,exercises:[],prs:[]});
          return RWDB.all('sessions');
        }""")
        await page.reload()
        totals=page.get_by_role("region",name="Training totals").locator(".fp-tile")
        await expect(totals.filter(has_text="All workouts")).to_have_text(re.compile(r"5\s*All workouts"))
        await expect(totals.filter(has_text="This month")).to_have_text(re.compile(r"3\s*This month"))
        await expect(totals.filter(has_text="Records set")).to_have_text(re.compile(r"3\s*Records set"))
        await expect(page.locator("#consFig .bv").last).to_have_attribute("title",re.compile(r": 3 workouts$"))
        await page.wait_for_function("()=>{const d=document.querySelector('.progress-more');if(d)d.open=true;return !!d}"); milestones=page.get_by_role("region",name="Milestones")
        await expect(milestones.locator(".li b")).to_have_text(["Latest record","Timed record","Earlier record"])
        for name,date in [("Latest record","Dec 10"),("Timed record","Dec 9"),("Earlier record","Dec 7")]:
            await expect(milestones.locator(".li").filter(has_text=name)).to_contain_text(date)
        await expect(milestones).to_contain_text("3 records this month")
        machine=page.get_by_role("region",name="Machine distance history")
        await expect(machine.locator("strong")).to_have_text(["3.2 mi","2.5 mi","1.6 mi"])
        await expect(machine.get_by_role("link")).to_have_text([re.compile("Dec 10"),re.compile("Dec 9"),re.compile("Dec 7")])
        await machine.get_by_role("link").first.click()
        await expect(page.get_by_role("heading",name="Latest record",exact=True)).to_be_visible()
        assert await page.evaluate("()=>RWDB.all('sessions')")==saved
    finally:
        await context.close()


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.add_init_script(UNFOLD)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        await ctx.add_init_script("""window.__said = []; Object.defineProperty(window, 'speechSynthesis', {configurable:true,
          value:{speaking:false, speak(u) { window.__said.push(u.text); }, cancel() {}, getVoices() { return []; }}});""")
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(400)
        await page.evaluate("""async () => { const t = Date.now() - 8 * 86400000;
          await RWDB.put('sessions','old',{id:'old',name:'Upper',start:t,end:t+40*60e3,setCount:2,volumeLb:2160,source:'repwright',prs:[],
            exercises:[{uid:'u',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:2,reps:'8'},
              sets:[{id:'a',t:'n',w:'135',u:'lb',r:'8',done:true},{id:'b',t:'n',w:'135',u:'lb',r:'8',done:true}]},
             {uid:'c',exId:'barbell-curl',name:'Barbell curl',kind:'strength',target:{sets:1,reps:'10'},sets:[{id:'c1',t:'n',w:'60',u:'lb',r:'10',done:true}]}]}); }""")
        await page.reload(); await page.wait_for_timeout(500)
        await page.goto(BASE + "/#settings/all"); await page.wait_for_timeout(300)
        await page.get_by_label("Say new records out loud when I finish").check(); await page.wait_for_timeout(300)
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        for name, slug in [("Barbell bench press", "barbell-bench-press"), ("Barbell curl", "barbell-curl")]:
            await page.get_by_role("button", name="Add exercise", exact=True).click()
            await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill(name)
            await page.locator(f'#pickList [data-pick="{slug}"]').first.click(); await page.wait_for_timeout(150)
        async def log(ei, w, r):
            await page.locator(f'input[data-ei="{ei}"][data-si="0"][data-in="w"]').fill(w)
            await page.locator(f'input[data-ei="{ei}"][data-si="0"][data-in="r"]').fill(r)
            await page.locator(f'[data-act=doneSet][data-ei="{ei}"][data-si="0"]').click(); await page.wait_for_timeout(200)
            sk = page.get_by_role("button", name="Skip", exact=True)
            if await sk.count(): await sk.first.click()
        await log(0, "140", "5")     # heavier bench
        await log(1, "60", "12")     # more curl reps at the same weight
        await _finish_tap(page, page.locator("[data-act=finishW]").first); await page.wait_for_timeout(900)
        sess = await page.evaluate("async () => (await RWDB.all('sessions')).map(x => x[1]).find(s => s.id !== 'old')")
        assert "New record on Barbell bench press and 1 more." in await page.evaluate("() => window.__said"), await page.evaluate("() => window.__said")
        texts = {r["exId"]: r["text"] for r in sess["prs"]}
        assert texts.get("barbell-bench-press", "").startswith("Heaviest yet: 140 lb × 5 (previous best 135 lb)"), texts
        assert texts.get("barbell-curl", "").startswith("Most reps at this weight: 60 lb × 12 (previously 10)"), texts
        shown = await page.locator("#sheet").inner_text() if await page.locator("#sheet").count() else await page.locator("main").inner_text()
        assert "Heaviest yet" in shown and "Most reps at this weight" in shown, shown[:500]
        # Milestones on Progress, and sharing one record carries only the exercise and numbers.
        await page.evaluate("() => document.getElementById('sheet')?.remove()")
        await page.goto(BASE + "/#progress"); await page.wait_for_timeout(400)
        await page.wait_for_function("()=>{const d=document.querySelector('.progress-more');if(d)d.open=true;return !!d}"); card = await page.locator("section[aria-labelledby=msHd]").inner_text()
        assert "Active in 2 of the last 8 weeks" in card and "Rest days never count against you" in card and "This week: 1 workout," in card, card
        assert "Heaviest yet: 140 lb × 5" in card and "2 records this month" in card, card
        await page.locator("[data-act=shareRecord]").first.click(); await page.wait_for_timeout(300)
        shared = await page.locator("#sheet textarea, #sheet [contenteditable], #sheet").first.inner_text()
        val = await page.evaluate("() => document.querySelector('#sheet textarea')?.value || document.querySelector('#sheet').innerText")
        assert "New record — " in val and "Logged with BeyondRep." in val and "lb" in val, val
        assert all(w not in val.lower() for w in ["weight 2", "body", "note", "photo"]), val
        await page.evaluate("() => document.getElementById('sheet')?.remove()")
        # Quiet overrides this otherwise-enabled automatic spoken celebration,
        # but must still save the result and show the same evidence.
        await page.goto(BASE+"/#settings/all")
        await page.get_by_role("radiogroup",name="Coach mode").get_by_role("radio",name="Quiet",exact=True).click()
        await page.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings.guideQuiet===true")
        assert await page.get_by_label("Say new records out loud when I finish").is_checked()
        await page.evaluate("""async()=>{
          const now=Date.now();
          await RWDB.put('kv','active',{id:'quiet-record',name:'Quiet record fixture',start:now-120000,swaps:[],
            exercises:[{uid:'press',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              target:{sets:1,reps:'5'},sets:[{id:'quiet-set',t:'n',w:'145',u:'lb',r:'5',done:true,at:now-1000}]}]});
        }""")
        await page.goto(BASE+"/#train")
        await page.reload()
        await expect(page.locator("[data-act=finishW]").first).to_be_visible()
        already_said=await page.evaluate("()=>[...__said]")
        await _finish_tap(page, page.locator("[data-act=finishW]").first)
        await page.wait_for_function("async()=> (await RWDB.get('sessions','quiet-record'))?.prs?.length>0")
        await expect(page.locator("#sheet")).to_contain_text("Heaviest yet")
        assert await page.evaluate("()=>[...__said]")==already_said
        # A chosen cloud voice must never silently become phone speech
        # when routine phone audio is disabled. Visual records remain exact.
        for enabled,weight in ((False,155),(True,165)):
            await page.evaluate("""async ([enabled,weight])=>{
              const now=Date.now(), s=await RWDB.get('kv','state');
              s.voiceEngine='alloy';
              Object.assign(s.settings,{guideQuiet:false,announceRecords:true,automaticWorkoutReviews:false,
                deviceVoiceFallback:enabled,deviceRoutineReadback:enabled});
              await RWDB.put('kv','state',s);
              await RWDB.put('kv','active',{id:'selected-record-'+weight,name:'Selected voice record',start:now-120000,swaps:[],
                exercises:[{uid:'press',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
                  target:{sets:1,reps:'5'},sets:[{id:'new-pr',t:'n',w:String(weight),u:'lb',r:'5',done:true,at:now-1000}]}]});
            }""",[enabled,weight])
            await page.reload()
            await page.evaluate("""()=>{
              window.SpeechSynthesisUtterance=class {constructor(text){this.text=text;}};
              window.passiveRecordVoices=[];
              speechSynthesis.speak=cue=>passiveRecordVoices.push(cue.voice?.name??'unverified device default');
              speechSynthesis.getVoices=()=>[{name:'Network voice',lang:'en-US',default:true,localService:false},
                {name:'Installed voice',lang:'en-US',localService:true}];
            }""")
            await expect(page.locator("[data-act=finishW]").first).to_be_visible()
            await _finish_tap(page, page.locator("[data-act=finishW]").first)
            await expect(page.locator("#sheet")).to_contain_text("Heaviest yet")
            record=await page.evaluate("id=>RWDB.get('sessions',id)",f"selected-record-{weight}")
            assert any(f"{weight} lb" in p["text"] for p in record["prs"])
            assert await page.evaluate("()=>passiveRecordVoices")==(["Installed voice"] if enabled else [])
        # Old summaries can contain a pre-fix total. Report from the detailed
        # rows without rewriting the stored total or original lifted weights.
        await page.evaluate("""async()=>{
          const start=Date.now()-60000;
          await RWDB.put('sessions','imported-single-side',{id:'imported-single-side',name:'Imported single-side test',
            start,end:start+30000,source:'legacy-import',setCount:1,volumeLb:1200,prs:[],
            exercises:[{uid:'single-side',exId:'dumbbell-row',name:'Dumbbell row',kind:'strength',loadBasis:'each',
              sets:[{id:'single-side-set',t:'n',w:'60',u:'lb',r:'10',side:'L',done:true}]}]});
        }""")
        before=await page.evaluate("()=>RWDB.get('sessions','imported-single-side')")
        await page.goto(BASE+"/#today")
        await page.reload()
        details=page.locator("details").filter(has=page.get_by_text("Weekly strength volume breakdown",exact=True))
        await details.locator("summary").click()
        await expect(details.get_by_text("Imported single-side test")).to_be_visible()
        await expect(details.locator("li").filter(has_text="Imported single-side test")).to_contain_text("600 lb")
        await details.get_by_role("link",name="Imported single-side test").click()
        await expect(page.locator(".fp-tile").filter(has_text="Volume")).to_contain_text("600")
        assert await page.evaluate("()=>RWDB.get('sessions','imported-single-side')")==before
        assert not errors, errors
        overnight = await browser.new_context(timezone_id="America/New_York",service_workers="block")
        await overnight.add_init_script(UNFOLD)
        await overnight.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        shift=await overnight.new_page()
        await shift.clock.set_fixed_time(datetime(2026,6,1,7,30,tzinfo=timezone.utc))
        await shift.goto(BASE+"/#today")
        await shift.wait_for_function("()=>!!window.__rw?.state.S")
        await shift.evaluate("""async()=>{
          const state=window.__rw.state.S;
          await RWDB.put('kv','state',{...state,settings:{...state.settings,units:'lb',workoutDayStart:'04:00'}});
          const start=Date.parse('2026-06-01T05:00:00Z');
          await RWDB.put('sessions','overnight-shift',{id:'overnight-shift',name:'Overnight shift workout',
            start,end:start+1200000,source:'legacy-import',volumeLb:600,setCount:1,exercises:[],
            prs:[{name:'Dumbbell row',text:'Heaviest yet: 60 lb × 10'}]});
          const entered=Date.parse('2026-05-31T04:00:00Z');
          await RWDB.put('sessions','entered-sunday',{id:'entered-sunday',name:'Entered Sunday',
            start:entered,dateOnly:true,source:'past-workout',volumeLb:100,setCount:1,exercises:[],prs:[]});
        }""")
        await shift.reload()
        today=shift.get_by_role("region",name="Your progress this week")
        await expect(today.locator(".fp-tile").filter(has_text="Total Volume")).to_contain_text("700 lb")
        await shift.goto(BASE+"/#history")
        sunday=shift.locator("[data-history-day]").filter(has_text="Overnight shift workout")
        await expect(sunday).to_contain_text("Entered Sunday")
        await sunday.locator('[data-act="shareDay"]').click()
        await expect(shift.locator("#shareDayDate")).to_have_value("2026-05-31")
        await expect(shift.locator("#shareText")).to_have_value(re.compile("Overnight shift workout"))
        await expect(shift.locator("#shareText")).to_have_value(re.compile("Entered Sunday"))
        await shift.goto(BASE+"/#progress")
        milestones=shift.locator("section[aria-labelledby=msHd]")
        await expect(milestones).to_contain_text("This week: 2 workouts, 2 sets, 700 lb lifted")
        await expect(milestones).to_contain_text("1 record this month")
        await shift.clock.set_fixed_time(datetime(2026,6,1,8,1,tzinfo=timezone.utc))
        await shift.reload()
        await expect(milestones).to_contain_text("Last week: 2 workouts, 2 sets")
        await expect(milestones).to_contain_text("0 records this month")
        assert await shift.evaluate("async()=> (await RWDB.get('sessions','overnight-shift')).start")==int(datetime(2026,6,1,5,tzinfo=timezone.utc).timestamp()*1000)
        await overnight.close()
        await older_history_is_searchable(browser)
        await progress_milestones_show_verified_dates(browser)
        await progress_uses_entered_calendar_day(browser)
        await strength_trend_evidence(browser)
        await date_only_travel(browser)
        await progress_distinguishes_logged_workouts(browser)
        await browser.close()
    print("PASS Chromium: finishing shows a heaviest-load record and a most-reps-at-weight record with the previous best; Progress shows recovery-friendly milestones; sharing a record includes only exercise and numbers; opt-in spoken recognition after saving")
asyncio.run(main())
