"""Every control on every screen, three menus deep, in a realistic seeded account (owner audit, 2026-12-21: "buttons with no writing",
"buttons that don't do anything"). For each screen, each sheet a control opens and each sheet opened from that sheet, every visible button, link,
toggle and select is checked for:
  - a readable name: visible text or an accessible name, and visible text that actually contrasts with its background
  - a click that does something: navigation, a sheet or dialog, a change on screen, a toast, a save, a request, a file
    chooser, a download, a share or a print. A click with none of these is reported as dead.
  - no page errors.
Each click starts from the same seeded data (IndexedDB is restored and the page reloaded), so one control can't break
the next. AUDIT_ROUTES limits screens; AUDIT_JSON writes the full findings. No network outside the app; AI is off."""
import asyncio, json, os, sys, time
from playwright.async_api import async_playwright

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ROUTES = (os.environ.get("AUDIT_ROUTES") or "today train plan progress history fuel coach more settings library tools import body checkin "
          "coachmemory connect help about profile fitnesstests camera planimport planstudio recovery event subscriptions share guide "
          "programscience revisions pause edit scan train-active").split()
DEPTH2 = os.environ.get("AUDIT_DEPTH2", "1") == "1"
# How many menus deep to go: 2 = a screen and the sheets it opens; 3 = also the sheets those sheets open.
MAX_DEPTH = int(os.environ.get("AUDIT_DEPTH", "3")) if DEPTH2 else 1
OUT = os.environ.get("AUDIT_JSON")
# AUDIT_SHARD="i/n" checks every n-th control of each screen (and what it opens), starting at i, so a large screen
# (the workout in progress) can be split across runners.
SHARD = tuple(int(x) for x in os.environ.get("AUDIT_SHARD", "0/1").split("/"))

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
SNAPSHOT = """async()=>{const out={};for(const s of ['kv','programs','sessions','meals','clips','progressPhotos']){try{out[s]=await RWDB.all(s);}catch{out[s]=[];}}return out;}"""
RESTORE = """async(snap)=>{for(const [s,rows] of Object.entries(snap)){try{await RWDB.clear(s);}catch{} for(const [k,v] of rows){try{await RWDB.put(s,k,v);}catch{}}}}"""
HOOKS = r"""()=>{
 window.__audit={events:[]}; window.__auditMark=1; const ev=t=>window.__audit.events.push(t);
 const f=window.fetch; window.fetch=function(u,...a){ev('fetch:'+String(u).slice(0,60));return f.call(this,u,...a);};
 window.open=(u)=>{ev('open:'+u);return null;}; window.print=()=>ev('print');
 if(navigator.share)navigator.share=async()=>{ev('share');}; else navigator.share=async()=>{ev('share');};
 try{navigator.clipboard.writeText=async()=>{ev('clipboard');};}catch{}
 const wrap=(o,n)=>{if(o&&typeof o[n]==='function'&&!o[n].__a){const g=o[n];o[n]=function(...a){ev('db:'+n+':'+String(a[0]).slice(0,20));return g.apply(this,a);};o[n].__a=1;}};
 if(window.RWDB)for(const n of Object.keys(RWDB))if(/^(put|del|clear|compareAndPut|append|replace|remove|save|commit|correct|activate|update|copy|wipe)/.test(n))wrap(RWDB,n);
 window.__audit.mut=0; new MutationObserver(m=>{window.__audit.mut+=m.length;}).observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});
}"""
ENUM = r"""(scope)=>{
 const root=scope==='sheet'?document.querySelector('#sheet'):document;
 if(!root)return [];
 const vis=el=>{const r=el.getBoundingClientRect(),cs=getComputedStyle(el);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'&&!el.closest('[hidden],[aria-hidden=true],[inert]')&&parseFloat(cs.opacity)>0.05;};
 const lum=c=>{const srgb=/^color\(srgb/.test(c);const m=c.replace(/^color\(srgb/,'').match(/[\d.]+/g);if(!m)return null;let [r,g,b,a=1]=m.map(Number);if(srgb){r*=255;g*=255;b*=255;}if(a<0.05)return null;const f=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)};return {L:0.2126*f(r)+0.7152*f(g)+0.0722*f(b),a};};
 const bgOf=el=>{for(let p=el;p;p=p.parentElement){const cs=getComputedStyle(p);if(cs.backgroundImage&&cs.backgroundImage!=='none')return null;const l=lum(cs.backgroundColor);if(l&&l.a>0.6)return l.L;}return lum(getComputedStyle(document.body).backgroundColor)?.L??0;};
 const sel='button, [role=button], a[href], summary, select, input[type=checkbox], input[type=radio], [data-act]';
 const inScope=el=>scope==='sheet'?true:!el.closest('#sheet');
 const list=[...root.querySelectorAll(sel)].filter(el=>inScope(el)&&vis(el)&&!el.matches('input[type=hidden]'));
 const uniq=[...new Set(list)];
 return uniq.map((el,i)=>{
   const text=(el.innerText||el.textContent||el.value||'').replace(/\s+/g,' ').trim();
   const label=el.getAttribute('aria-label')||el.getAttribute('title')||(el.labels&&el.labels[0]?.innerText)||el.closest('label')?.innerText||'';
   const cs=getComputedStyle(el), fg=lum(cs.color), bg=bgOf(el);
   const contrast=fg&&bg!=null?((Math.max(fg.L,bg)+0.05)/(Math.min(fg.L,bg)+0.05)):null;
   const svg=el.querySelector('svg'), svgEmpty=svg&&!svg.innerHTML.replace(/undefined/g,'').trim();
   return {i,tag:el.tagName.toLowerCase(),act:el.dataset.act||'',id:el.id||'',href:el.getAttribute('href')||'',text:text.slice(0,60),label:label.replace(/\s+/g,' ').trim().slice(0,60),
     contrast:contrast&&Math.round(contrast*10)/10,fontSize:parseFloat(cs.fontSize),svgEmpty:!!svgEmpty,disabled:!!el.disabled||el.getAttribute('aria-disabled')==='true',
     cls:[...el.classList].slice(0,3).join('.'), current:el.getAttribute('aria-current')==='page'};
 });
}"""
PICK = r"""([scope,i])=>{
 const root=scope==='sheet'?document.querySelector('#sheet'):document;
 const vis=el=>{const r=el.getBoundingClientRect(),cs=getComputedStyle(el);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'&&!el.closest('[hidden],[aria-hidden=true],[inert]')&&parseFloat(cs.opacity)>0.05;};
 const sel='button, [role=button], a[href], summary, select, input[type=checkbox], input[type=radio], [data-act]';
 const inScope=el=>scope==='sheet'?true:!el.closest('#sheet');
 const uniq=[...new Set([...root.querySelectorAll(sel)].filter(el=>inScope(el)&&vis(el)&&!el.matches('input[type=hidden]')))];
 return uniq[i]||null;
}"""
STATE = """()=>({hash:location.hash, sheet:!!document.querySelector('#sheet'), sheetHtml:(document.querySelector('#sheet')?.innerHTML||'').length,
  sheetTitle:(document.querySelector('#sheet h1, #sheet h2, #sheet h3, #sheet [role=heading]')?.textContent||'').trim().slice(0,60),
  view:(document.querySelector('#view')?.innerHTML||'').length, toast:!!document.querySelector('.toast:not([hidden]), #toast:not(:empty)'),
  dialog:!!document.querySelector('dialog[open]'), focus:['BUTTON','A','SUMMARY','BODY'].includes(document.activeElement?.tagName)?'':(document.activeElement?.tagName||'')+'#'+(document.activeElement?.id||'')+'|'+(document.activeElement?.textContent||'').slice(0,20), events:[...(window.__audit?.events||[])], mut:window.__audit?.mut||0,
  scroll:[window.scrollY,...[...document.querySelectorAll('#view, #view *, #sheet, #sheet *')].filter(e=>e.scrollTop>0||e.scrollLeft>0).slice(0,20).map(e=>e.scrollTop+e.scrollLeft)].join(','),
  inputs:[...document.querySelectorAll('input, textarea, select')].map(e=>e.type==='checkbox'||e.type==='radio'?(e.checked?'1':'0'):e.value).join('\u0001'),
  audio:[...document.querySelectorAll('audio')].some(a=>!a.paused), mark:window.__auditMark===1})"""

