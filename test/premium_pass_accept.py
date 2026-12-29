"""Premium pass guard (owner request 2026-12-22): every screen renders without stray template text, controls keep
their shape (no squeezed titles, clipped labels or collapsed buttons), and the upgraded controls work.
Chromium by default; REPWRIGHT_BROWSER=webkit runs the same checks in the iPhone engine."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ENGINE = os.environ.get("REPWRIGHT_BROWSER", "chromium")
ROUTES = ("today plan progress history library tools profile settings body connect fuel coach more checkin recovery event "
          "coachmemory coachcenter programscience planstudio fitnesstests subscriptions share help guide learn scan import").split()
SEED = r"""async()=>{
 const now=Date.now(), day=864e5, ymd=d=>{const x=new Date(d);return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`};
 const mon=(()=>{const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()-((d.getDay()+6)%7));return d;})();
 const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
 Object.assign(s,{imported:true,welcomeDismissed:true,introSeen:true,tourDone:true,activeProgramId:'audit',startDate:ymd(mon),
   body:[{date:ymd(now-7*day),weight:202,waist:36},{date:ymd(now-day),weight:200}],
   profile:{...s.profile,goals:['strength'],experience:'intermediate',daysPerWeek:4,sessionMin:60,equipment:['bb','db','cb','bn','rk','bk','rw','bw'],age:38,heightIn:70,weightLb:200,sex:'male'}});
 Object.assign(s.settings,{aiConsent:false,guideAutoStart:false,coachAutoApply:false,nutritionOn:true,bodyOn:true});
 await RWDB.put('kv','state',s); await RWDB.put('kv','chat',[{role:'user',content:'How is my week going?'},{role:'assistant',content:'You have trained twice this week.',local:true}]);
 const L=(exId,ex,kind,sets,reps,load='')=>({exId,ex,kind,sets,reps,rest:kind==='cardio'?0:120,load});
 await RWDB.put('programs','audit',{id:'audit',name:'Audit plan',weeksTotal:8,blocks:[{name:'Base',weeks:[1,2,3,4,5,6,7,8],days:[
   {dow:1,name:'Lower',items:[L('back-squat','Back squat','main',3,'5','225 lb'),L('romanian-deadlift-barbell','Romanian deadlift (barbell)','acc',3,'8')]},
   {dow:2,name:'Upper',items:[L('barbell-bench-press','Barbell bench press','main',3,'5','185 lb'),L('seated-cable-row','Seated cable row','acc',3,'10')]},
   {dow:4,name:'Full',items:[L('back-squat','Back squat','main',3,'5'),L('dumbbell-curl','Dumbbell curl','acc',3,'12')]},
   {dow:6,name:'Cardio',items:[L('rowing-machine-steady','Rowing machine — steady','cardio',1,'30 min')]},
 ]}]});
 const sess=(id,daysAgo,name,ex)=>({id,name,source:'repwright',start:now-daysAgo*day,end:now-daysAgo*day+3600e3,swaps:[],prs:[],volumeLb:5000,setCount:6,exercises:ex});
 const lift=(uid,exId,name,w)=>({uid,exId,name,kind:'strength',sets:[1,2,3].map(i=>({id:uid+i,t:'n',w:String(w),u:'lb',r:'5',done:true,at:now}))});
 await RWDB.put('sessions','h1',sess('h1',2,'Lower',[lift('a','back-squat','Back squat',225)]));
 await RWDB.put('sessions','h2',sess('h2',5,'Upper',[lift('b','barbell-bench-press','Barbell bench press',185)]));
 await RWDB.put('sessions','h3',sess('h3',9,'Full',[lift('c','back-squat','Back squat',215),lift('d','dumbbell-curl','Dumbbell curl',30)]));
 await RWDB.put('meals',ymd(now),[{id:'m1',name:'Oatmeal',cal:300,protein:10,carbs:54,fat:6},{id:'m2',name:'Chicken bowl',cal:620,protein:45,carbs:60,fat:18}]);
}"""
STRAY = r"""()=>{const out=[];const w=document.createTreeWalker(document.querySelector('#view'),NodeFilter.SHOW_TEXT);let n;
  while(n=w.nextNode()){const t=n.textContent.trim();if(!t||n.parentElement.closest('script,style,textarea,code,pre'))continue;
    if(/^[{}$`]+$|\$\{|\bundefined\b|\bNaN\b|\[object /.test(t))out.push(t.slice(0,60))}
  for(const el of document.querySelectorAll('#view [aria-label],#view [placeholder],#view [title]'))for(const a of ['aria-label','placeholder','title']){const v=el.getAttribute(a);if(v&&/undefined|NaN|\$\{|\[object/.test(v))out.push(a+'='+v)}
  return out}"""
CLIPPED = r"""()=>[...document.querySelectorAll('#view .btn,#view .today-shortcuts a,#view .fp-act')].filter(b=>{const r=b.getBoundingClientRect();
  if(!r.width||getComputedStyle(b).visibility==='hidden')return false;
  return b.scrollWidth>b.clientWidth+2&&getComputedStyle(b).overflow!=='visible'||[...b.childNodes].some(c=>c.nodeType===3&&c.textContent.trim())&&r.width<b.scrollWidth-2})
  .map(b=>b.textContent.trim().slice(0,40))"""


async def main():
    async with async_playwright() as p:
        browser = await (p.webkit.launch() if ENGINE == "webkit" else p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM")))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")

        async def handle(route):
            url = route.request.url
            await (route.continue_() if url.startswith(BASE + "/") or url.startswith(("blob:", "data:")) else route.abort())
        await ctx.route("**/*", handle)
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate(SEED)
        await page.reload()
        await page.wait_for_function("()=>!!window.__rw?.state.S")

        problems = {}
        for r in ROUTES:
            await page.evaluate(f"()=>location.hash='#{r}'")
            await page.wait_for_timeout(700)
            await page.evaluate("()=>document.querySelectorAll('#view details').forEach(d=>d.open=true)")
            await page.wait_for_timeout(150)
            stray = await page.evaluate(STRAY)
            clipped = await page.evaluate(CLIPPED)
            if stray or clipped:
                problems[r] = {"stray": stray, "clipped": clipped}
        assert not problems, json.dumps(problems, indent=1)

        # Library: a saved plan keeps a readable title; its buttons wrap below instead of squeezing it.
        await page.evaluate("()=>location.hash='#library'")
        await page.wait_for_timeout(700)
        title = page.locator("#view .li:has([data-wlib-dup]) .grow").first
        await expect(title).to_be_visible()
        box = await title.bounding_box()
        assert box["width"] >= 180, box

        # Today: the workout card's actions are real buttons with room for their labels.
        await page.evaluate("()=>location.hash='#today'")
        await page.wait_for_timeout(700)
        for a in await page.locator(".today-work .fp-act").all():
            b = await a.bounding_box()
            assert b["height"] >= 44 and b["width"] >= 120, b

        # Settings: help and account rows are links that open their screens.
        await page.evaluate("()=>location.hash='#settings/all'")
        await page.wait_for_timeout(700)
        links = page.locator(".settings-links a.li")
        await expect(links).to_have_count(6)
        # Privacy Policy and Terms open the hosted legal pages.
        assert await links.nth(4).get_attribute("href") == "/privacy"
        assert await links.nth(5).get_attribute("href") == "/terms"
        await links.nth(3).click()
        await expect(page.get_by_role("heading", name="Help & status")).to_be_visible()

        # Settings: the autonomy choice reads cleanly; its explanation is under it.
        await page.evaluate("()=>location.hash='#settings/all'")
        await page.wait_for_timeout(700)
        assert await page.locator("#coachAutonomySetting option").all_inner_texts() == ["Ask first", "Adaptive", "Proactive"]
        await expect(page.locator("label.switch:has(#coachAutoApplySetting)")).to_be_visible()

        # Recovery: 1–5 scales are tap targets and save what was tapped.
        await page.evaluate("()=>location.hash='#recovery'")
        await page.wait_for_timeout(700)
        await page.get_by_role("button", name="Fatigue 4 of 5").click()
        await page.get_by_role("button", name="Stress 1 of 5").click()
        await expect(page.get_by_role("button", name="Fatigue 4 of 5")).to_have_attribute("aria-pressed", "true")
        await expect(page.get_by_role("button", name="Fatigue 2 of 5")).to_have_attribute("aria-pressed", "false")
        await page.get_by_role("button", name="Save check-in").click()
        await page.wait_for_timeout(700)
        saved = await page.evaluate("async()=>(await RWDB.get('kv','state')).recoveryCheckIn")
        assert saved and saved["fatigue"] == 4 and saved["stress"] == 1 and saved["soreness"] == 2, saved

        # Body: the page heading comes before guided measurements.
        await page.evaluate("()=>location.hash='#body'")
        await page.wait_for_timeout(700)
        order = await page.evaluate("()=>{const h=document.querySelector('#view h1'),g=document.querySelector('#guidedMeasurements');return h&&g?h.compareDocumentPosition(g)&Node.DOCUMENT_POSITION_FOLLOWING:0}")
        assert order, "guided measurements should follow the Body measurements heading"

        # Active workout: each exercise's action row scrolls sideways with full-size buttons (none collapsed).
        await page.evaluate("()=>location.hash='#today'")
        await page.wait_for_timeout(600)
        await page.locator("[data-act=startDay]").first.click()
        await page.wait_for_timeout(900)
        for _ in range(2):
            go = page.locator("#sheet .btn.pri").first
            if await go.count():
                await go.click()
                await page.wait_for_timeout(800)
        assert await page.evaluate("()=>RWDB.get('kv','active').then(Boolean)"), "workout should have started"
        squeezed = await page.evaluate("""()=>[...document.querySelectorAll('#view button')].filter(b=>/Swap exercise|Rest timer|Add set/.test(b.textContent))
            .filter(b=>b.scrollWidth>b.getBoundingClientRect().width+2).map(b=>b.textContent.trim())""")
        assert not squeezed, squeezed

        assert not errors, errors
        await browser.close()
    print(f"PASS premium pass ({ENGINE}): {len(ROUTES)} screens without stray text or clipped controls; upgraded controls work")


asyncio.run(main())
