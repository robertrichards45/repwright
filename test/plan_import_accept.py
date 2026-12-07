"""Pasted future plans are reviewed locally and saved only once, never activated or logged."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        requests=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):return await r.abort()
            requests.append(r.request.url)
            return await r.continue_()
        await ctx.route("**/*",route)
        q=await ctx.new_page();errors=[]
        q.on("pageerror",lambda e:errors.append(str(e)))
        await q.goto(BASE+"/#plan")
        await q.evaluate("()=>navigator.serviceWorker.ready")
        await q.reload()
        await ctx.set_offline(True)
        await q.evaluate("""async()=>{
          const p=RW.makeStarterProgram(); p.id='retained-existing-plan'; p.name='Existing routine';
          await RWDB.put('programs',p.id,p);
          await RWDB.put('kv','state',{...(await RWDB.get('kv','state')||window.__rw.state.S),activeProgramId:p.id});
        }""")
        await q.reload()
        await q.get_by_role("link",name="Import a training plan").click()
        raw=q.get_by_label("Plan CSV or spreadsheet rows")
        await q.get_by_role("button",name="Load example").click()
        example=await raw.input_value()
        async with q.expect_download() as downloaded:
            await q.get_by_role("button",name="Download CSV template").click()
        template=await downloaded.value
        assert template.suggested_filename=="beyondrep-training-plan-template.csv"
        template_bytes=(await template.path()).read_bytes()
        assert template_bytes==b"weeks,day,workout,exercise,sets,reps or time,rest seconds,load,notes\n"
        await expect(raw).to_have_value(example)
        await raw.fill("Date,Workout Name,Exercise Name\n2026-12-01,Lifting,Bench")
        await q.get_by_role("button",name="Review pasted plan").click()
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("History exports do not belong here")
        await raw.fill("")
        await q.locator("#pastedPlanFile").set_input_files({"name":"bad.csv","mimeType":"text/csv","buffer":bytes([0xff,0xff])})
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("could not be read as UTF-8")
        await expect(raw).to_have_value("")
        async with q.expect_file_chooser() as chosen:
            await q.get_by_role("button",name="Choose CSV or TSV").press("Enter")
        await (await chosen.value).set_files({"name":"import.tsv","mimeType":"text/tab-separated-values","buffer":example.replace("Easy pace","<b>literal note</b>").encode()})
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("File loaded on this device")
        await q.get_by_role("button",name="Review pasted plan").click()
        await expect(q.get_by_role("heading",name="Review the prescribed plan")).to_be_visible()
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("75 lb")
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("<b>literal note</b>")
        await expect(q.locator("#pastedPlanPreview b")).to_have_count(0)
        await q.evaluate("()=>window.dispatchEvent(new Event('offline'))")
        await expect(q.get_by_role("heading",name="Review the prescribed plan")).to_be_visible()
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("75 lb")
        previous=await q.evaluate("()=>RWDB.all('programs')")
        assert len(previous)==1 and previous[0][0]=="retained-existing-plan"
        await q.get_by_label("Plan name").fill("Imported prescription")
        await expect(q.get_by_role("button",name="Save as a new plan")).to_have_count(0)
        await q.get_by_role("button",name="Review pasted plan").click()
        inactive=lambda: q.evaluate("async()=>[window.__rw.state.S.activeProgramId,await RWDB.all('sessions'),await RWDB.get('kv','active')]")
        before=await inactive()
        # Race this one-shot add against a stale second tab with the identical reviewed rows.
        tab=await ctx.new_page()
        await tab.goto(BASE+"/#planimport")
        await tab.get_by_label("Plan name").fill("Imported prescription")
        await tab.get_by_label("Plan CSV or spreadsheet rows").fill(example.replace("Easy pace","<b>literal note</b>"))
        await tab.get_by_role("button",name="Review pasted plan").click()
        await asyncio.gather(q.get_by_role("button",name="Save as a new plan").click(),
                             tab.get_by_role("button",name="Save as a new plan").click())
        await expect(q.get_by_role("button",name="Activate Imported prescription").or_(
            q.get_by_text("An identical plan is already saved. Nothing was changed.",exact=True))).to_be_visible()
        await expect(tab.get_by_role("button",name="Activate Imported prescription").or_(
            tab.get_by_text("An identical plan is already saved. Nothing was changed.",exact=True))).to_be_visible()
        winners=[page for page in [q,tab] if page.url.endswith("#plan")]
        assert len(winners)==1
        if winners[0] is not q:
            await q.goto(BASE+"/#plan")
            await q.reload()
        await tab.close()
        await expect(q.get_by_role("button",name="Activate Imported prescription")).to_be_visible()
        assert await inactive()==before
        saved=await q.evaluate("()=>RWDB.all('programs')")
        assert len(saved)==2 and before[0]=="retained-existing-plan"
        imported=next(record for key,record in saved if key.startswith("pasted-plan-"))
        assert imported["blocks"][0]["weeks"]==[1,2]
        assert imported["blocks"][0]["days"][0]["items"][0]["load"]=="75 lb"
        assert next(record for key,record in saved if key=="retained-existing-plan")==previous[0][1]
        await q.get_by_role("link",name="Import a training plan").click()
        await q.get_by_label("Plan name").fill("Another name")
        await raw.fill(example.replace("Easy pace","<b>literal note</b>"))
        await q.get_by_role("button",name="Review pasted plan").click()
        await q.get_by_role("button",name="Save as a new plan").click()
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("An identical plan is already saved")
        assert await q.evaluate("()=>RWDB.all('programs')")==saved
        assert not any("/api/ai" in r for r in requests)
        assert not errors,errors
        await b.close()
    print("PASS Chromium: offline prescription import, escaped preview, explicit save, duplicate protection and no activation/history write")

if __name__=="__main__":
    asyncio.run(main())
