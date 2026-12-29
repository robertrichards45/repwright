"""Coach-first (owner, 2026-12-28), in the real app with a mocked AI; every claim is checked in device storage.
1 the AI gets its complete instructions for an athlete with a long history, within what the server accepts;
2 reads can lead to further reads before Coach acts;
3 a plan with a ramp, drop set, AMRAP and circuit saves, starts, and the workout opens with exactly those sets;
4 a refused call goes back to the AI, which reaches the result another way, without the athlete seeing the refusal;
5 several instructions run in order across confirmations and end with a summary of what really happened;
6 a review that went out of date is prepared again from the saved plan; 7 a dead end is explained and changes nothing."""
import asyncio, json, os
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async()=>{
 const L=[['back-squat','Back squat'],['barbell-bench-press','Barbell bench press'],['barbell-bent-over-row','Barbell bent-over row'],['barbell-curl','Barbell curl']];
 const items=L.map(([exId,ex],i)=>({exId,ex,kind:i<2?'main':'acc',sets:3,reps:'8',load:'135 lb',rest:120}));
 const s=await RWDB.get('kv','state')||window.__rw.state.S;
 Object.assign(s,{imported:true,welcomeDismissed:true,activeProgramId:'base',startDate:'2026-12-14'});
 Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',coachAutoApply:false,units:'lb'});
 await RWDB.put('kv','state',s);await RWDB.put('kv','chat',[]);
 await RWDB.put('programs','base',{id:'base',name:'Base plan',weeksTotal:8,blocks:[{name:'Base',weeks:[1,2,3,4,5,6,7,8],days:[2,4,5].map(dow=>({dow,name:['','','Upper','','Lower','Arms'][dow],items}))}]});
 for(let i=0;i<150;i++){const start=Date.UTC(2026,11,19,17)-i*3*864e5;
  await RWDB.put('sessions','y'+i,{id:'y'+i,name:'Upper',source:'repwright',programId:'base',start,end:start+3600e3,swaps:[],prs:[],volumeLb:0,
   exercises:L.map(([exId,name],k)=>({uid:'u'+i+k,exId,name,kind:'strength',target:{sets:4,reps:'8'},sets:[1,2,3,4].map(j=>({id:'s'+i+k+j,t:'n',w:String(300-i),u:'lb',r:'8',rpe:'8',done:true,at:start+j*1e5}))}))});}
}"""
call = lambda tool, **a: {"tool":tool, **a}
RAMP = [{"type":"warmup","reps":8,"weight":95},{"reps":5,"weight":185},{"type":"drop","reps":10,"weight":135},{"type":"amrap","weight":135}]
CREATE = call("plan_create", name="Circuit block", weeks=4, start="now", days=[{"day":"monday","name":"Everything","items":[
    {"exercise":"Barbell bench press","kind":"main","rest":180,"setList":RAMP},
    *[{"exercise":n,"sets":3,"reps":"12","group":"A","rest":r} for n, r in [("Goblet squat",0),("Kettlebell swing",0),("Barbell curl",60)]]]}])
def update(day, ex, **f): return call("plan_edit", scope="program", days=[{"day":day,"mode":"update","items":[{"exercise":ex,**f}]}])

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", timezone_id="UTC")
        script, sent = [], []
        async def route(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if "/api/ai" in u:
                body = r.request.post_data_json
                if body.get("task") != "coach": return await r.fulfill(json={"text":"Fixture"})
                sent.append(body)
                assert script, "unexpected AI request: " + body["messages"][-1]["content"][:400]
                step = script.pop(0)
                return await r.fulfill(json={"text": step if isinstance(step, str) else "On it.\n```beyondrep-tools\n"+json.dumps(step)+"\n```", "nativeTools":True})
            if r.request.method != "GET": return await r.abort()
            return await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time=datetime(2026,12,21,17,tzinfo=timezone.utc))
        await page.goto(BASE+"/#coach"); field = page.locator("#coachIn"); await expect(field).to_be_visible()
        await page.evaluate(SEED); await page.reload(); await expect(field).to_be_visible()
        confirm, chat = page.locator("[data-act=coachChangeConfirm]"), page.locator("#chat")
        program = lambda i="base": page.evaluate("id=>RWDB.get('programs',id)", i)
        item = lambda prog, dow, ex: next(i for d in prog["blocks"][-1]["days"] if d["dow"] == dow for i in d["items"] if i["ex"] == ex)
        async def ask(words, *replies):
            script.extend(replies); await field.fill(words); await field.press("Enter")
        async def ok():
            await expect(confirm).to_have_count(1, timeout=15000); await confirm.click(); 

        # 1 + 2 + 3
        await ask("look at everything I have done and build me a circuit plan", [call("read", name="athlete_history")], [call("read", name="plan", args={"days":7})], [CREATE])
        await expect(confirm).to_have_count(1, timeout=15000)
        first = sent[0]["system"]
        assert 20000 < len(first) <= 36000, len(first)
        for text in ["Never claim you cannot change something in the app", "Workout structures:", "athlete_history", "Plan exercises (copy names exactly): Back squat", "This week's schedule", "Conversation state"]: assert text in first, text
        facts = json.loads(sent[1]["messages"][-1]["content"].split("athlete_history({}): ")[1].split("\n")[0])
        assert facts["workouts"] == 150 and facts["lifts"][0]["sessions"] == 150, facts
        assert all(len(m["content"]) <= 12000 for b in sent for m in b["messages"])
        assert "plan(" in sent[2]["messages"][-1]["content"], "a second round of reads is answered"
        await ok(); await expect(chat).to_contain_text("Saved and checked: Circuit block", timeout=10000)
        state = await page.evaluate("()=>RWDB.get('kv','state')"); made = await program(state["activeProgramId"])
        day = made["blocks"][0]["days"][0]
        assert made["name"] == "Circuit block" and [(i.get("group"), i["rest"]) for i in day["items"]] == [(None,180),("A",0),("A",0),("A",60)], day
        await page.goto(BASE+"/#today"); await page.wait_for_timeout(1000); await page.get_by_role("button", name="Start workout").first.click()
        await page.get_by_role("button", name="Skip", exact=True).click() # the readiness check-in
        await expect(page.locator(".exc-current table.sets")).to_be_visible(timeout=10000); await page.wait_for_timeout(500)
        live = await page.evaluate("()=>RWDB.get('kv','active')")
        assert [(z["t"], str(z["w"]), str(z["r"])) for z in live["exercises"][0]["sets"]] == [("w","95","8"),("n","185","5"),("d","135","10"),("a","135","")], live["exercises"][0]["sets"]
        assert [e["group"] for e in live["exercises"]] == ["","A","A","A"]
        await page.evaluate("async()=>{await RWDB.del('kv','active');const s=await RWDB.get('kv','state');s.activeProgramId='base';s.startDate='2026-12-14';await RWDB.put('kv','state',s);await RWDB.put('kv','chat',[]);}")
        await page.goto(BASE+"/#coach"); await page.reload(); await expect(field).to_be_visible(); assert not script

        # 4: the first call names a lift that isn't on that day; the AI is told, reads the plan and edits the right day.
        n = len(sent)
        await ask("make the last set of bench on wednesday an amrap", [update("wednesday", "Barbell bench press", setList=[{"reps":8},{"type":"amrap"}])],
                  [call("read", name="plan")], [update("tuesday", "Barbell bench press", setList=[{"reps":8},{"reps":8},{"type":"amrap"}])])
        await expect(confirm).to_have_count(1, timeout=15000)
        assert "APP CHECK" in sent[n+1]["messages"][-1]["content"] and "isn't in that workout" in sent[n+1]["messages"][-1]["content"], sent[n+1]["messages"][-1]
        assert "can't be applied" not in await chat.inner_text()
        await ok(); await expect(chat).to_contain_text("Saved and checked", timeout=10000)
        assert [r["t"] for r in item(await program(), 2, "Barbell bench press")["setTargets"]["rows"]] == ["n","n","a"]

        # 5: one message, three instructions (sent as a batch), two needing a yes.
        await ask("rest 60 on tuesday curls, rows to 4 sets on friday, and make my default rest 75 seconds", [call("batch", calls=[update("tuesday","Barbell curl",rest=60), update("friday","Barbell bent-over row",sets=4,reps="8"), call("settings", changes=[{"key":"restDefault","value":75}])])])
        for _ in range(3): await ok(); await page.wait_for_timeout(700)
        await expect(chat).to_contain_text("That covers all 3 parts", timeout=10000)
        saved = await program(); state = await page.evaluate("()=>RWDB.get('kv','state')")
        assert (item(saved,2,"Barbell curl")["rest"], item(saved,5,"Barbell bent-over row")["sets"], state["settings"]["restDefault"]) == (60,4,75)
        assert (await chat.inner_text()).count("saved and checked") >= 3

        # 6: the plan changes under an open review. The old review isn't saved; a fresh one is, with both changes kept.
        await ask("squats on thursday to 5 sets of 5", [update("thursday","Back squat",sets=5,reps="5")])
        await expect(confirm).to_have_count(1, timeout=15000)
        await page.evaluate("async()=>{const p=await RWDB.get('programs','base');p.blocks.at(-1).days.find(d=>d.dow===5).items[0].note='changed elsewhere';await RWDB.put('programs','base',p);}")
        await confirm.click(); await expect(chat).to_contain_text("I checked again with the latest version", timeout=10000)
        await ok(); await page.wait_for_function("async()=>(await RWDB.get('programs','base')).blocks.at(-1).days.find(d=>d.dow===4).items[0].sets===5", timeout=10000)
        assert item(await program(),5,"Back squat")["note"] == "changed elsewhere"

        # A long request goes to the AI whole. The on-device readers used to crash on it and the message vanished.
        n = len(sent)
        await ask("make me a brand new 6 week plan called winter block that starts next monday, mondays bench and rows, wednesdays a circuit of push-ups and goblet squats", "Here is how I would lay out that block.")
        await expect(chat).to_contain_text("Here is how I would lay out that block.", timeout=10000); assert len(sent) == n + 1

        # 7: nothing works. The reason is given, nothing is saved, and it stops asking the AI.
        before, n = await program(), len(sent)
        bad = lambda d: [update(d, "Barbell bench press", sets=99, reps="5")]
        await ask("99 sets of bench on tuesday", bad("tuesday"), "Bench can have at most 10 planned sets a day. How many of those would you like?")
        await expect(chat).to_contain_text("at most 10 planned sets", timeout=10000); await expect(chat).to_contain_text("Nothing changed for that part")
        assert await program() == before and len(sent) == n + 2 and not script and not errors, (errors, len(sent)-n)
        await browser.close(); print("coach_first_accept OK")
if __name__ == "__main__": asyncio.run(main())