def name_problem(c):
    if c["disabled"]: return None
    if not c["text"] and not c["label"]: return "no visible text and no accessible name"
    if c["svgEmpty"] and not c["text"]: return "icon button whose icon draws nothing"
    if c["text"] and c["contrast"] is not None and c["contrast"] < 2.0 and c["fontSize"] > 0: return f"text barely visible (contrast {c['contrast']})"
    if c["text"] and c["fontSize"] == 0: return "text has zero font size"
    return None

def sig(c): return f"{c['tag']}|{c['act']}|{c['id']}|{c['href']}|{c['text'][:30]}|{c['label'][:30]}"

async def main():
    t0 = time.time(); findings = {"unnamed": [], "dead": [], "covered": [], "errors": [], "clicked": 0, "controls": 0}
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", is_mobile=True, has_touch=True)
        async def route(r):
            u = r.request.url
            if not u.startswith(BASE + "/"): return await r.abort()
            if "/api/" in u and r.request.method != "GET": return await r.fulfill(json={"ok":False}, status=400)
            return await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); page.set_default_timeout(6000)
        errs = []; page.on("pageerror", lambda e: errs.append(str(e)[:200]))
        page.on("dialog", lambda d: asyncio.ensure_future(d.dismiss()))
        side = []
        page.on("filechooser", lambda f: side.append("filechooser")); page.on("download", lambda d: side.append("download"))
        page.on("popup", lambda pg: side.append("popup"))
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(800)
        await page.evaluate(SEED); await page.reload(); await page.wait_for_timeout(900)
        snap = await page.evaluate(SNAPSHOT)

        async def fresh(r):
            await page.evaluate(RESTORE, snap)
            await page.goto(BASE + "/#" + ("today" if r == "train-active" else r)); await page.reload(); await page.wait_for_timeout(700)
            if r == "train-active":
                b = page.locator("[data-act=startDay]").first
                if await b.count(): await b.click(); await page.wait_for_timeout(900)
                for _ in range(2):
                    go = page.locator("#sheet .btn.pri").first
                    if await go.count(): await go.click(); await page.wait_for_timeout(800)
                if not await page.evaluate("()=>RWDB.get('kv','active').then(Boolean)"): print("  (train-active: no workout started)")
            await page.evaluate(HOOKS)

        async def tap(scope, i):
            h = await page.evaluate_handle(PICK, [scope, i])
            el = h.as_element()
            if not el: return "missing"
            try: await el.click(timeout=2500); return "ok"
            except Exception as e:
                m = str(e)
                return "covered" if "intercepts pointer events" in m else "notclickable"

        async def follow(r, path):
            """Reopen the menus on the path (each step a control signature in its scope); True when all opened."""
            await fresh(r)
            for scope, sg in path:
                now = await page.evaluate(ENUM, scope)
                k = next((x["i"] for x in now if sig(x) == sig_of(sg)), None) if isinstance(sg, dict) else None
                if k is None or await tap(scope, k) != "ok": return False
                await page.wait_for_timeout(500)
                if not await page.locator("#sheet").count(): return False
                await page.evaluate(HOOKS)
            return True

        def sig_of(c): return sig(c)

        async def probe(r, path=()):
            scope = "sheet" if path else "view"
            if not await follow(r, path): return
            controls = await page.evaluate(ENUM, scope)
            where = f"{r}" + "".join(f" › {'sheet' if i else 'opened'} from “{(c['text'] or c['label'] or c['act'])[:28]}”" for i, (_, c) in enumerate(path))
            findings["controls"] += len(controls)
            for c in controls:
                prob = name_problem(c)
                if prob: findings["unnamed"].append({"where":where, "control":sig(c), "problem":prob, "cls":c["cls"]})
            openers = []
            for n, c in enumerate(controls):
                if not path and n % SHARD[1] != SHARD[0]: continue
                if c["disabled"] or c["tag"] in ("select",) or (c["href"] and c["href"].startswith("http")): continue
                if c["tag"] == "input": continue
                if c["href"] and c["href"].lstrip("#") == ("today" if r == "train-active" else r): continue   # the tab for the screen already open
                if c.get("current"): continue   # a shortcut to the screen already open (aria-current="page")
                if not await follow(r, path): continue
                now = await page.evaluate(ENUM, scope)
                k = next((x["i"] for x in now if sig(x) == sig(c)), None)
                if k is None: continue
                before = await page.evaluate(STATE); side.clear(); e0 = len(errs)
                how = await tap(scope, k)
                if how == "covered": findings["covered"].append({"where":where, "control":sig(c)}); continue
                if how != "ok": continue
                await page.wait_for_timeout(650)
                try: after = await page.evaluate(STATE)
                except Exception: after = {**before, "hash":"(navigated)"}
                findings["clicked"] += 1
                if path: findings.setdefault("depth", {}).setdefault(str(len(path) + 1), 0); findings["depth"][str(len(path) + 1)] += 1
                did = (after["hash"] != before["hash"] or after["sheet"] != before["sheet"] or after["sheetHtml"] != before["sheetHtml"] or
                       after.get("scroll") != before.get("scroll") or (before.get("mark") and not after.get("mark")) or after.get("inputs") != before.get("inputs") or after.get("focus") != before.get("focus") or after.get("audio") or
                       after["view"] != before["view"] or after["toast"] or after["dialog"] or len(after["events"]) > len(before["events"]) or side or after["mut"] > before["mut"] + 2)
                if len(errs) > e0: findings["errors"].append({"where":where, "control":sig(c), "error":errs[-1]})
                if not did: findings["dead"].append({"where":where, "control":sig(c)})
                # A control that opens a sheet (from the screen), or a different sheet (from a sheet: a new title on
                # the same hash), is a menu to go into next.
                opens = after["sheet"] and after["hash"] == before["hash"] and (not before["sheet"] or (after["sheetTitle"] and after["sheetTitle"] != before["sheetTitle"]))
                if opens and len(path) + 1 < MAX_DEPTH: openers.append(c)
            limit = 25 if not path else 12
            for c in openers[:limit]: await probe(r, (*path, (scope, c)))

        for r in ROUTES:
            n0 = findings["clicked"]
            try: await probe(r)
            except Exception as e: findings["errors"].append({"where":r, "control":"(screen)", "error":str(e)[:200]})
            print(f"  {r}: {findings['clicked'] - n0} clicks · {len(findings['dead'])} dead · {len(findings['unnamed'])} unnamed so far · {int(time.time()-t0)} s", flush=True)
        await browser.close()
    if OUT: json.dump(findings, open(OUT, "w"), indent=1)
    print(f"clicks by menu depth: {findings.get('depth', {})} (depth 1 is the rest)")
    print(f"controls seen {findings['controls']}, clicked {findings['clicked']}, dead {len(findings['dead'])}, unnamed/unreadable {len(findings['unnamed'])}, page errors {len(findings['errors'])}")
    for k in ("unnamed", "dead", "covered", "errors"):
        for x in findings[k][:400]: print(k.upper(), json.dumps(x, ensure_ascii=False))
    if os.environ.get("AUDIT_STRICT") == "1" and (findings["unnamed"] or findings["dead"] or findings["errors"]): sys.exit(1)

asyncio.run(main())
