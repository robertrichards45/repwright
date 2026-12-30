"""If a clarification repair asks for history, the athlete should get an actual answer using the stored runs."""
import asyncio,json,os
from playwright.async_api import async_playwright,expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},service_workers="block")
        calls=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):return await r.abort()
            if r.request.url.endswith("/api/health"):return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if r.request.url.endswith("/api/ai"):
                body=r.request.post_data_json
                if body.get("task")!="coach":return await r.fulfill(json={"text":"Fixture"})
                calls.append(body)
                if len(calls)==1: text="Which runs should I review?"
                elif len(calls)==2: text="```beyondrep-tools\n"+json.dumps([{"tool":"read","kind":"history","days":14}])+"\n```"
                elif len(calls)==3 and "APP DATA" in body["messages"][-1]["content"] and "River loop" in body["messages"][-1]["content"]:
                    text="Your River loop took 34 minutes. Keep the next outing easy and compare effort on that route."
                else: text="Missing the training log."
                return await r.fulfill(json={"text":text,"nativeTools":True})
            if r.request.method!="GET":return await r.abort()
            return await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        await page.goto(BASE+"/#coach")
        await expect(page.locator("#coachIn")).to_be_visible()
        await page.evaluate("""async()=>{
          const s=structuredClone(window.__rw.state.S),now=Date.now();
          Object.assign(s,{imported:true,welcomeDismissed:true});
          Object.assign(s.settings,{aiConsent:true,aiConsentProvider:"openai"});
          await RWDB.put("kv","state",s);
          await RWDB.put("sessions","river",{id:"river",source:"repwright",name:"River loop",start:now-864e5,end:now-864e5+2040000,swaps:[],prs:[],volumeLb:0,
            exercises:[{uid:"r",name:"Outdoor run",exId:"outdoor-run",kind:"cardio",sets:[{t:"n",done:true,id:"s",min:34,dist:5}]}]});
        }""")
        await page.reload()
        await expect(page.locator("#coachIn")).to_be_visible()
        snapshot="async()=>[await RWDB.all('sessions'),await RWDB.all('programs'),await RWDB.get('kv','active')]"
        before=await page.evaluate(snapshot)
        await page.locator("#coachIn").fill("How should I structure the next outing given the runs already in my journal?")
        await page.locator("#coachIn").press("Enter")
        try:await expect(page.locator("#chat")).to_contain_text("River loop took 34 minutes",timeout=14000)
        finally:print("Coach requests",len(calls),"History supplied",any("APP DATA" in b["messages"][-1]["content"] for b in calls))
        assert len(calls)==3 and "RECOVERY REQUEST" in calls[1]["messages"][-1]["content"]
        await page.reload()
        await expect(page.locator("#chat")).to_contain_text("River loop took 34 minutes")
        assert await page.evaluate(snapshot)==before
        await b.close()
        print("PASS Coach answered from a follow-up read with no workout changes")
if __name__=="__main__":asyncio.run(main())
