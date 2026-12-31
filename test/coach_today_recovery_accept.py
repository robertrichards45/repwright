"""Open Today without chatting. A real brief should explain the recorded recovery problem without competing advice."""
import asyncio,os
from playwright.async_api import async_playwright, expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
SEED="""async()=>{
  const now=Date.now(),s=structuredClone(window.__rw.state.S);
  Object.assign(s,{imported:true,welcomeDismissed:true,activeProgramId:"base",
    recoveryCheckIn:{updatedAt:now-60000,sleepHours:4,fatigue:4,pain:false}});
  s.settings.aiConsent=false;
  const d=new Date();d.setDate(d.getDate()-(d.getDay()+6)%7);
  s.startDate=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join("-");
  const days=[1,2,4,5].map(n=>({dow:n,name:"Strength "+n,items:[
    {exId:"barbell-bench-press",ex:"Barbell bench press",kind:"main",sets:3,reps:"8",rest:120}]}));
  await RWDB.put('programs','base',{id:'base',name:'Strength',weeksTotal:4,blocks:[{name:'Base',weeks:[1,2,3,4],days}]});
  await RWDB.put('kv','state',s);
  for(const age of [2,4]){
    const start=now-age*86400000;
    await RWDB.put("sessions","s"+age,{id:"s"+age,name:"Upper",start,end:start+600000,source:"repwright",swaps:[],prs:[],volumeLb:1080,
      exercises:[{uid:"e",name:"Barbell bench press",exId:"barbell-bench-press",kind:"strength",sets:[{id:"z",t:"n",r:8,w:135,u:"lb",rpe:7,done:true}]}]});
  }
}"""
async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
        posts=[]
        async def route(r):
            if r.request.url.endswith("/api/ai"): posts.append("AI")
            if r.request.method!="GET" or not r.request.url.startswith(BASE+"/"):return await r.abort()
            return await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        await page.goto(BASE+"/#today")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate(SEED)
        await page.reload()
        card=page.locator(".today-coach-line")
        await expect(card).to_be_visible(timeout=12000)
        line=await card.inner_text()
        print(line)
        assert "4h" in line and "sleep" in line.lower()
        assert "reps" in line.lower() and "missed" not in line.lower()
        assert not posts and await page.evaluate("async()=>(await RWDB.all('sessions')).length") == 2
        await browser.close()
        print("PASS Today notices short sleep without a question, competing advice or AI call")
if __name__=="__main__":asyncio.run(main())
