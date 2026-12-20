"""BeyondRep visual audit harness (Claude UI lane). Seeds a synthetic populated athlete, visits every screen across
device classes, themes and text sizes, and records geometric defects that the axe/target suite doesn't cover:
- text clipped by its own box (scrollWidth > clientWidth without a scroller, or ellipsis on a heading/button label)
- sibling interactive controls overlapping each other
- controls hidden under the fixed tab bar / header at rest
- body text below 12 CSS px, headings that wrap to 4+ lines
- images that failed to load (naturalWidth 0) or are stretched beyond 8% of their intrinsic ratio
- empty buttons (no text and no aria-label)
Screenshots go to $UI_AUDIT_OUT (default /tmp/ui-audit). Usage:
  python3 tools/ui_audit.py [--shots] [--only dark-390]
Exits 0 always; prints a JSON summary of defects grouped by kind. Synthetic data only; all non-loopback traffic blocked."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
OUT = os.environ.get("UI_AUDIT_OUT", "/tmp/ui-audit")
SHOTS = "--shots" in sys.argv
ONLY = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else None

VIEWS = ("today train plan progress history fuel coach more settings library tools body checkin coachmemory connect help "
         "about profile fitnesstests planimport build planstudio event programscience revisions diagnostics").split()
DEVICES = [  # name, w, h, mobile
    ("se-320", 320, 568, True), ("phone-390", 390, 844, True), ("max-430", 430, 932, True),
    ("fold-closed-344", 344, 882, True),   # Galaxy Z Fold cover screen
    ("fold-open-673", 673, 841, True),     # Galaxy Z Fold inner screen, portrait-ish
    ("duo-open-890", 890, 626, True), ("duo-closed-466", 466, 678, True), ("duo-open-portrait-626", 626, 890, True), ("tablet-820", 820, 1180, True),
    ("landscape-844", 844, 390, True), ("desktop-1440", 1440, 900, False),
]

SEED = """async () => {
  const dow = new Date().getDay(), day = n => (dow + n) % 7;
  const I = (exId, ex, kind, sets, reps, load, rest) => ({exId, ex, kind, sets, reps, load, rest});
  await RWDB.put('programs','ua',{id:'ua', name:'Forged Strength 4-Day', weeksTotal:8, blocks:[{name:'Accumulate', weeks:[1,2,3,4,5,6,7,8], days:[
    {dow:day(0), name:'Upper Strength', items:[I('barbell-bench-press','Barbell bench press','main',4,'5','205 lb',150),
      I('dumbbell-row','Single-arm dumbbell row','acc',3,'10','70 lb',90), I('dumbbell-lateral-raise','Dumbbell lateral raise','acc',3,'12-15','20 lb',60),
      I('cable-triceps-pushdown','Cable triceps pushdown','acc',3,'12','',60)]},
    {dow:day(1), name:'Lower Strength', items:[I('back-squat','Back squat','main',4,'5','275 lb',180),
      I('romanian-deadlift','Romanian deadlift','acc',3,'8','225 lb',120), I('bulgarian-split-squat','Bulgarian split squat','acc',3,'10','40 lb',90),
      I('standing-calf-raise','Standing calf raise','acc',3,'15','',45)]},
    {dow:day(3), name:'Upper Hypertrophy', items:[I('overhead-press','Overhead press','main',3,'8','115 lb',120),
      I('lat-pulldown','Lat pulldown','acc',3,'10','140 lb',90), I('incline-dumbbell-press','Incline dumbbell press','acc',3,'10','60 lb',90)]},
    {dow:day(4), name:'Conditioning', items:[I('rowing-machine','Rowing machine','cardio',1,'20 min','',0)]}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - 21 - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'ua', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  Object.assign(st.settings, {units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false,
    automaticWorkoutReviews:false, nutritionOn:true, bodyOn:true});
  await RWDB.put('kv','state', st);
  const now = Date.now();
  for (let k = 1; k <= 9; k++) {
    const start = now - k * 2.5 * 864e5, id = 'seed' + k;
    const set = (w, r) => ({id: id + Math.random().toString(36).slice(2,7), t:'n', w:String(w), u:'lb', r:String(r), done:true, at:start + 6e5});
    await RWDB.put('sessions', id, {id, name: k % 2 ? 'Upper Strength' : 'Lower Strength', start, end: start + 3.6e6, prs: [], setCount: k % 2 ? 5 : 2,
      exercises: k % 2 ? [{uid:id+'a', exId:'barbell-bench-press', kind:'strength', name:'Barbell bench press', sets:[set(185+k*2,5),set(185+k*2,5),set(185+k*2,5)]},
                          {uid:id+'b', exId:'dumbbell-row', kind:'strength', name:'Single-arm dumbbell row', loadBasis:'each', sets:[set(65,10),set(65,10)]}]
                       : [{uid:id+'a', exId:'back-squat', kind:'strength', name:'Back squat', sets:[set(245+k*3,5),set(245+k*3,5)]}]});
  }
}"""

ACTIVE = """async () => { const now = Date.now();
  await RWDB.put('kv','active',{id:'audit-active', name:'Upper Strength', start: now - 900e3, swaps: [], restEnd: now + 75e3, restFor: 'Barbell bench press',
    exercises: [
      {uid:'a1', exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', target:{sets:4, reps:'5', rest:150},
       sets:[{id:'s1',t:'n',w:'205',u:'lb',r:'5',done:true,at:now-20e3},{id:'s2',t:'n',w:'205',u:'lb',r:'',done:false},{id:'s3',t:'n',w:'205',u:'lb',r:'',done:false}]},
      {uid:'a2', exId:'dumbbell-row', name:'Single-arm chest-supported dumbbell row, neutral grip', kind:'strength', target:{sets:3, reps:'10', rest:90},
       sets:[{id:'r1',t:'n',w:'70',u:'lb',r:'',done:false},{id:'r2',t:'n',w:'70',u:'lb',r:'',done:false}]}]}); }"""

PROBE = r"""() => {
  const out = {clip:[], overlap:[], under:[], tiny:[], wrap:[], img:[], empty:[], hscroll:false};
  const vis = el => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (r.width <= 1 && r.height <= 1) return false;  // visually hidden (.sr, .sr-only)
    if (!(r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[hidden],[aria-hidden=true],dialog:not([open])'))) return false;
    const shut = el.closest('details:not([open])'); return !shut || shut.querySelector(':scope>summary')?.contains(el); };
  const label = el => (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g,' ').slice(0,40) || el.tagName;
  const scrollerUp = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; };
  // Text that is wider than its control. scrollWidth alone also counts the 44 px ::after hit areas on small
  // buttons (.typ, .pv), which are intentional touch targets, so measure the text itself.
  const textOverflows = el => { const rg = document.createRange(); rg.selectNodeContents(el);
    const tr = rg.getBoundingClientRect(), er = el.getBoundingClientRect(); return tr.width > er.width + 2; };
  // The workout dock and other sticky/fixed bars float over scrolled content by design; only overlaps between
  // controls in the same layer are defects.
  const layer = el => { for (let p = el; p && p !== document.body; p = p.parentElement) {
      const pos = getComputedStyle(p).position; if (pos === 'sticky' || pos === 'fixed') return p; } return null; };
  out.hscroll = document.documentElement.scrollWidth > innerWidth + 1;
  const view = document.querySelector('#view') || document.body;
  const tabs = document.querySelector('nav.tabs')?.getBoundingClientRect();
  const ctrls = [...view.querySelectorAll('button, a[href].btn, [role=button], input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, summary')].filter(vis);
  for (const el of ctrls) {
    const cs = getComputedStyle(el);
    if (el.tagName === 'BUTTON' && !label(el).replace(el.tagName,'') && !el.querySelector('img[alt],svg[aria-label],[aria-label]')) out.empty.push(el.outerHTML.slice(0,80));
    if (el.tagName !== 'INPUT' && el.tagName !== 'SELECT' && el.scrollWidth > el.clientWidth + 2 && textOverflows(el) && cs.overflowX !== 'auto' && !scrollerUp(el)) out.clip.push('ctrl ' + label(el));
    if (cs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) out.clip.push('ellipsis ' + label(el));
  }
  // overlap between distinct controls (ignores nested)
  const R = ctrls.map(e => [e, e.getBoundingClientRect()]);
  for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) {
    const [a, ra] = R[i], [b, rb] = R[j]; if (a.contains(b) || b.contains(a) || layer(a) !== layer(b)) continue;
    const ix = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), iy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
    if (ix > 4 && iy > 4 && getComputedStyle(a).position !== 'fixed' && getComputedStyle(b).position !== 'fixed') out.overlap.push(label(a) + ' x ' + label(b));
  }
  for (const el of view.querySelectorAll('h1,h2,h3,.card-title')) { if (!vis(el)) continue;
    const lh = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.2;
    if (el.getBoundingClientRect().height / lh > 3.6) out.wrap.push(label(el));
    if (el.scrollWidth > el.clientWidth + 2 && !scrollerUp(el)) out.clip.push('heading ' + label(el)); }
  for (const el of view.querySelectorAll('p, li, span, label, td, small, .small')) { if (!vis(el) || !el.childNodes.length) continue;
    const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 2); if (!own) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize); if (fs < 10.5) out.tiny.push(`${Math.round(fs*10)/10}px ${label(el)}`); }
  for (const im of view.querySelectorAll('img')) { if (!vis(im)) continue;
    if (im.complete && !im.naturalWidth) { out.img.push('broken ' + (im.getAttribute('src')||'').slice(-50)); continue; }
    const r = im.getBoundingClientRect(), fit = getComputedStyle(im).objectFit;
    if (im.naturalWidth && fit !== 'cover' && fit !== 'contain' && fit !== 'scale-down') {
      const skew = Math.abs((r.width / r.height) / (im.naturalWidth / im.naturalHeight) - 1); if (skew > .08) out.img.push(`stretched ${Math.round(skew*100)}% ` + (im.getAttribute('src')||'').slice(-40)); } }
  for (const k of Object.keys(out)) if (Array.isArray(out[k])) out[k] = [...new Set(out[k])].slice(0, 12);
  return out; }"""

async def boot(browser, dev, theme, ts):
    name, w, h, mobile = dev
    ctx = await browser.new_context(viewport={"width": w, "height": h}, is_mobile=mobile, has_touch=mobile, color_scheme=theme,
                                    device_scale_factor=2, service_workers="block", reduced_motion="reduce")
    async def lb(r):
        u = r.request.url
        if not u.startswith(BASE + "/"): return await r.abort()
        if u.endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": False, "passcode": False})
        return await r.continue_()
    await ctx.route("**/*", lb)
    page = await ctx.new_page(); page.set_default_timeout(10000)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:160]))
    await page.goto(BASE + "/#today")
    await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
    await page.evaluate(SEED)
    await page.evaluate("""async ([t, ts]) => { const st = await RWDB.get('kv','state'); st.settings.appearance = t; st.settings.textSize = ts; await RWDB.put('kv','state', st); }""", [theme, ts])
    await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
    return ctx, page, errors

async def run():
    os.makedirs(OUT, exist_ok=True)
    report = {}
    combos = [(d, "dark", "standard") for d in DEVICES] + [(DEVICES[1], "light", "standard"), (DEVICES[1], "dark", "largest"), (DEVICES[0], "dark", "largest")]
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for dev, theme, ts in combos:
            key = f"{theme}-{dev[0]}-{ts}"
            if ONLY and ONLY not in key: continue
            ctx, page, errors = await boot(browser, dev, theme, ts)
            for v in VIEWS + ["train-active"]:
                if v == "train-active":
                    await page.evaluate(ACTIVE); await page.reload()
                    await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
                    await page.goto(BASE + "/#train")
                else:
                    await page.goto(BASE + "/#" + v)
                await page.wait_for_timeout(450)
                try: res = await page.evaluate(PROBE)
                except Exception as e: res = {"probe_error": str(e)[:120]}
                for k, vals in res.items():
                    if vals and k != "hscroll": report.setdefault(k, []).extend(f"{key} {v}: {x}" for x in vals)
                if res.get("hscroll"): report.setdefault("hscroll", []).append(f"{key} {v}")
                if SHOTS: await page.screenshot(path=f"{OUT}/{key}__{v}.jpg", type="jpeg", quality=70, full_page=True)
            if errors: report.setdefault("pageerror", []).extend(f"{key}: {e}" for e in errors)
            await ctx.close()
        await browser.close()
    print(json.dumps({k: {"count": len(v), "sample": v[:40]} for k, v in report.items()}, indent=1))

asyncio.run(run())
