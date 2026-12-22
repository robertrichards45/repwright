"""Fields fit their content: no dropdown stretched far past its choices, no oversized field, no page overflow,
across the main screens at iPhone and wide widths (Chromium, or WebKit with REPWRIGHT_BROWSER=webkit)."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ENGINE = os.environ.get("REPWRIGHT_BROWSER", "chromium")
ROUTES = "today plan train progress history library tools profile settings body connect fuel coachmemory recovery event fitnesstests planimport checkin scan".split()
SEED = """async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.units='lb';
  const dow=new Date().getDay();
  await RWDB.put('programs','keep',{id:'keep',name:'Saved plan',weeksTotal:4,blocks:[{name:'Base',weeks:[1,2,3,4],days:[{dow,name:'Upper A',items:[
    {exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:3,reps:'8',load:'135',rest:120},
    {exId:'seated-cable-row',ex:'Seated cable row',kind:'accessory',sets:2,reps:'10',load:'100',rest:90}]}]}]});
  s.activeProgramId='keep';s.startDate=new Date().toISOString().slice(0,10);await RWDB.put('kv','state',s);
  const t=Date.now();for(let i=0;i<6;i++)await RWDB.put('sessions','s'+i,{id:'s'+i,name:'Upper A',start:t-(i+1)*2*864e5,end:t-(i+1)*2*864e5+3e6,setCount:3,volumeLb:3000,source:'repwright',
    exercises:[{exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[{t:'n',w:'135',u:'lb',r:'8',done:true,at:t-(i+1)*2*864e5+6e5}]}]});}"""
MEASURE = r"""()=>{
 const vw=innerWidth, out=[];
 const vis=e=>{const r=e.getBoundingClientRect();const cs=getComputedStyle(e);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'};
 const label=e=>(e.getAttribute('aria-label')||e.name||e.id||(e.closest('label')?.innerText||'').split('\n')[0]||e.innerText||'').trim().slice(0,50);
 for(const e of document.querySelectorAll('select,input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]),textarea,button,.btn,.fp-btn,summary')){
   if(!vis(e)||e.closest('#toast,.toast'))continue;
   const r=e.getBoundingClientRect(), cs=getComputedStyle(e), tag=e.tagName.toLowerCase();
   const fs=parseFloat(cs.fontSize);
   if(tag==='select'||tag==='input'){
     if(r.height>58) out.push(['tall-field',tag,label(e),Math.round(r.height),fs]);
     if(fs>19) out.push(['big-text',tag,label(e),Math.round(r.height),fs]);
   }
   if(tag==='select'){
     const longest=Math.max(...[...e.options].map(o=>o.text.length),1);
     // wider than ~3x its longest option text at its font size, and wider than 260px: oversized
     if(r.width>Math.max(260,longest*fs*0.62*2.4)&&r.width>vw*0.55) out.push(['wide-select',tag,label(e),Math.round(r.width)+'w',longest+'ch']);
   }
   if(r.right>vw+1||r.left<-1) out.push(['offscreen',tag,label(e),Math.round(r.left),Math.round(r.right)]);
   if((tag==='button'||e.classList.contains('btn'))&&r.height>72&&e.innerText.length<40) out.push(['tall-button',tag,label(e),Math.round(r.height),fs]);
 }
 // controls side by side in one row with very different heights
 const rows=new Map();
 for(const e of document.querySelectorAll('select,input[type=text],input[type=number],input[type=search],input[type=date],input[type=time],input:not([type]),button.btn,.fp-btn')){
   if(!vis(e))continue;const r=e.getBoundingClientRect();const p=e.parentElement;
   if(!p)continue;const k=p;const a=rows.get(k)||[];a.push([e,r]);rows.set(k,a);}
 for(const [p,a] of rows){if(a.length<2)continue;const tops=a.map(x=>Math.round(x[1].top));
   const same=a.filter(x=>Math.abs(x[1].top-a[0][1].top)<6);if(same.length<2)continue;
   const hs=same.map(x=>x[1].height);if(Math.max(...hs)-Math.min(...hs)>10)out.push(['row-mismatch',same.map(x=>x[0].tagName.toLowerCase()).join('+'),label(same[0][0])+' | '+label(same[1][0]),hs.map(Math.round).join('/')]);}
 if(document.documentElement.scrollWidth>vw+1) out.push(['page-overflow','page','',document.documentElement.scrollWidth,vw]);
 return out;}"""
async def main():
    async with async_playwright() as p:
        b = await (p.webkit.launch() if ENGINE == "webkit" else p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM")))
        results = {}
        for w,h in ((390,844),(720,900)):
            ctx = await b.new_context(viewport={"width":w,"height":h}, service_workers="block", device_scale_factor=1)
            pg = await ctx.new_page()
            await pg.goto(BASE+"/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await pg.evaluate(SEED); await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S")
            for r in ROUTES:
                try:
                    await pg.evaluate(f"()=>{{location.hash='#{r}'}}"); await pg.wait_for_timeout(900); await pg.evaluate("()=>document.querySelectorAll('#view details').forEach(d=>d.open=true)"); await pg.wait_for_timeout(150)
                    res = await pg.evaluate(MEASURE)
                except Exception as e: res=[['error',str(e)[:80]]]
                for x in res: results.setdefault(f"{w}:{r}",[]).append(x)
            await ctx.close()
        await b.close()
        # Horizontally scrolling chip rows (offscreen) are intended; a wide Today tool tile is a card, not a field.
        bad = {k: [x for x in v if x[0] in ("wide-select", "tall-field", "big-text", "page-overflow", "error")] for k, v in results.items()}
        bad = {k: v for k, v in bad.items() if v}
        assert not bad, json.dumps(bad, indent=1)
        print(f"PASS field sizes ({ENGINE}): {len(ROUTES)} screens at 390 and 720 px, dropdowns fit their choices, no oversized fields")
asyncio.run(main())
