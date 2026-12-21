"""Pasted future plans are reviewed locally and saved only once, never activated or logged."""
import asyncio, os, io, zipfile, base64, re
from xml.sax.saxutils import escape
from playwright.async_api import async_playwright, expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

NS="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
DOC_REL="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG_REL="http://schemas.openxmlformats.org/package/2006/relationships"
CONTENT_NS="http://schemas.openxmlformats.org/package/2006/content-types"

def workbook(variant="plain"):
    book_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"
    headers=["weeks","day","workout","exercise","sets","reps or time","rest seconds","load","notes","warm-up minutes","cool-down minutes"]
    def cell(value,i,row):
        ref=f'{chr(65+i)}{row}'
        if row==2 and i==8:return f'<c r="{ref}" t="s"><v>0</v></c>'
        if row==2 and i==4:
            formula='<f>5+6</f>' if variant=="formula" else ''
            return f'<c r="{ref}">{formula}<v>{value}</v></c>'
        return f'<c r="{ref}" t="inlineStr"><is><t>{escape(str(value))}</t></is></c>'
    vals=["1-2","Tuesday","Upper","Barbell bench press",3,"8-10",90,"22 kg","","7","3"]
    r1=''.join(cell(v,i,1) for i,v in enumerate(headers))
    r2=''.join(cell(v,i,2) for i,v in enumerate(vals))
    files={
      '[Content_Types].xml':f'<Types xmlns="{CONTENT_NS}"><Override PartName="/xl/workbook.xml" ContentType="{book_type}"/></Types>',
      '_rels/.rels':f'<Relationships xmlns="{PKG_REL}"><Relationship Id="rId1" Type="{DOC_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      'xl/workbook.xml':f'<workbook xmlns="{NS}" xmlns:r="{DOC_REL}"><sheets><sheet name="Training Plan" sheetId="1" r:id="rId1"'+(' state="hidden"' if variant=="hidden sheet" else '')+'/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':f'<Relationships xmlns="{PKG_REL}"><Relationship Id="rId1" Type="{DOC_REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="{DOC_REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
      'xl/sharedStrings.xml':f'<sst xmlns="{NS}"><si><r><t>&lt;b&gt;</t></r><r><t>literal workbook note&lt;/b&gt;</t></r></si></sst>',
      'xl/worksheets/sheet1.xml':f'<worksheet xmlns="{NS}"><sheetData><row r="1">{r1}</row><row r="2"'+(' hidden="1"' if variant=="hidden row" else '')+f'>{r2}</row></sheetData></worksheet>',
    }
    if variant=="external":files['xl/_rels/workbook.xml.rels']=files['xl/_rels/workbook.xml.rels'].replace('Target="worksheets/sheet1.xml"','Target="https://example.invalid/sheet1.xml" TargetMode="External"')
    if variant=="oversized":files['xl/worksheets/sheet1.xml']+=' '*(2*1024*1024+1)
    m=io.BytesIO()
    with zipfile.ZipFile(m,'w',compression=zipfile.ZIP_DEFLATED) as z:
        for path,data in files.items(): z.writestr(path,data)
    return m.getvalue()

def training_pdf(variant="normal"):
    """Generate an ordinary text-layer PDF without another Python dependency."""
    x=[24,67,136,230,363,413,503,610,705]
    heading=["weeks","day","workout","exercise","sets","reps or time","rest seconds","load","notes"]
    rows=[] if variant=="no selectable text" else [
        (heading,480),
        (["1-2","Thursday","PDF Strength","Barbell bench press","3","6-8","90","90 lb","<b>literal PDF note</b>"],460),
        (["1-2","Saturday","Conditioning","Incline treadmill walk","1","16 min","0","","Easy effort"],440)
    ]
    if variant=="wrapped": rows.append((["","","","wrapped", "","","","",""],425))
    if variant=="bad header": heading[1]="date"
    def escaped(v):return v.replace("\\","\\\\").replace("(","\\(").replace(")","\\)")
    content="\n".join(f"BT /F1 9 Tf 1 0 0 1 {a} {y} Tm ({escaped(v)}) Tj ET" for row,y in rows for a,v in zip(x,row) if v).encode()
    objects=[
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 860 515] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Length {len(content)} >>\nstream\n".encode()+content+b"\nendstream",
    ]
    data=bytearray(b"%PDF-1.4\n");offsets=[]
    for n,obj in enumerate(objects,1):
        offsets.append(len(data));data.extend(f"{n} 0 obj\n".encode()+obj+b"\nendobj\n")
    start=len(data)
    data.extend(f"xref\n0 {len(offsets)+1}\n0000000000 65535 f \n".encode())
    for o in offsets:data.extend(f"{o:010d} 00000 n \n".encode())
    data.extend(f"trailer\n<< /Size {len(offsets)+1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode())
    return bytes(data)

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
        raw=q.get_by_label("Plan text or spreadsheet rows")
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
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("History exports do not belong here")
        await raw.fill("")
        await q.locator("#pastedPlanFile").set_input_files({"name":"bad.csv","mimeType":"text/csv","buffer":bytes([0xff,0xff])})
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("could not be read as UTF-8")
        await expect(raw).to_have_value("")
        async with q.expect_file_chooser() as chosen:
            await q.get_by_role("button",name="Choose a plan file").press("Enter")
        await (await chosen.value).set_files({"name":"import.tsv","mimeType":"text/tab-separated-values","buffer":example.replace("Easy pace","<b>literal note</b>").encode()})
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("File loaded on this device")
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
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
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        inactive=lambda: q.evaluate("async()=>[window.__rw.state.S.activeProgramId,await RWDB.all('sessions'),await RWDB.get('kv','active')]")
        before=await inactive()
        # Race this one-shot add against a stale second tab with the identical reviewed rows.
        tab=await ctx.new_page()
        await tab.goto(BASE+"/#planimport")
        await tab.get_by_label("Plan name").fill("Imported prescription")
        await tab.get_by_label("Plan text or spreadsheet rows").fill(example.replace("Easy pace","<b>literal note</b>"))
        await tab.get_by_role("button",name="Review & import plan",exact=True).click()
        await asyncio.gather(q.get_by_role("button",name="Save as a new plan").click(),
                             tab.get_by_role("button",name="Save as a new plan").click())
        await expect(q.get_by_role("button",name="Activate Imported prescription").or_(
            q.locator("#pastedPlanStatusTop").filter(has_text="An identical plan is already saved. Nothing was changed."))).to_be_visible()
        await expect(tab.get_by_role("button",name="Activate Imported prescription").or_(
            tab.locator("#pastedPlanStatusTop").filter(has_text="An identical plan is already saved. Nothing was changed."))).to_be_visible()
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
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        await q.get_by_role("button",name="Save as a new plan").click()
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("An identical plan is already saved")
        assert await q.evaluate("()=>RWDB.all('programs')")==saved
        # The extended template is optional and round-trips scheduled minutes without logging them.
        await q.get_by_text("Optional warm-up and cool-down targets",exact=True).click()
        async with q.expect_download() as downloaded_targets:
            await q.get_by_role("button",name="Download CSV with timer targets").click()
        extended=await downloaded_targets.value
        assert extended.suggested_filename=="beyondrep-training-plan-with-timer-targets.csv"
        column_text=(await extended.path()).read_text()
        assert column_text.strip().endswith(",warm-up minutes,cool-down minutes")
        rows=[
            '1-2,Monday,Strength,Barbell bench press,3,8-10,90,,,6,',
            '1-2,Monday,Strength,Incline treadmill walk,1,20 min,0,,,,4',
        ]
        await raw.fill(column_text+rows[0]+"\n"+rows[1].replace(",,,,4",",,,8,4"))
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("only one warm-up")
        await expect(q.get_by_role("button",name="Save as a new plan")).to_have_count(0)
        await raw.fill("")
        await q.locator("#pastedPlanFile").set_input_files({"name":"timer-targets.csv","mimeType":"text/csv","buffer":(column_text+"\n".join(rows)).encode()})
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("File loaded on this device")
        await q.get_by_label("Plan name").fill("Targets prescription")
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("Warm-up target: 6 min (optional)")
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("Cool-down target: 4 min (optional)")
        assert await q.evaluate("()=>RWDB.all('programs')")==saved
        await q.get_by_role("button",name="Save as a new plan").click()
        await expect(q.get_by_role("button",name="Activate Targets prescription")).to_be_visible()
        assert await inactive()==before
        with_targets=await q.evaluate("()=>RWDB.all('programs')")
        target_day=next(record for key,record in with_targets if record["name"]=="Targets prescription")["blocks"][0]["days"][0]
        assert target_day["phaseTargets"]=={"version":1,"warmup":6,"cooldown":4}
        assert "phases" not in target_day and len(target_day["items"])==2
        await q.get_by_role("link",name="Import a training plan").click()
        await q.get_by_label("Plan name").fill("Workbook prescription")
        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        await q.evaluate("()=>{File.prototype.arrayBuffer=async()=>{throw new DOMException('Local file blocked','NotReadableError')};}")
        await q.locator("#pastedPlanFile").set_input_files({"name":"training.xlsx","mimeType":content_type,"buffer":workbook()})
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("pasting its rows")
        await expect(raw).to_have_value("")
        await q.evaluate("()=>{delete File.prototype.arrayBuffer;}")
        for variant,error in [("hidden row","Unhide all"),("hidden sheet","no visible worksheets"),("external","Remove external workbook links"),("oversized","format is unsupported")]:
            await q.locator("#pastedPlanFile").set_input_files({"name":"training.xlsx","mimeType":content_type,"buffer":workbook(variant)})
            await expect(q.locator("#pastedPlanStatus")).to_contain_text(error)
            await expect(raw).to_have_value("")
            await expect(q.get_by_role("button",name="Save as a new plan")).to_have_count(0)
        await q.locator("#pastedPlanFile").set_input_files({"name":"training.xlsx","mimeType":content_type,"buffer":workbook("formula")})
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("Loaded 1 worksheet(s)")
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("3 × 8-10")
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("Warm-up target: 7 min (optional)")
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("22 kg")
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("<b>literal workbook note</b>")
        await expect(q.locator("#pastedPlanPreview b")).to_have_count(0)
        assert await q.evaluate("()=>RWDB.all('programs')")==with_targets
        await q.get_by_label("Plan name").fill("Renamed workbook prescription")
        await expect(q.get_by_role("button",name="Save as a new plan")).to_have_count(0)
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("Renamed workbook prescription")
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("22 kg")
        await q.get_by_role("button",name="Save as a new plan").click()
        await expect(q.get_by_role("button",name="Activate Renamed workbook prescription")).to_be_visible()
        assert await inactive()==before
        await q.get_by_role("link",name="Import a training plan").click()
        await q.locator("#pastedPlanFile").set_input_files({"name":"training.pdf","mimeType":"application/pdf","buffer":training_pdf()})
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("The PDF reader needs its first download")
        await expect(raw).to_have_value("")
        await ctx.set_offline(False)
        await q.get_by_text("PDF import requirements",exact=True).click()
        await q.get_by_role("button",name="Prepare PDF reader for offline use").click()
        await expect(q.locator("#pastedPlanPdfStatus")).to_contain_text("PDF reader ready for offline use",timeout=15000)
        await ctx.set_offline(True)
        await q.reload()
        await q.get_by_label("Plan name").fill("Offline PDF prescription")
        for variant in ["no selectable text","bad header","wrapped"]:
            await q.locator("#pastedPlanFile").set_input_files({"name":"sample.pdf","mimeType":"application/pdf","buffer":training_pdf(variant)})
            await expect(q.locator("#pastedPlanStatus")).to_contain_text("Use a selectable PDF" if variant!="wrapped" else "missing or wrapped",timeout=17000)
            await expect(raw).to_have_value("")
        await q.locator("#pastedPlanFile").set_input_files({"name":"training.pdf","mimeType":"application/pdf","buffer":training_pdf()})
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("File loaded on this device",timeout=17000)
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("Thursday · PDF Strength")
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("<b>literal PDF note</b>")
        await expect(q.locator("#pastedPlanPreview b")).to_have_count(0)
        await q.get_by_role("button",name="Save as a new plan").click()
        await expect(q.get_by_role("button",name="Activate Offline PDF prescription")).to_be_visible()
        pdf_saved=await q.evaluate("()=>RWDB.all('programs')")
        await q.get_by_role("link",name="Import a training plan").click()
        await q.get_by_label("Plan name").fill("Duplicate PDF")
        await q.locator("#pastedPlanFile").set_input_files({"name":"training.pdf","mimeType":"application/pdf","buffer":training_pdf()})
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("File loaded on this device",timeout=17000)
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        await q.get_by_role("button",name="Save as a new plan").click()
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("An identical plan is already saved")
        assert await q.evaluate("()=>RWDB.all('programs')")==pdf_saved
        assert await inactive()==before
        await raw.fill("")
        await q.get_by_text("Paste or type a written plan",exact=True).click()
        await q.get_by_role("button",name="Load text plan example").click()
        written=await raw.input_value()
        assert written.startswith("BeyondRep training plan")
        await q.get_by_label("Plan name").fill("Written prescription")
        await raw.fill(written.replace("rest 90 s","unspecified rest"))
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("Line 5")
        await expect(q.get_by_role("button",name="Save as a new plan")).to_have_count(0)
        await raw.fill("")
        await q.locator("#pastedPlanFile").set_input_files({"name":"my-plan.txt","mimeType":"text/plain","buffer":written.encode()})
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("File loaded on this device")
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("Monday · Upper")
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("Warm-up target: 6 min")
        await q.get_by_role("button",name="Save as a new plan").click()
        await expect(q.get_by_role("button",name="Activate Written prescription")).to_be_visible()
        saved_after_text=await q.evaluate("()=>RWDB.all('programs')")
        await q.get_by_role("link",name="Import a training plan").click()
        await q.get_by_label("Plan name").fill("Dictated example")
        dictated=written.replace("Weeks 1-2","Weeks 1 to 2").replace(
            "- Barbell bench press | 3 sets | 8-10 reps | rest 90 s | 75 lb | Keep two reps in reserve",
            "Barbell bench press: 3 sets of 8 to 10 reps, rest 90 seconds, load 75 lb, note Keep two reps in reserve")
        await raw.fill(dictated)
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("75 lb")
        await q.get_by_role("button",name="Save as a new plan").click()
        await expect(q.locator("#pastedPlanStatus")).to_contain_text("An identical plan is already saved")
        assert await q.evaluate("()=>RWDB.all('programs')")==saved_after_text
        assert not any("/vendor/plan-ocr-7.0.0/" in r for r in requests)
        image=q.locator("#pastedPlanImageHost")
        assert await image.get_by_role("button",name="Prepare picture reader").is_hidden()
        await q.get_by_text("Read a training plan screenshot",exact=True).click()
        await image.locator("#planImageFile").set_input_files({"name":"broken.png","mimeType":"image/png","buffer":b"not a picture"})
        await expect(image.locator("#planImageStatus")).to_contain_text("standard PNG or JPEG")
        await ctx.set_offline(False)
        await image.get_by_role("button",name="Prepare picture reader").click()
        await expect(image.locator("#planImageStatus")).to_contain_text("ready for offline use",timeout=20000)
        await ctx.set_offline(True)
        await q.reload()
        await q.get_by_text("Read a training plan screenshot",exact=True).click()
        src=await q.evaluate("""()=>{
          const c=document.createElement('canvas');c.width=1350;c.height=390;
          const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,c.width,c.height);
          g.fillStyle='#111';g.font='34px sans-serif';
          ['BeyondRep training plan','Weeks 1 to 2','Monday: Strength',
           'Barbell bench press: 3 sets of 8 to 10 reps, rest 90 seconds'
          ].forEach((line,i)=>g.fillText(line,30,55+i*72));
          return c.toDataURL('image/png').split(',')[1];
        }""")
        await image.locator("#planImageFile").set_input_files({"name":"plan-screenshot.png","mimeType":"image/png","buffer":base64.b64decode(src)})
        await expect(image.locator("#planImageStatus")).to_contain_text("Check the extracted text",timeout=22000)
        frame=image.locator("#planImageFrame")
        await image.get_by_role("button",name="Zoom screenshot").click()
        await expect(image.get_by_role("button",name="Fit screenshot")).to_have_attribute("aria-pressed","true")
        assert await frame.evaluate("e=>e.scrollWidth>e.clientWidth")
        await image.get_by_role("button",name="Fit screenshot").click()
        await expect(image.get_by_role("button",name="Zoom screenshot")).to_have_attribute("aria-pressed","false")

        await expect(image.get_by_label("Text read from the picture")).to_have_value(re.compile("Barbell bench press: 3 sets of 8 to 10 reps, rest 90 seconds"))
        use=image.get_by_role("button",name="Use checked text")
        check=image.get_by_label("I checked the exercises, sets, reps, rest and units against the picture")
        await expect(use).to_be_disabled()
        await check.check()
        await image.get_by_label("Text read from the picture").press("End")
        await image.get_by_label("Text read from the picture").press("Space")
        await expect(use).to_be_disabled()
        await check.check()
        await raw.fill("Keep my draft")
        await use.click()
        await expect(image.locator("#planImageStatus")).to_contain_text("Clear the current plan text")
        await expect(raw).to_have_value("Keep my draft")
        assert await q.evaluate("()=>RWDB.all('programs')")==saved_after_text
        await raw.fill("")
        await use.click()
        await expect(image.locator("#planImageStatus")).to_contain_text("Text copied to the unsaved plan")
        await q.get_by_label("Plan name").fill("Screenshot plan review")
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        await expect(q.locator("#pastedPlanPreview")).to_contain_text("3 × 8-10 · rest 90s")
        await raw.fill("")
        lift=q.locator("#pastedLiftosaurHost")
        await q.get_by_text("Import a Liftosaur text export",exact=True).click()
        sample=("======= Exported strength =======\n# Week 1\n## Day One\n"
                "Bench Press / 3x8-10 75lb / 90s\n## Day Two\n"
                "Barbell bench press / 3x6 45kg 105s\n"
                "======= Unsupported example =======\n# Week 1\n## Day One\n"
                "Bench Press / 3x8 / progress: lp(5lb)")
        await lift.locator("#liftFile").set_input_files({"name":"liftosaur_all_programs.txt","mimeType":"text/plain","buffer":sample.encode()})
        program=lift.get_by_label("Liftosaur program")
        await program.select_option(label="Unsupported example")
        await expect(lift.locator("#liftStatus")).to_contain_text("Progression scripts")
        use_plan=lift.get_by_role("button",name="Use this plan text")
        await expect(use_plan).to_be_disabled()
        await program.select_option(label="Exported strength")
        await lift.get_by_label("Day One weekday").select_option("Tuesday")
        await expect(use_plan).to_be_disabled()
        await lift.get_by_label("Day Two weekday").select_option("Tuesday")
        await use_plan.click()
        await expect(lift.locator("#liftStatus")).to_contain_text("different weekday")
        await lift.get_by_label("Day Two weekday").select_option("Friday")
        await use_plan.click()
        await expect(lift.locator("#liftStatus")).to_contain_text("Copied to the unsaved plan")
        await q.get_by_role("button",name="Review & import plan",exact=True).click()
        for label in ("Tuesday · Day One","Friday · Day Two","75 lb","45 kg"):
            await expect(q.locator("#pastedPlanPreview")).to_contain_text(label)

        assert await q.evaluate("()=>RWDB.all('programs')")==saved_after_text


        assert await inactive()==before
        await q.get_by_role("link",name="Back to saved plans").click()
        await q.get_by_role("button",name="Share Offline PDF prescription").click()
        dialog=q.locator("#sheet")
        await expect(dialog).to_contain_text("not weights, notes or workout history")
        async with q.expect_download() as shared:
            await dialog.get_by_role("button",name="Download importable plan CSV").click()
        file=await shared.value
        copy=(await file.path()).read_text()
        assert file.suggested_filename=="beyondrep-shared-plan.csv"
        assert "PDF Strength" in copy and "Thursday" in copy and "Incline treadmill walk" in copy
        assert "90 lb" not in copy and "literal PDF note" not in copy
        assert await q.evaluate("()=>RWDB.all('programs')")==saved_after_text
        assert await inactive()==before
        assert not any("/api/ai" in r for r in requests)

        # Same cached picture reader, but explicit local workout history and no provider.
        await dialog.get_by_role('button',name='Close',exact=True).click()
        await q.goto(BASE+"/#connect")
        await q.get_by_role("button",name="Add past workout").click()
        history=q.get_by_role("dialog",name="Add past workout")
        await history.get_by_text("Read a workout screenshot on this device",exact=True).click()
        local=history.locator("#historyImageHost")
        image_bytes=await q.evaluate("""()=>{
          const c=document.createElement('canvas');c.width=1050;c.height=370;
          const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,c.width,c.height);
          g.fillStyle='#111';g.font='36px sans-serif';
          ['Workout: Evening Bench','Date: 2025-12-01 17:30',
           'Exercise: Barbell bench press','Set 1: 135 lb x 8','Set 2: 145 lb x 6'
          ].forEach((line,i)=>g.fillText(line,35,52+i*61));
          return c.toDataURL('image/png').split(',')[1];
        }""")
        await local.locator("#historyImageFile").set_input_files({"name":"history-fixture.png","mimeType":"image/png","buffer":base64.b64decode(image_bytes)})
        await expect(local.locator("#historyImageStatus")).to_contain_text("Check the extracted text",timeout=22000)
        text=local.get_by_label("Text read from the picture")
        await expect(text).to_have_value(re.compile("Workout: Evening Bench",re.I))
        # On-device text reading can render "lb" as "Ib" depending on the system font; the person checks and edits
        # the text below before anything is used, so accept either here.
        await expect(text).to_have_value(re.compile("135 [lI]b x 8",re.I))
        before_history=await q.evaluate("()=>RWDB.all('sessions')")
        accept=local.get_by_role("button",name="Use checked text")
        checked=local.get_by_label("I checked the workout date, exercises, sets, weights and units against the picture")
        await expect(accept).to_be_disabled()
        await text.fill("Workout: Evening Bench\nDate: 2025-12-01 17:30\nExercise: Barbell bench press\nSet 1: 135 x 8")
        await checked.check()
        await accept.click()
        await expect(local.locator("#historyImageStatus")).to_contain_text("Line 4 is unclear")
        assert await q.evaluate("()=>RWDB.all('sessions')")==before_history
        await text.fill("Workout: Evening Bench\nDate: 2025-12-01 17:30\nExercise: Barbell bench press\nSet 1: 135 lb x 8\nSet 2: 145 lb x 6")
        await expect(accept).to_be_disabled()
        await checked.check()
        await accept.click()
        await expect(history.get_by_label("Actual workout date")).to_have_value("2025-12-01")
        await expect(history.get_by_text("Barbell bench press · 2 sets")).to_be_visible()
        assert await q.evaluate("()=>RWDB.all('sessions')")==before_history
        await history.get_by_role("button",name="Save selected workouts").click()
        await expect(q.locator(".toast")).to_contain_text("Saved 1 workout")
        sessions=await q.evaluate("()=>RWDB.all('sessions')")
        saved=next(value for _,value in sessions if value["name"]=="Evening Bench")
        assert saved["setCount"]==2 and saved["volumeLb"]==1950, saved
        assert not any("/api/ai" in r for r in requests)
        assert not errors,errors
        await b.close()
    print("PASS Chromium: offline CSV, TSV, XLSX, selectable PDF, written prescriptions, reviewed screenshots and timer-target import, escaped preview, explicit save, duplicate protection and checked offline screenshot history")

if __name__=="__main__":
    asyncio.run(main())
