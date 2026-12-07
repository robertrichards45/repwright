"""Visual comparison of every screen between two running versions of BeyondRep (RW-21.01, RW-21.04).

  python scripts/visual_compare.py --before http://127.0.0.1:3190 --after http://127.0.0.1:3187 --out /tmp/visual

Both versions get the same synthetic data and a frozen clock, then each screen is captured at 390x844 in the
dark and light themes. Writes report.html (side-by-side, changed pixels highlighted) with a summary table."""
import argparse, asyncio, base64, io, json, os
from PIL import Image, ImageChops
from playwright.async_api import async_playwright
VIEWS = "today train plan progress history fuel coach more settings library tools import body checkin coachmemory connect help about profile fitnesstests camera".split()
FROZEN = "2026-12-07T10:00:00-05:00"
SEED = """async () => { const day = 86400000, t = Date.now();
  const item = (ex, sets, reps) => ({exId:ex, kind:'main', sets, reps, rest:120});
  const dow = new Date().getDay();
  await RWDB.put('programs','vis',{id:'vis', name:'Visual plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[
    {dow, name:'Upper A', items:[item('barbell-bench-press',3,'6-8'), item('barbell-curl',3,'8-12')]},
    {dow:(dow+2)%7, name:'Lower A', items:[item('back-squat',3,'5')]}]}]});
  for (let i = 1; i <= 6; i++) await RWDB.put('sessions','v'+i,{id:'v'+i, name:i % 2 ? 'Upper A' : 'Lower A', start:t - i*2*day, end:t - i*2*day + 45*60e3,
    setCount:3, volumeLb:3000 + i*100, source:'repwright', programId:'vis',
    exercises:[{uid:'u'+i, exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', target:{sets:3, reps:'6-8'},
      sets:[1,2,3].map(n => ({id:'s'+n, t:'n', w:String(125 + i*2), u:'lb', r:'8', rpe:'7', done:true}))}], prs:[]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  await RWDB.put('kv','state', {...st, imported:true, activeProgramId:'vis', startDate:new Date(t - 7*day).toISOString().slice(0,10), welcomeDismissed:true}); }"""

async def capture(browser, base, theme, out):
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1, is_mobile=True, has_touch=True, color_scheme=theme)
    await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
    page = await ctx.new_page(); page.set_default_timeout(8000)
    await page.clock.install(time=FROZEN)
    await page.goto(base + "/#today"); await page.wait_for_function("() => window.__rw && window.RWDB")
    await page.evaluate(SEED)
    await page.evaluate(f"async () => {{ const st = await RWDB.get('kv','state'); st.settings.appearance = '{theme}'; await RWDB.put('kv','state', st); }}")
    shots = {}
    for v in VIEWS:
        await page.goto(base + "/#" + v); await page.reload(); await page.clock.run_for(900)
        await page.add_style_tag(content="*{animation:none!important;transition:none!important;caret-color:transparent!important}")
        for _ in range(40):
            if await page.evaluate("() => document.fonts.status === 'loaded' && [...document.images].every(i => i.complete || i.loading === 'lazy')"): break
            await page.wait_for_timeout(100)
        await page.clock.run_for(1500); await page.wait_for_timeout(250)
        shots[v] = await page.screenshot()
    await ctx.close()
    return shots

def diff(a, b):
    A, B = Image.open(io.BytesIO(a)).convert("RGB"), Image.open(io.BytesIO(b)).convert("RGB")
    if A.size != B.size: B = B.resize(A.size)
    d = ImageChops.difference(A, B).convert("L").point(lambda v: 255 if v > 24 else 0)
    changed = sum(1 for v in d.get_flattened_data() if v) / (A.size[0] * A.size[1])
    overlay = B.copy(); red = Image.new("RGB", B.size, (255, 0, 64)); overlay.paste(red, mask=d)
    return changed, Image.blend(B, overlay, .55)

def thumb(img):
    if isinstance(img, bytes): img = Image.open(io.BytesIO(img)).convert("RGB")
    img = img.resize((260, int(260 * img.size[1] / img.size[0])))
    buf = io.BytesIO(); img.save(buf, "JPEG", quality=62); return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()

async def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--before", required=True); ap.add_argument("--after", required=True)
    ap.add_argument("--out", default="/tmp/visual"); ap.add_argument("--title", default="BeyondRep visual comparison")
    a = ap.parse_args(); os.makedirs(a.out, exist_ok=True)
    rows, summary = [], []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for theme in ["dark", "light"]:
            before = await capture(browser, a.before.rstrip("/"), theme, a.out)
            after = await capture(browser, a.after.rstrip("/"), theme, a.out)
            for v in VIEWS:
                pct, overlay = diff(before[v], after[v])
                summary.append({"screen": v, "theme": theme, "changedPct": round(pct * 100, 2)})
                rows.append(f'<tr><td><b>#{v}</b><br>{theme}<br><span class="{"chg" if pct > .002 else "same"}">{pct*100:.1f}% changed</span></td>'
                            f'<td><img src="{thumb(before[v])}"></td><td><img src="{thumb(after[v])}"></td><td><img src="{thumb(overlay)}"></td></tr>')
        await browser.close()
    changed = sum(1 for s in summary if s["changedPct"] > .2)
    html = f"""<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{a.title}</title>
<style>body{{font:14px system-ui;margin:16px;background:#0b0b0c;color:#e9ebee}}table{{border-collapse:collapse}}td{{padding:6px;vertical-align:top;border-top:1px solid #333}}
img{{width:260px;border-radius:8px;display:block}}.chg{{color:#ff3047;font-weight:700}}.same{{color:#2fbf86}}th{{text-align:left;padding:6px}}@media(max-width:700px){{body{{margin:8px}}td{{padding:3px}}img{{width:28vw}}td:first-child{{font-size:12px}}}}</style></head>
<body><h1>{a.title}</h1><p>{changed} of {len(summary)} screen/theme pairs changed visibly. Same synthetic data and a frozen clock on both sides; red marks changed pixels.</p>
<table><tr><th>Screen</th><th>Before</th><th>After</th><th>Changes</th></tr>{"".join(rows)}</table></body></html>"""
    open(os.path.join(a.out, "report.html"), "w").write(html)
    json.dump(summary, open(os.path.join(a.out, "summary.json"), "w"), indent=1)
    print(f"{changed} of {len(summary)} changed; report at {a.out}/report.html")
asyncio.run(main())
