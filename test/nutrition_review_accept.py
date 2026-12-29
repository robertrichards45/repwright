"""Actual app: optional nutrition review, explicit completeness, read-only results, age gate."""
import asyncio,base64,os,re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from playwright.async_api import async_playwright,expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
async def select_primary_meal_photo(page, photo):
    # Repeated selections must acquire a fresh lease; direct injection into
    # an input already used by the chooser is intentionally ignored.
    async with page.expect_file_chooser() as primary:
        await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Choose meal photo",exact=True).click()
    await (await primary.value).set_files(photo)

async def install_meal_camera(page):
    await page.evaluate("""() => {
      window.mealCameraTrack = null;
      navigator.mediaDevices.getUserMedia = async () => {
        const canvas=document.createElement("canvas");
        canvas.width=200; canvas.height=140;
        const context=canvas.getContext("2d");
        const draw=()=>{context.fillStyle="#19bc38"; context.fillRect(0,0,200,140);};
        draw();
        const stream=canvas.captureStream(20), track=stream.getVideoTracks()[0];
        window.mealCameraTrack=track;
        const timer=setInterval(()=>{if(track.readyState==="ended")clearInterval(timer);else draw();},50);
        return stream;
      };
    }""")

async def capture_meal(page):
    await page.get_by_role("button",name="Take meal photo",exact=True).click()
    await expect(page.get_by_role("dialog",name="Meal camera")).to_be_visible()
    await page.get_by_role("button",name="Capture photo",exact=True).click()
    await expect(page.get_by_role("dialog",name="Meal camera")).to_have_count(0)
    assert await page.evaluate("() => mealCameraTrack.readyState") == "ended"


async def camera_fallback_picker(browser, mode):
    """The camera can hand off to the right photo picker without a paid request or diary write."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    outside=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            outside.append(r.request.url)
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False})
        return await r.continue_()
    await ctx.route("**/*",route)
    page=await ctx.new_page()
    await page.goto(BASE+"/#fuel")
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); choose=page.get_by_role("button",name="Choose meal photo",exact=True)
    await choose.wait_for()
    before=await page.evaluate("()=>RWDB.all('meals')")
    await page.evaluate("""mode=>{
      if(mode==='missing') navigator.mediaDevices.getUserMedia=undefined;
      else navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Denied','NotAllowedError');};
    }""",mode)
    await page.get_by_role("button",name="Take meal photo",exact=True).click()
    dialog=page.get_by_role("dialog",name="Meal camera")
    await expect(dialog.get_by_role("status")).to_have_text("Camera unavailable. Choose an existing photo instead.")
    await expect(dialog.get_by_role("button",name="Capture photo",exact=True)).to_be_disabled()
    async with page.expect_file_chooser() as fallback:
        await dialog.get_by_role("button",name="Choose existing photo",exact=True).click()
    await expect(dialog).to_have_count(0)
    picker=await fallback.value
    assert await picker.element.get_attribute("id")=="mealPhoto"
    photo=str(Path(__file__).with_name("fixtures")/"synthetic-nutrition-barcode.png")
    await picker.set_files(photo)
    preview=page.get_by_role("region",name="Food estimate").get_by_role("img",name="Selected meal photo preview")
    await expect(preview).to_be_visible()
    assert await page.evaluate("()=>RWDB.all('meals')")==before
    assert not outside,outside
    await ctx.close()
    print("PASS meal camera fallback",mode)


async def picker_survives_same_day_refresh(browser):
    """A genuine photo-picker return survives a benign detached DOM input."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    hold=False; waiting=asyncio.Event(); release=asyncio.Event(); posts=[]; errors=[]
    async def route(r):
        url=r.request.url.split("?")[0]
        if not url.startswith(BASE+"/"): return await r.abort()
        if url.endswith("/api/health"):
            if hold and not waiting.is_set():
                waiting.set()
                await release.wait()
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        if r.request.method!="GET":
            posts.append(url)
            return await r.abort()
        await r.continue_()
    await ctx.route("**/*",route)
    page=await ctx.new_page()
    page.on("pageerror",lambda err:errors.append(str(err)))
    await page.goto(BASE+"/#fuel")
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); choose=page.get_by_role("button",name="Choose meal photo",exact=True)
    await choose.wait_for()
    day=await page.evaluate("""async()=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S,d=new Date();
      s.settings.nutritionOn=true;await RWDB.put('kv','state',s);
      const day=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
      await RWDB.put('meals',day,[{id:'untouched-meal',name:'Existing lunch',cal:100}]);
      return day;
    }""")
    read=lambda:page.evaluate("d=>RWDB.get('meals',d)",day)
    before=await read()
    photo=str(Path(__file__).with_name("fixtures")/"synthetic-nutrition-barcode.png")
    hold=True
    await page.evaluate("()=>window.dispatchEvent(new Event('online'))")
    await asyncio.wait_for(waiting.wait(),timeout=6)
    try:
        async with page.expect_file_chooser() as choosing:
            await choose.click()
        picker=await choosing.value
        original=picker.element
        assert await original.evaluate('input=>input.isConnected&&input.id==="mealPhoto"')
    finally:
        hold=False
        release.set()
    await page.wait_for_function('input=>!input.isConnected&&!!document.getElementById("mealPhoto")',arg=original)
    await picker.set_files(photo)
    draft=page.get_by_role("region",name="Food estimate")
    await expect(draft.get_by_role("img",name="Selected meal photo preview")).to_be_visible()
    assert not posts and not errors and await read()==before,(posts,errors)
    await draft.get_by_role("button",name="Discard estimate").click()
    await expect(draft).to_have_count(0)

    async def open_picker():
        async with page.expect_file_chooser() as chosen:
            await choose.click()
        return await chosen.value
    # An older chooser from this very control cannot consume the newer
    # chooser's authority; the latter still previews on the original day.
    older=await open_picker()
    newer=await open_picker()
    assert await older.element.evaluate("el=>!el.isConnected")
    await older.set_files(photo)
    await expect(draft).to_have_count(0)
    await newer.set_files(photo)
    await expect(draft.get_by_role("img",name="Selected meal photo preview")).to_be_visible()
    await draft.get_by_role("button",name="Discard estimate").click()
    await expect(draft).to_have_count(0)
    left=await open_picker()
    await page.get_by_role("link",name="Today",exact=True).click()
    await page.goto(BASE+"/#fuel")
    await choose.wait_for()
    await left.set_files(photo)
    await expect(draft).to_have_count(0)
    assert not posts and not errors and await read()==before,(posts,errors)
    await ctx.close()


async def photo_review_item_controls(browser):
    """One synthetic photo estimate; edits and removals stay local until Save."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    estimates=[]
    unexpected=[]
    async def route(r):
        url=r.request.url.split("?")[0]
        if not url.startswith(BASE+"/"):
            return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        if url.endswith("/api/ai"):
            estimates.append(r.request.post_data_json)
            return await r.fulfill(json={"json":{"items":[
                {"name":"Fixture sandwich","portion":"half","cal":190,"protein":None,"carbs":20,"fat":4},
                {"name":"False extra soup","portion":"one bowl","cal":140,"protein":4,"carbs":8,"fat":2}],
                "notes":"Synthetic multi-item estimate."}})
        if r.request.method!="GET":
            unexpected.append(url)
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda err:errors.append(str(err)))
    await page.goto(BASE+"/#fuel")
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Choose meal photo",exact=True).wait_for()
    day=await page.evaluate("""async()=>{
      const st=(await RWDB.get('kv','state'))??window.__rw.state.S;
      Object.assign(st.settings,{nutritionOn:true,aiConsent:true,aiConsentProvider:'openai'});
      st.profile.age=30;
      await RWDB.put('kv','state',st);
      const d=new Date(), date=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
      await RWDB.put('meals',date,[{id:'existing',name:'Existing diary entry',src:'manual',cal:100,protein:0}]);
      return date;
    }""")
    await page.reload()
    saved=lambda:page.evaluate("day=>RWDB.get('meals',day)",day)
    before=await saved()
    selected=str(Path(__file__).with_name("fixtures")/"synthetic-nutrition-barcode.png")
    async with page.expect_file_chooser() as chosen:
        await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Choose meal photo",exact=True).click()
    await (await chosen.value).set_files(selected)
    draft=page.get_by_role("region",name="Food estimate")
    preview=draft.get_by_role("img",name="Selected meal photo preview")
    await expect(preview).to_be_visible()
    original=await preview.get_attribute("src")
    details=draft.get_by_label("Portion or ingredients (optional)")
    await details.fill("Only half of this sandwich")
    async with page.expect_file_chooser() as reselected:
        await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Choose meal photo",exact=True).click()
    await (await reselected.value).set_files(selected)
    await expect(draft.get_by_role("status")).to_contain_text("That photo is already selected. Your preview is unchanged.")
    await expect(preview).to_have_attribute("src",original)
    await expect(details).to_have_value("Only half of this sandwich")
    assert not estimates and await saved()==before
    await draft.get_by_role("button",name="Estimate this photo",exact=True).click()
    await expect(draft.get_by_role("button",name="Save 2 items",exact=True)).to_be_visible()
    assert len(estimates)==1 and "Only half of this sandwich" in estimates[0]["prompt"]
    assert len(estimates[0]["images"])==1 and await saved()==before
    names=draft.get_by_label("Food & portion")
    calories=draft.get_by_label("Calories",exact=True)
    await names.first.fill("Edited sandwich (half)")
    await calories.first.fill("215")
    false_name=await names.nth(1).input_value()
    assert "False extra soup" in false_name
    await expect(draft.get_by_role("button",name=f"Remove {false_name} from estimate",exact=True)).to_be_visible()
    remove=draft.locator("[data-remove-pf]")
    undo=draft.get_by_role("button",name="Undo last removal",exact=True)
    await remove.nth(1).click()
    await expect(names).to_have_count(1)
    await expect(names.first).to_have_value("Edited sandwich (half)")
    await expect(calories.first).to_have_value("215")
    await expect(draft.get_by_role("button",name="Save 1 item",exact=True)).to_be_enabled()
    assert len(estimates)==1 and await saved()==before

    # Reselecting the exact source through Retake must not discard
    # edited rows or the ability to put the removed item back.
    async with page.expect_file_chooser() as retake:
        await draft.get_by_role("button",name="Choose replacement photo",exact=True).click()
    await (await retake.value).set_files(selected)
    await expect(draft.get_by_role("status")).to_contain_text("That photo is already selected. Your reviewed edits are unchanged.")
    await expect(names).to_have_count(1)
    await expect(names.first).to_have_value("Edited sandwich (half)")
    await expect(calories.first).to_have_value("215")
    await expect(undo).to_be_enabled()
    assert len(estimates)==1 and await saved()==before

    await undo.click()
    await expect(names).to_have_count(2)
    await expect(names.first).to_have_value("Edited sandwich (half)")
    await expect(calories.first).to_have_value("215")
    assert "False extra soup" in await names.nth(1).input_value()
    await remove.nth(1).click()
    await remove.first.click()
    await expect(names).to_have_count(0)
    await expect(draft).to_contain_text("No items left to save. Undo the removal or discard this estimate.")
    await expect(draft.locator('[data-act="addPending"]:enabled')).to_have_count(0)
    assert len(estimates)==1 and await saved()==before

    await undo.click()
    await expect(names).to_have_count(1)
    await expect(names.first).to_have_value("Edited sandwich (half)")
    await expect(calories.first).to_have_value("215")
    assert len(estimates)==1 and await saved()==before
    await draft.get_by_role("button",name="Save 1 item",exact=True).click()
    await expect(draft).to_have_count(0)
    after=await saved()
    assert after[:-1]==before and len(after)==len(before)+1
    assert after[-1]["name"]=="Edited sandwich (half)" and after[-1]["cal"]==215
    assert after[-1]["carbs"]==20 and after[-1]["fat"]==4 and "protein" not in after[-1]
    assert len(estimates)==1 and not unexpected and not errors,(unexpected,errors)
    await ctx.close()

async def photo_review_extra_views(browser):
    """Distinct views of one meal stay on-device until one explicit estimate."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    asks=[]
    unexpected=[]
    async def route(r):
        url=r.request.url.split("?")[0]
        if not url.startswith(BASE+"/"):
            return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        if url.endswith("/api/ai"):
            asks.append(r.request.post_data_json)
            return await r.fulfill(json={"json":{"items":[{"name":"Single reviewed meal","portion":"one","cal":350}]}})
        if r.request.method!="GET":
            unexpected.append(url)
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda err:errors.append(str(err)))
    await page.goto(BASE+"/#fuel")
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Choose meal photo",exact=True).wait_for()
    await page.evaluate("""async()=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
      Object.assign(s.settings,{nutritionOn:true,aiConsent:false,aiConsentProvider:'openai'});
      s.profile.age=30;
      await RWDB.put('kv','state',s);
    }""")
    # Wait for the final boot render and use the real chooser lease so an
    # earlier transient input cannot receive this file during a redraw.
    await page.add_init_script("addEventListener('br-app-ready', () => { window.mealViewsReady = true; }, {once:true})")
    await page.reload()
    await page.wait_for_function("()=>window.mealViewsReady === true")

    async def view(name,color):
        uri=await page.evaluate("""color=>{
          const canvas=document.createElement('canvas');canvas.width=1800;canvas.height=1200;
          const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,1800,1200);
          ctx.fillStyle='white';ctx.fillRect(720,540,360,120);
          return canvas.toDataURL('image/png');
        }""",color)
        return {"name":name,"mimeType":"image/png","buffer":base64.b64decode(uri.split(",",1)[1])}

    red=await view("front.png","#c82828")
    blue=await view("side.png","#283cbe")
    green=await view("top.png","#26a345")
    amber=await view("plate.png","#f2a51d")
    draft=page.get_by_role("region",name="Food estimate")
    add_view=draft.get_by_role("button",name="Choose another meal photo",exact=True)
    previews=draft.get_by_role("img")
    details=draft.get_by_label("Portion or ingredients (optional)")
    meals=lambda:page.evaluate("()=>RWDB.all('meals')")
    before=await meals()

    # Chromium resizes and compares the real image off the main thread.
    # The shared runner can be busy with other browser suites.
    async def add(photo):
        async with page.expect_file_chooser() as chooser:
            await add_view.click()
        await (await chooser.value).set_files(photo)

    await select_primary_meal_photo(page, red)
    await expect(previews).to_have_count(1, timeout=15000)
    await details.fill("One meal, half the rice")
    await add({**red,"name":"same-bytes-rename.png"})
    await expect(draft.get_by_role("status")).to_contain_text("That photo is already selected. Your preview is unchanged.")
    await expect(previews).to_have_count(1, timeout=15000)
    await add(blue)
    await expect(previews).to_have_count(2, timeout=15000)
    await add(green)
    await expect(previews).to_have_count(3, timeout=15000)
    await expect(draft).to_contain_text("Up to three views of one meal. Remove a view to replace it.")
    await expect(draft.get_by_role("button",name="Replace all meal views",exact=True)).to_be_visible()
    await expect(add_view).to_have_count(0)
    await draft.get_by_role("button",name="Remove meal photo view 2",exact=True).click()
    await expect(previews).to_have_count(2, timeout=15000)
    await add(amber)
    await expect(previews).to_have_count(3, timeout=15000)
    await expect(details).to_have_value("One meal, half the rice")
    assert not asks and await meals()==before

    await draft.get_by_role("button",name="Estimate these meal views",exact=True).click()
    consent=page.get_by_role("dialog",name="Use AI for meal photo estimates?")
    await expect(consent).to_be_visible()
    assert not asks
    await consent.get_by_role("button",name=re.compile(r"^(?:Allow|Continue|Use AI)",re.I)).click()
    await expect(draft.get_by_role("button",name="Save 1 item",exact=True)).to_be_visible()
    assert len(asks)==1 and asks[0]["task"]=="json" and len(asks[0]["images"])==1
    assert "One meal, half the rice" in asks[0]["prompt"]
    assert "different views of the same meal" in asks[0]["prompt"]
    assert "Count each food and portion once." in asks[0]["prompt"]
    metrics=await page.evaluate("""async base64=>{
      const image=new Image();image.src='data:image/jpeg;base64,'+base64;await image.decode();
      const cv=document.createElement('canvas');cv.width=image.naturalWidth;cv.height=image.naturalHeight;
      const ctx=cv.getContext('2d');ctx.drawImage(image,0,0);
      const seen={red:false,green:false,amber:false,blue:false};
      const pixels=ctx.getImageData(0,0,cv.width,cv.height).data;
      for(let y=10;y<cv.height;y+=17)for(let x=10;x<cv.width;x+=17){
        const i=(y*cv.width+x)*4,r=pixels[i],g=pixels[i+1],b=pixels[i+2];
        if(r>160&&g<85&&b<80)seen.red=true;
        if(g>130&&r<85&&b<100)seen.green=true;
        if(r>175&&g>120&&b<65)seen.amber=true;
        if(b>140&&r<75&&g<110)seen.blue=true;
      }
      return {width:cv.width,height:cv.height,...seen};
    }""",asks[0]["images"][0])
    assert metrics["width"]==metrics["height"]==1024,metrics
    assert all(metrics[key] for key in ("red","green","amber")) and not metrics["blue"],metrics
    assert await meals()==before
    await draft.get_by_role("button",name="Discard estimate",exact=True).click()
    await expect(draft).to_have_count(0)

    await select_primary_meal_photo(page, red)
    await expect(previews).to_have_count(1)
    first_preview=await previews.first.get_attribute("src")
    async with page.expect_file_chooser() as old_extra_picker:
        await add_view.click()
    # Another explicit photo selection can replace the base on the same day.
    # The still-open earlier extra-view picker belongs only to the old base.
    await select_primary_meal_photo(page, amber)
    await expect(previews).to_have_count(1)
    await expect(previews.first).not_to_have_attribute("src",first_preview)
    new_preview=await previews.first.get_attribute("src")
    await (await old_extra_picker.value).set_files(blue)
    await expect(page.get_by_role("status").filter(has_text="The meal views changed. Choose the photo again.")).to_be_visible()
    await expect(previews).to_have_count(1)
    await expect(previews.first).to_have_attribute("src",new_preview)
    assert len(asks)==1 and await meals()==before

    # A newer Retake supersedes an older Add even before either file
    # changes the draft. Only the newer chooser may supply the preview.
    await details.fill("Keep this portion detail")
    async with page.expect_file_chooser() as opened_old:
        await add_view.click()
    old_append=await opened_old.value
    await install_meal_camera(page)
    await draft.get_by_role("button",name="Retake meal photo",exact=True).click()
    await expect(page.get_by_role("dialog",name="Meal camera")).to_be_visible()
    assert await old_append.element.evaluate("el=>el.id")=="mealPhotoMorePicker"
    await old_append.set_files(blue)
    await expect(previews).to_have_count(1)
    await expect(previews.first).to_have_attribute("src",new_preview)
    await expect(details).to_have_value("Keep this portion detail")
    assert len(asks)==1 and await meals()==before
    await page.get_by_role("button",name="Capture photo",exact=True).click()
    await expect(page.get_by_role("dialog",name="Meal camera")).to_have_count(0)
    assert await page.evaluate("() => mealCameraTrack.readyState") == "ended"
    await expect(previews).to_have_count(1)
    await expect(previews.first).not_to_have_attribute("src",new_preview)
    await expect(details).to_have_value("Keep this portion detail")
    pixel=await previews.first.evaluate('''async img=>{
      await img.decode();const c=document.createElement("canvas");c.width=c.height=1;
      const x=c.getContext("2d");x.drawImage(img,0,0,1,1);return [...x.getImageData(0,0,1,1).data];
    }''')
    assert pixel[1]>130 and pixel[0]<85 and pixel[2]<100,pixel
    assert len(asks)==1 and await meals()==before

    async with page.expect_file_chooser() as chooser:
        await add_view.click()
    await page.get_by_role("button",name="Previous day",exact=True).click()
    await (await chooser.value).set_files(blue)
    await expect(draft).to_have_count(0)
    assert len(asks)==1 and await meals()==before
    assert not unexpected and not errors,(unexpected,errors)
    await ctx.close()

async def meal_clip_local_frame(browser):
    """A synthetic one-second WebM stays local; only a chosen still can be estimated."""
    fixture=Path(__file__).with_name("gym_equipment_photo_accept.py").read_text()
    # Reuse the literal fixture without executing the other browser script.
    raw_clip=re.search(r'^CLIP = base64.b64decode\("([A-Za-z0-9+/=]+)"\)$',fixture,re.M)[1]
    source={"name":"private-synthetic-meal-clip.webm","mimeType":"video/webm","buffer":base64.b64decode(raw_clip)}
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    asks=[]
    unexpected=[]
    async def route(r):
        url=r.request.url.split("?")[0]
        if not url.startswith(BASE+"/"):
            return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        if url.endswith("/api/ai"):
            asks.append(r.request.post_data_json)
            return await r.fulfill(json={"json":{"items":[{"name":"Fixture frame meal","portion":"one","cal":200}]}})
        if r.request.method!="GET":
            unexpected.append(url)
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.goto(BASE+"/#fuel")
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Choose meal photo",exact=True).wait_for()
    await page.evaluate("""async()=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
      Object.assign(s.settings,{nutritionOn:true,aiConsent:true,aiConsentProvider:'openai'});
      s.profile.age=30;
      await RWDB.put('kv','state',s);
    }""")
    await page.reload()
    meals=lambda:page.evaluate("()=>RWDB.all('meals')")
    before=await meals()
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); choose=page.get_by_role("button",name="Choose meal clip",exact=True)
    clip_panel=page.get_by_role("dialog",name="Choose a still from a meal clip",exact=True)
    use=clip_panel.get_by_role("button",name="Use this frame as meal photo",exact=True)
    picker=clip_panel.get_by_label("Meal clip (up to 45 seconds)",exact=True)
    player=clip_panel.locator("#mealClipPreview")
    draft=page.get_by_role("region",name="Food estimate")

    async def choose_clip():
        await choose.click()
        await expect(clip_panel).to_be_visible()
        await picker.set_input_files(source)
        await expect(use).to_be_enabled()
        preview=await player.evaluate("v=>({muted:v.muted,url:v.currentSrc,duration:v.duration})")
        assert preview["muted"] and preview["url"].startswith("blob:")
        assert 0<preview["duration"]<=45

    # Use the real synthetic frame stream with an injected over-limit duration
    # to exercise the UI's limit without needing a large recorded test asset.
    await choose.click()
    await expect(clip_panel).to_be_visible()
    await player.evaluate("""v=>{
      Object.defineProperty(v,'duration',{configurable:true,get:()=>46});
    }""")
    await picker.set_input_files(source)
    await expect(clip_panel.get_by_role("status")).to_contain_text("Choose a clip up to 45 seconds long, with a readable duration.")
    await expect(use).to_be_disabled()
    await clip_panel.get_by_role("button",name="Cancel",exact=True).click()
    assert not asks and await meals()==before

    await choose_clip()
    assert not asks and await meals()==before
    await use.click()
    await expect(draft.get_by_role("img",name="Selected meal photo preview")).to_be_visible()
    await expect(player).to_have_count(0)
    assert not asks and await meals()==before
    await draft.get_by_role("button",name="Estimate this photo",exact=True).click()
    await expect(draft.get_by_role("button",name="Save 1 item",exact=True)).to_be_visible()
    assert len(asks)==1 and asks[0]["task"]=="json" and len(asks[0]["images"])==1
    assert set(asks[0])=={"task","images","maxTokens","system","prompt"}
    image64=asks[0]["images"][0]
    assert image64.startswith("/9j/") and source["name"] not in str(asks[0]) and raw_clip not in str(asks[0])
    size=await page.evaluate("""async src=>{
      const image=new Image();image.src='data:image/jpeg;base64,'+src;await image.decode();
      return [image.naturalWidth,image.naturalHeight];
    }""",image64)
    assert 0<min(size)<=max(size)<=1024
    assert await meals()==before
    await draft.get_by_role("button",name="Discard estimate",exact=True).click()

    await choose_clip()
    await page.evaluate("""()=>{
      const toBlob=HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob=function(callback,...args){
        HTMLCanvasElement.prototype.toBlob=toBlob;
        return toBlob.call(this,blob=>{window.releaseMealFrame=()=>callback(blob);},...args);
      };
    }""")
    await use.click()
    await page.wait_for_function("()=>!!window.releaseMealFrame")
    await page.goto(BASE+"/#today")
    await expect(page).to_have_url(BASE+"/#today")
    await expect(clip_panel).to_have_count(0)
    await page.evaluate("()=>releaseMealFrame()")
    await page.goto(BASE+"/#fuel")
    await expect(use).to_have_count(0)
    await expect(draft).to_have_count(0)
    await expect(player).to_have_count(0)
    assert len(asks)==1 and await meals()==before
    assert not unexpected and not errors,(unexpected,errors)
    await ctx.close()

async def guided_rest_shortcut_portion(browser,mode):
    """Only the opted-in deliberate Shortcut during exact rest can stage this silent review."""
    context=await browser.new_context(viewport={"width":390,"height":844},timezone_id="UTC",service_workers="block")
    posts=[]
    async def offline(route):
        url=route.request.url.split("?")[0]
        if not url.startswith(BASE+"/"):
            return await route.abort()
        if route.request.method=="POST":
            posts.append(url)
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await context.route("**/*",offline)
    await context.add_init_script("""window.portionPanelBridge=[]; window.portionPanelSpeech=[]; window.portionPanelMedia=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>portionPanelBridge.push(JSON.parse(raw))};
      if(window.speechSynthesis) speechSynthesis.speak=utterance=>portionPanelSpeech.push(utterance.text);
      const play=HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play=function(){portionPanelMedia.push(this.src);return play.call(this);};
    """)
    page=await context.new_page()
    page.set_default_timeout(6000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    today="2026-12-09"
    question="I ate 1 saved portion of Turkey wrap for lunch today"
    await page.clock.install(time=today+"T12:00:00Z")
    await page.goto(BASE+"/#coach")
    await expect(page.locator("#coachIn")).to_be_visible()
    await page.evaluate("""async ([day,mode])=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
      Object.assign(s.settings,{nutritionOn:true,aiConsent:false,liveVoiceConsent:false,coachMicMuted:false,guideAutoStart:false,deviceRoutineReadback:true,deviceVoiceFallback:true});
      const now=Date.now(), at=now-1000;
      await RWDB.put('kv','state',s);
      await RWDB.put('meals','2026-12-08',[{id:'exact-portion',name:'Turkey wrap',cal:360,protein:24,fat:0,src:'manual'}]);
      if(mode==='ambiguous')await RWDB.put('meals','2026-12-07',[{id:'second-copy',name:'Turkey wrap',cal:410,protein:24,src:'manual'}]);
      await RWDB.put('meals',day,[{id:'neighbor-meal',name:'Fruit',cal:80,src:'manual'}]);
      await RWDB.put('kv','active',{id:'direct-food-workout',name:'Direct local panel workout',
        start:now-120000,restEnd:at+600000,restFor:'Bench press',...(mode==='unowned'?{}:{restSource:{exercise:'bench',set:'first',at}}),swaps:[],exercises:[
          {uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:2,reps:'8',rest:120},
          sets:[{id:'first',t:'n',w:'125',r:'8',u:'lb',done:true,at},{id:'second',t:'n',w:'',r:'',u:'lb',done:false}]}]});
    }""",[today,mode])
    await page.goto(BASE+"/#train")
    await page.reload()
    await page.wait_for_function("()=>window.__rw?.state.ACTIVE?.id==='direct-food-workout' && window.__rw.restEnd()>Date.now()")
    food=page.get_by_role("region",name="Review saved food portion",exact=True)
    log=food.get_by_role("button",name="Log this portion",exact=True)
    read=lambda:page.evaluate("""day=>Promise.all([RWDB.get('meals',day),RWDB.get('meals','2026-12-08'),
      RWDB.get('kv','active'),RWDB.get('kv','chat')])""",today)
    before=await read()

    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").uncheck()
    if mode=="optout":
        await page.locator("#guideConfirmationMic").uncheck()
    else:
        await page.locator("#guideConfirmationMic").check()
    await page.locator("#guideStart").click()
    await page.clock.run_for(400)
    await page.evaluate("()=>{portionPanelSpeech.length=0;portionPanelBridge.length=0;}")
    count=lambda:page.evaluate("()=>portionPanelBridge.filter(m=>m.type==='guidedListen').length")
    await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake',{detail:null}))")
    await page.wait_for_function("()=>portionPanelBridge.some(m=>m.type==='guidedListen')")
    token=await page.evaluate("()=>portionPanelBridge.findLast(m=>m.type==='guidedListen').id")
    async def reply(words):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[token,words])
    await reply(question.replace(" today"," yesterday") if mode=="other-day" else question)
    if mode in ("optout","unowned","other-day"):
        await expect(page.locator("#guidedStatus")).to_contain_text("Your diary hasn’t changed")
        assert await food.count()==0 and await read()==before
    elif mode=="ambiguous":
        await expect(page.locator("[data-guide-portion-status]")).to_contain_text("More than one",ignore_case=True)
        assert await food.count()==0 and await read()==before
    else:
        await expect(food).to_contain_text("Turkey wrap")
        await expect(food).to_contain_text("Lunch")
        assert await read()==before
        await reply("yes")
        await log.evaluate("button=>button.click()")
        assert await read()==before
        if mode=="late-rest":
            await page.evaluate("""()=>{
              const append=RWDB.appendReviewedFoodEntry;
              RWDB.appendReviewedFoodEntry=async args=>{
                RWDB.appendReviewedFoodEntry=append;
                // Same workout id/start; only the durable clock changes.
                const active=await RWDB.get('kv','active');
                active.restEnd+=1000;
                await RWDB.put('kv','active',active);
                return append(args);
              };
            }""")
        if mode=="cancel":
            await food.get_by_role("button",name="Cancel food review",exact=True).click()
            await expect(food).to_have_count(0)
            assert await read()==before
        else:
            await log.click()
            if mode=="late-rest":
                await expect(page.locator("[data-guide-portion-status]")).to_contain_text("Nothing was logged")
                after=await read()
                assert after[:2]==before[:2] and after[2]["restEnd"]==before[2]["restEnd"]+1000 and after[3]==before[3]
            else:
                await expect(page.get_by_role("button",name="Undo food entry",exact=True)).to_be_visible()
                after=await read()
                assert after[0][:-1]==before[0] and after[1:]==before[1:]
                assert after[0][-1]["coachIntake"]=={"version":1,"meal":"lunch","quantity":1}
                assert after[0][-1]["name"]=="Turkey wrap" and "carbs" not in after[0][-1]
    assert await count()==1 and not await page.evaluate("()=>portionPanelSpeech.length||portionPanelMedia.length")
    assert not posts and not errors,(posts,errors)
    await context.close()
    print(f"PASS private authored-rest Guided food review: {mode}")


async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844})
        old_ready=asyncio.Event()
        release_old=asyncio.Event()
        looked_up=[]
        estimated=[]
        later_estimate_started=asyncio.Event()
        later_estimate_release=asyncio.Event()
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if r.request.url.endswith("/api/ai"):
                estimated.append(r.request.post_data_json)
                late=len(estimated)==2
                if late:
                    later_estimate_started.set()
                    await later_estimate_release.wait()
                try:
                    return await r.fulfill(json={"json":{"items":[{"name":"Fixture sandwich","portion":"about a half","cal":None,"protein":None,"carbs":20,"fat":4}],
                        "notes":"Estimate for visible contents.","ambiguous":"The filling was not visible."}})
                except Exception:
                    if not late: raise
            if "/api/barcode/" not in r.request.url:
                return await r.continue_()
            code=r.request.url.rsplit("/",1)[-1]
            looked_up.append(code)
            servings={"87650001":"1,000 g","87650002":"2 × 25 g","87650003":"30–45 g",
                      "87650004":"1/2 cup (37,5 g)","87650005":"35 g (1 bar)",
                      "87650006":"35 g (100 g pack)","87650007":"1/2 g"}
            if code in servings:
                return await r.fulfill(json={"name":"Serving-weight fixture","serving":servings[code],
                    "nutrition":{"cal":200,"protein":10,"carbs":20,"fat":8}})
            if code=="87654321":
                return await r.fulfill(json={"name":"No gram-weight fixture","serving":"1 bowl",
                    "nutrition":{"cal":200,"protein":10,"carbs":20,"fat":8}})
            if code=="12345678":
                old_ready.set()
                await release_old.wait()
            try:
                nutrition={"cal":200,"carbs":20,"fat":0} if code=="98765431" else {"cal":200,"protein":10,"carbs":20,"fat":8}
                return await r.fulfill(json={"name":"Old product" if code=="12345678" else "Verified label fixture","serving":"100 g",
                    "nutrition":nutrition})
            except Exception:
                # The first request is deliberately cancelled by editing the code.
                if code!="12345678":raise
        await ctx.route("**/*",route)
        page=await ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#today")
        # The Nutrition card is opt-in on Today (it has its own tab); someone who turned it on keeps it.
        await page.wait_for_function("()=>!!window.__rw?.state.S"); await page.evaluate("async()=>{const st=await RWDB.get('kv','state')||window.__rw.state.S;await RWDB.put('kv','state',{...st,settings:{...st.settings,dashboardLayout:{order:[],hidden:[]}}})}"); await page.reload()
        shortcut=page.get_by_role("region",name="Nutrition shortcut")
        await expect(shortcut.get_by_role("link",name="Open Nutrition")).to_be_visible()
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.evaluate("""async()=>{const st=await RWDB.get('kv','state')||window.__rw.state.S;await RWDB.put('kv','state',{...st,pause:{from:Date.now(),why:'fixture'}})}""")
        await page.reload()
        await expect(page.get_by_text("PROGRAM PAUSED",exact=True)).to_be_visible()
        await expect(shortcut.get_by_role("link",name="Open Nutrition")).to_be_visible()
        await page.evaluate("""async()=>{const st=await RWDB.get('kv','state');await RWDB.put('kv','state',{...st,settings:{...st.settings,nutritionOn:false}})}""")
        await page.reload()
        await expect(page.get_by_text("PROGRAM PAUSED",exact=True)).to_be_visible()
        await expect(shortcut).to_have_count(0)
        await page.evaluate("""async()=>{const st=await RWDB.get('kv','state');await RWDB.put('kv','state',{...st,pause:null,settings:{...st.settings,nutritionOn:true}})}""")
        await page.reload()
        await ctx.set_offline(True)
        await shortcut.get_by_role("link",name="Open Nutrition").click()
        await expect(page.get_by_text("Training & nutrition check-in",exact=True)).to_be_visible()
        await ctx.set_offline(False)
        await page.evaluate("""async()=>{let st=await RWDB.get('kv','state')||{};st.settings={...(st.settings||{}),bodyOn:true,nutritionOn:true};st.profile={...(st.profile||{}),age:30,foodPreferences:{calories:2200,protein:150}};const today=new Date();const ymd=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');const dates=[1,2,3,7].map(n=>{const d=new Date(today);d.setDate(d.getDate()-n);return ymd(d)});st.body=RWBody.mergeDay([],
          dates[3],{weight:{value:210,unit:'lb',method:'scale'},bodyFatPct:{value:24,unit:'%',method:'bia'}},ymd(today));st.body=RWBody.mergeDay(st.body,ymd(today),{weight:{value:207,unit:'lb',method:'scale'},bodyFatPct:{value:23,unit:'%',method:'bia'}},ymd(today));await RWDB.put('kv','state',st);for(const d of dates.slice(0,3))await RWDB.put('meals',d,[{id:d,name:'Example meal',cal:2100,protein:150,carbs:200,fat:80,src:'AI estimate'}]);}""")
        await page.reload()
        g=page.get_by_role("region",name="Training and nutrition review")
        await expect(g).to_be_visible()
        await g.get_by_text("Review my records",exact=True).click()
        await g.locator("#nrRun").click()
        await expect(g.locator("#nrOutput")).to_contain_text("unavailable")
        await g.locator("#nrEligible").check()
        await g.locator("#nrGoal").select_option("cut")
        await g.locator("#nrRun").click()
        await expect(g.locator("#nrOutput")).to_contain_text("Not enough confirmed days")
        for item in await g.locator("[data-nr-date]:enabled").all():await item.check()
        before=await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','state'))")
        await g.locator("#nrRun").click()
        await expect(g.locator("#nrOutput")).to_contain_text("2100 kcal/day")
        await expect(g.locator("#nrOutput")).to_contain_text("-3 lb")
        await expect(g.locator("#nrOutput")).to_contain_text("-1 percentage points")
        await expect(g.locator("#nrOutput")).to_contain_text("3 estimated food entries")
        await expect(g.locator("#nrOutput")).to_contain_text("No targets or plans have changed")
        await g.locator("#nrWindow").select_option("28")
        await expect(g.locator("#nrOutput")).to_be_empty()
        await expect(g.locator("[data-nr-date]")).to_have_count(28)
        await expect(g.locator("[data-nr-date]:checked")).to_have_count(3)
        await g.locator("#nrRun").click()
        await expect(g.locator("#nrOutput")).to_contain_text("3/28 days have food entries")
        await expect(g.locator("#nrOutput")).to_contain_text("shown separately from this food and workout window")
        await g.locator("[data-nr-date]:checked").first.uncheck()
        await expect(g.locator("#nrOutput")).to_be_empty()
        await g.locator("#nrRun").click()
        await expect(g.locator("#nrOutput")).to_contain_text("Not enough confirmed days")
        assert before==await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','state'))")
        await page.evaluate("""async()=>{const st=await RWDB.get('kv','state');st.profile.age=16;await RWDB.put('kv','state',st)}""")
        await page.reload()
        await expect(page.get_by_text("This weekly check-in on measurements and food targets is for adults (18 and over).",exact=False)).to_be_visible()
        # This part covers barcode photos: a device with no camera, so the scanner's automatic live start falls back quietly.
        await page.evaluate("()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('No camera','NotFoundError');}}")
        await page.get_by_role("button",name="Scan barcode").click()
        dialog=page.get_by_role("dialog",name="Scan a food barcode")
        code=dialog.get_by_label("Barcode number")
        lookup=dialog.get_by_role("button",name="Look up product")
        photo=dialog.locator("#rwBarcodeFile")
        capture=dialog.locator("#rwBarcodeCapture")
        await expect(capture).to_have_attribute("capture","environment",timeout=2000)
        async with page.expect_file_chooser() as capture_choice:
            await dialog.get_by_role("button",name="Take barcode photo").click()
        assert await (await capture_choice.value).element.get_attribute("id") == "rwBarcodeCapture"
        async with page.expect_file_chooser() as library_choice:
            await dialog.get_by_role("button",name="Choose photo",exact=True).click()
        assert await (await library_choice.value).element.get_attribute("id") == "rwBarcodeFile"
        assert await photo.get_attribute("capture") is None
        async def select_barcode_photo(files,take=False):
            async with page.expect_file_chooser() as chosen:
                await dialog.get_by_role("button",name="Take barcode photo" if take else "Choose photo",exact=True).click()
            await (await chosen.value).set_files(files)
        fixture=Path(__file__).with_name("fixtures")/"synthetic-nutrition-barcode.png"
        await (await capture_choice.value).set_files(str(fixture))
        await expect(code).to_have_value("")
        await expect(dialog.locator("#rwBarcodeStatus")).to_be_empty()
        await code.fill("12345678")
        await (await library_choice.value).set_files(str(fixture))
        await expect(code).to_have_value("12345678")
        await expect(dialog.locator("#rwBarcodeStatus")).to_be_empty()
        await select_barcode_photo({"name":"blurred.png","mimeType":"image/png","buffer":b"not an image"})
        await expect(dialog.get_by_text("Couldn’t read the barcode",exact=False)).to_be_visible()
        await select_barcode_photo(str(fixture))
        await expect(code).to_have_value("9876543210128")
        await expect(dialog.get_by_text("Barcode found. Tap Look up product.",exact=True)).to_be_visible()
        assert looked_up==[]
        # Mock a phone frame: the existing barcode occupies a small part of the
        # image. Keep the label pixels sharp when the same frame is sideways.
        image64=base64.b64encode(fixture.read_bytes()).decode()
        async def phone_frame(rotated=False):
            url=await page.evaluate("""async ({original,rotated})=>{
              const img=new Image();img.src='data:image/png;base64,'+original;await img.decode();
              const frame=document.createElement('canvas');
              frame.width=rotated?2500:3200;frame.height=rotated?3200:2500;
              const ctx=frame.getContext('2d');ctx.fillStyle='#e0dedc';
              ctx.fillRect(0,0,frame.width,frame.height);
              if(rotated){ctx.translate(frame.width,0);ctx.rotate(Math.PI/2);}
              ctx.imageSmoothingEnabled=false;
              ctx.drawImage(img,1475,1195,250,110);
              return frame.toDataURL('image/png');
            }""",{"original":image64,"rotated":rotated})
            return {"name":"phone-frame.png","mimeType":"image/png","buffer":base64.b64decode(url.split(",")[1])}
        for rotated in (False,True):
            await code.fill("")
            await select_barcode_photo(await phone_frame(rotated),take=True)
            await expect(code).to_have_value("9876543210128")
            await expect(dialog.get_by_text("Barcode found. Tap Look up product.",exact=True)).to_be_visible()
        assert looked_up==[] and estimated==[]
        diary_before_retry=await page.evaluate("()=>RWDB.all('meals')")
        await select_barcode_photo([])
        await expect(code).to_have_value("9876543210128") # Canceling the picker isn't a replacement.
        await select_barcode_photo({"name":"other-package-unreadable.png","mimeType":"image/png","buffer":b"new unreadable package"})
        await expect(dialog.get_by_text("Couldn’t read the barcode",exact=False)).to_be_visible()
        await expect(code).to_have_value("")
        await expect(dialog.get_by_role("button",name="Log reviewed serving")).to_have_count(0)
        await lookup.click()
        await expect(dialog.get_by_text("Enter an 8-, 12-, 13-, or 14-digit product barcode.",exact=False)).to_be_visible()
        assert looked_up==[] and estimated==[] and await page.evaluate("()=>RWDB.all('meals')")==diary_before_retry
        await code.fill("12345678")
        await lookup.click()
        await asyncio.wait_for(old_ready.wait(),timeout=5)
        await code.fill("98765432")
        await lookup.click()
        await expect(dialog.get_by_text("Verified label fixture",exact=True)).to_be_visible()
        release_old.set()
        await expect(dialog.get_by_text("Old product",exact=True)).to_have_count(0)
        await code.fill("98765431")
        await expect(dialog.get_by_role("button",name="Log reviewed serving")).to_have_count(0)
        await ctx.set_offline(True)
        await lookup.click()
        await expect(dialog.get_by_text("Product lookup needs a connection",exact=False)).to_be_visible()
        assert looked_up==["12345678","98765432"]
        await ctx.set_offline(False)
        await lookup.click()
        await expect(dialog.get_by_text("Verified label fixture",exact=True)).to_be_visible()
        target_day=re.search(r"\d{4}-\d{2}-\d{2}",await dialog.inner_text()).group()
        # A different tab can append between review and confirmation; preserve both entries.
        await page.evaluate("""async d=>{await RWDB.put('meals',d,[{id:'elsewhere',name:'Already logged',cal:45,protein:0,carbs:10,fat:0}]);}""",target_day)
        await dialog.get_by_label("Amount eaten (grams)").fill("50")
        await expect(dialog.locator("#rwBarcode_protein")).to_have_value("")
        await expect(dialog.locator("#rwBarcode_protein")).to_have_attribute("placeholder","Not listed")
        await expect(dialog.locator("#rwBarcode_fat")).to_have_value("0")
        await dialog.get_by_role("button",name="Log reviewed serving").click()
        await expect(dialog).to_have_count(0)
        logged=await page.evaluate("d=>RWDB.get('meals',d)",target_day)
        assert [(x["name"],x["cal"]) for x in logged]==[("Already logged",45),("Verified label fixture (50 g)",100)]
        assert logged[1]["fat"]==0 and "protein" not in logged[1]
        assert looked_up==["12345678","98765432","98765431"]
        await page.get_by_role("button",name="Scan barcode").click()
        await code.fill("87654321")
        await lookup.click()
        await expect(dialog.get_by_text("No gram-weight fixture",exact=True)).to_be_visible()
        grams=dialog.get_by_label("Amount eaten (grams)")
        log=dialog.get_by_role("button",name="Log reviewed serving")
        await expect(grams).to_have_value("")
        await expect(dialog).to_contain_text("doesn’t give a serving weight in grams")
        await expect(dialog.locator("#rwBarcode_cal")).to_have_value("")
        await expect(log).to_be_disabled()
        await grams.fill("25")
        await expect(dialog.locator("#rwBarcode_cal")).to_have_value("50")
        await expect(log).to_be_enabled()
        await dialog.get_by_label("Amount unit").select_option("oz")
        ounces=dialog.get_by_label("Amount eaten (ounces)")
        await expect(dialog.locator("#rwBarcode_cal")).to_have_value("50")
        await ounces.fill("1")
        await expect(dialog.locator("#rwBarcode_cal")).to_have_value("56.7")
        await dialog.locator("#rwBarcode_cal").fill("70")
        await dialog.get_by_label("Amount unit").select_option("g")
        await expect(grams).to_have_value("28.349523")
        await expect(dialog.locator("#rwBarcode_cal")).to_have_value("70")
        await grams.fill("56.699046")
        await expect(dialog.locator("#rwBarcode_cal")).to_have_value("140")
        await grams.fill("")
        await expect(dialog.locator("#rwBarcode_cal")).to_have_value("")
        await expect(log).to_be_disabled()
        assert await page.evaluate("d=>RWDB.get('meals',d)",target_day)==logged
        await dialog.get_by_role("button",name="Cancel",exact=True).click()
        await page.get_by_role("button",name="Scan barcode").click()
        for code_value, weight, calories_value in [
            ("87650001","",""),("87650002","",""),("87650003","",""),
            ("87650004","37.5","75"),("87650005","35","70"),
            ("87650006","",""),("87650007","","")
        ]:
            await code.fill(code_value)
            await lookup.click()
            await expect(dialog.get_by_text("Serving-weight fixture",exact=True)).to_be_visible()
            await expect(grams).to_have_value(weight)
            await expect(dialog.locator("#rwBarcode_cal")).to_have_value(calories_value)
            if weight:
                await expect(log).to_be_enabled()
            else:
                await expect(dialog).to_contain_text("doesn’t give one clear serving weight")
                await expect(log).to_be_disabled()
        await grams.fill("12.5")
        await expect(dialog.locator("#rwBarcode_cal")).to_have_value("25")
        await expect(log).to_be_enabled()
        assert (await page.evaluate("d=>RWDB.get('meals',d)",target_day))==logged
        await dialog.get_by_role("button",name="Cancel",exact=True).click()
        selected=str(Path(__file__).with_name("fixtures")/"synthetic-nutrition-barcode.png")
        await select_primary_meal_photo(page, selected)
        draft=page.get_by_role("region",name="Food estimate")
        preview=draft.get_by_role("img",name="Selected meal photo preview")
        await expect(preview).to_be_visible()
        original=await preview.get_attribute("src")
        async with page.expect_file_chooser():
            await draft.get_by_role("button",name="Choose replacement photo").click()
        # Closing the photo-library picker without a replacement preserves the preview and sends nothing.
        await expect(preview).to_have_attribute("src",original)
        assert estimated==[]
        details=draft.get_by_label("Portion or ingredients (optional)")
        await details.fill("Half the sandwich; dressing on the side")
        await select_primary_meal_photo(page, {"name":"bad.png","mimeType":"image/png","buffer":b"invalid photo"})
        await expect(draft.get_by_role("status")).to_contain_text("Your previous photo is still here.")
        await expect(preview).to_have_attribute("src",original)
        await expect(details).to_have_value("Half the sandwich; dressing on the side")
        assert estimated==[]
        async with page.expect_file_chooser() as retake:
            await draft.get_by_role("button",name="Choose replacement photo").click()
        await (await retake.value).set_files({"name":"bad.png","mimeType":"image/png","buffer":b"invalid photo"})
        await expect(draft.get_by_role("status")).to_contain_text("Your previous photo is still here.")
        await expect(preview).to_have_attribute("src",original)
        await expect(details).to_have_value("Half the sandwich; dressing on the side")
        async with page.expect_file_chooser() as retake:
            await draft.get_by_role("button",name="Choose replacement photo").click()
        await (await retake.value).set_files(await phone_frame())
        await expect(preview).not_to_have_attribute("src",original)
        await expect(details).to_have_value("Half the sandwich; dressing on the side")
        assert estimated==[]
        await draft.get_by_role("button",name="Estimate this photo").click()
        consent=page.get_by_role("dialog",name="Use AI for meal photo estimates?")
        await expect(consent).to_be_visible()
        assert estimated==[]
        await consent.get_by_role("button",name="Not now").click()
        await expect(draft.get_by_text("AI not allowed.",exact=True)).to_be_visible()
        assert estimated==[]
        await draft.get_by_role("button",name="Discard estimate").click()
        await page.evaluate("""async()=>{
          const st=await RWDB.get('kv','state');
          st.profile.age=30;st.settings.aiConsent=true;st.settings.aiConsentProvider='openai';
          await RWDB.put('kv','state',st);
        }""")
        await page.reload()
        await expect(page.get_by_text("If you continue, the photo goes to OpenAI",exact=False)).to_be_visible()
        await expect(page.get_by_role("button",name="Take meal photo")).to_be_visible()
        await expect(page.locator("input[capture]")).to_have_count(0)
        await install_meal_camera(page)
        selected=str(Path(__file__).with_name("fixtures")/"synthetic-nutrition-barcode.png")
        async with page.expect_file_chooser() as choose:
            await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Choose meal photo").click()
        await (await choose.value).set_files(selected)
        draft=page.get_by_role("region",name="Food estimate")
        await expect(draft.get_by_role("img",name="Selected meal photo preview")).to_be_visible()
        assert estimated==[]
        await draft.get_by_role("button",name="Discard estimate").click()
        await expect(draft).to_have_count(0)
        assert estimated==[]
        await capture_meal(page)
        await expect(draft.get_by_role("img",name="Selected meal photo preview")).to_be_visible()
        await expect(details).to_have_value("")
        await details.fill("One half of the sandwich")
        assert estimated==[]
        await draft.get_by_role("button",name="Estimate this photo").click()
        await expect(draft.get_by_text("The filling was not visible.",exact=True)).to_be_visible()
        assert len(estimated)==1 and len(estimated[0]["images"])==1 and estimated[0]["task"]=="json"
        assert "One half of the sandwich" in estimated[0]["prompt"] and "dressing on the side" not in estimated[0]["prompt"]
        assert (await page.evaluate("d=>RWDB.get('meals',d)",target_day))==logged
        calories=draft.get_by_label("Calories")
        await expect(calories).to_have_value("")
        await expect(draft.get_by_label("Protein (g)")).to_have_value("")
        await draft.get_by_role("button",name="Save 1 item").click()
        await expect(draft.get_by_text("Confirm a calorie value",exact=False)).to_be_visible()
        await draft.get_by_label("Food & portion").fill("Edited sandwich (half)")
        await calories.fill("215")
        async with page.expect_file_chooser() as retake:
            await draft.get_by_role("button",name="Choose replacement photo").click()
        await (await retake.value).set_files({"name":"bad.png","mimeType":"image/png","buffer":b"invalid photo"})
        await expect(draft.get_by_role("status")).to_contain_text("Your reviewed estimate and edits are still here.")
        await expect(draft.get_by_label("Food & portion")).to_have_value("Edited sandwich (half)")
        await expect(calories).to_have_value("215")
        assert len(estimated)==1
        assert (await page.evaluate("d=>RWDB.get('meals',d)",target_day))==logged
        await page.evaluate("()=>window.dispatchEvent(new Event('offline'))")
        await expect(draft.get_by_label("Food & portion")).to_have_value("Edited sandwich (half)")
        await expect(calories).to_have_value("215")
        await draft.get_by_role("button",name="Save 1 item").click()
        await expect(draft).to_have_count(0)
        saved=await page.evaluate("d=>RWDB.get('meals',d)",target_day)
        assert saved[:-1]==logged and saved[-1]["name"]=="Edited sandwich (half)" and saved[-1]["cal"]==215
        assert "protein" not in saved[-1] and len(estimated)==1
        sandwich = page.locator(".li").filter(has_text="Edited sandwich (half)")
        await expect(sandwich).to_contain_text("Protein not recorded")
        await expect(sandwich).to_contain_text("20C")
        await expect(page.locator(".li").filter(has_text="Already logged")).to_contain_text("0P")
        await expect(page.get_by_role("region",name="Nutrition totals")).to_contain_text("recorded only")
        await expect(page.get_by_text("Some foods are missing nutrition values. Totals include only recorded amounts.",exact=True)).to_be_visible()
        assert estimated[0]["images"][0].startswith("/9j/")
        async with page.expect_response(lambda response: response.url.endswith("/api/health")):
            await page.evaluate("()=>window.dispatchEvent(new Event('online'))")
        await capture_meal(page)
        await expect(draft.get_by_role("img",name="Selected meal photo preview")).to_be_visible()
        await draft.get_by_role("button",name="Estimate this photo").click()
        await asyncio.wait_for(later_estimate_started.wait(),timeout=5)
        await page.get_by_role("button",name="Previous day").click()
        await expect(draft).to_have_count(0)
        later_estimate_release.set()
        await expect(draft.get_by_text("Fixture sandwich",exact=False)).to_have_count(0)
        assert len(estimated)==2 and (await page.evaluate("d=>RWDB.get('meals',d)",target_day))==saved
        await page.locator("#mealText").fill("Chicken sandwich")
        await page.get_by_role("button",name="Estimate",exact=True).click()
        await expect(draft.get_by_text("The filling was not visible.",exact=True)).to_be_visible()
        assert len(estimated)==3 and "images" not in estimated[2]
        await capture_meal(page)
        await expect(draft.get_by_role("img",name="Selected meal photo preview")).to_be_visible()
        await expect(draft.get_by_role("button",name="Save 1 item")).to_have_count(0)
        await expect(details).to_have_value("")
        assert len(estimated)==3
        await draft.get_by_role("button",name="Discard estimate").click()
        assert (await page.evaluate("d=>RWDB.get('meals',d)",target_day))==saved
        # An old system picker can return after the journal has changed days.
        # It must not stage a photo against the new day, let alone upload it.
        async with page.expect_file_chooser() as pick_old_day:
            await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Choose meal photo").click()
        await page.get_by_role("button",name="Next day").click()
        await (await pick_old_day.value).set_files(selected)
        await expect(page.get_by_role("status").filter(has_text="The journal day changed. Choose the photo again.")).to_be_visible()
        await expect(draft).to_have_count(0)
        assert len(estimated)==3
        assert (await page.evaluate("d=>RWDB.get('meals',d)",target_day))==saved
        # Leaving the camera open through midnight also cannot retarget the photo.
        await page.locator(".toast").wait_for(state="hidden")
        original_time=datetime.fromtimestamp((await page.evaluate("() => Date.now()"))/1000, timezone.utc)
        await page.get_by_role("button",name="Take meal photo").click()
        camera=page.get_by_role("dialog",name="Meal camera")
        await expect(camera.get_by_role("button",name="Capture photo")).to_be_enabled()
        await page.clock.set_fixed_time(original_time+timedelta(days=1))
        await camera.get_by_role("button",name="Capture photo").click()
        assert await page.evaluate("() => mealCameraTrack.readyState") == "ended"
        await expect(page.get_by_role("status").filter(has_text="The journal day changed. Choose the photo again.")).to_be_visible()
        await expect(draft).to_have_count(0)
        assert len(estimated)==3
        await page.clock.set_fixed_time(original_time)
        await page.goto(BASE+"/#today")
        await page.goto(BASE+"/#fuel")
        await page.get_by_role("button",name="Previous day").click()
        # When every entry omits a nutrient, there is no known zero or goal progress.
        await page.evaluate("""async d=>await RWDB.put('meals',d,[{id:'only-calories',name:'Only calories',cal:215}])""",target_day)
        await ctx.set_offline(True)
        await page.reload()
        macros=page.get_by_role("region",name="Nutrition totals")
        await expect(macros).to_contain_text("Not recorded")
        await expect(macros.locator(".fuel-metric").filter(has_text="Carbs")).to_contain_text("Not recorded")
        await expect(macros.locator(".fuel-metric").filter(has_text="Fat")).to_contain_text("Not recorded")
        await expect(macros.get_by_role("progressbar",name="Protein goal progress")).to_have_count(0)
        await expect(macros.get_by_role("progressbar",name="Calories goal progress")).to_be_visible()
        # Live scanning uses an explicit, local camera path. A synthetic
        # stream proves teardown and requires a separate product lookup tap.
        camera_ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        camera_calls=[]
        async def camera_routes(r):
            if not r.request.url.startswith(BASE+"/"):return await r.abort()
            if "/api/barcode/" in r.request.url:
                camera_calls.append(r.request.url)
                return await r.fulfill(json={"name":"Camera fixture product","serving":"30 g","nutrition":{"cal":60}})
            return await r.continue_()
        await camera_ctx.route("**/*",camera_routes)
        await camera_ctx.add_init_script("""(()=>{
          window.scanFixture={mode:"ready",stops:0,asks:[],decodes:0,narrowHits:0,lastFrame:null};
          const stream=()=>({getTracks:()=>[{stop(){scanFixture.stops++;}}]});
          Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{getUserMedia:async constraints=>{
            scanFixture.asks.push(constraints);
            if(scanFixture.mode==="denied")throw new DOMException("fixture denied","NotAllowedError");
            if(scanFixture.mode==="wait")return await new Promise(resolve=>{scanFixture.provide=()=>resolve(stream());});
            return stream();
          }}});
          for(const [key,value] of [["videoWidth",480],["videoHeight",640],["readyState",4]])
            Object.defineProperty(HTMLVideoElement.prototype,key,{configurable:true,get(){
              if(scanFixture.mode==="narrow"&&key==="videoWidth")return 1920;
              if(scanFixture.mode==="narrow"&&key==="videoHeight")return 1080;
              return value;
            }});
          Object.defineProperty(HTMLMediaElement.prototype,"srcObject",{configurable:true,get(){return this.fixtureStream||null;},set(v){this.fixtureStream=v;}});
          HTMLMediaElement.prototype.play=function(){return Promise.resolve();};
          HTMLMediaElement.prototype.pause=function(){};
          const draw=CanvasRenderingContext2D.prototype.drawImage;
          CanvasRenderingContext2D.prototype.drawImage=function(...args){
            if(args[0] instanceof HTMLVideoElement){
              scanFixture.lastFrame={n:args.length,x:args[1],y:args[2],w:args[3],h:args[4],
                rotated:Math.abs(this.getTransform().b)>.9};
              return;
            }
            return draw.apply(this,args);
          };
          window.ZXingBrowser={BrowserMultiFormatReader:class{decodeFromCanvas(){
            scanFixture.decodes++;
            if(scanFixture.mode==="narrow"){
              const f=scanFixture.lastFrame;
              if(f?.n!==9||!f.rotated||f.x<=0||f.y<=0||f.w>=1920||f.h>=1080)throw Error("Fixture only resolves a rotated center crop");
              scanFixture.narrowHits++;
              return {getText:()=>scanFixture.narrowHits===1?"87654321":"9876543210128"};
            }
            return {getText:()=>"9876543210128"};
          }}};
        })()""")
        cp=await camera_ctx.new_page()
        cp.on("pageerror",lambda e:errors.append(str(e)))
        await cp.goto(BASE+"/#fuel")
        await cp.get_by_role("button",name="Scan barcode",exact=True).click()
        scanner=cp.get_by_role("dialog",name="Scan a food barcode")
        # Opening the scanner starts the live camera by itself (owner request): no extra tap.
        await expect(scanner.locator("#rwBarcodeCode")).to_have_value("9876543210128")
        await expect(scanner.get_by_role("button",name="Look up product",exact=True)).to_have_class(re.compile(r"\bpri\b"))
        await expect(scanner.get_by_text("Barcode found. Tap Look up product.",exact=True)).to_be_visible()
        assert not camera_calls
        first=await cp.evaluate("()=>({stops:scanFixture.stops,asks:scanFixture.asks,decodes:scanFixture.decodes,stream:document.getElementById('rwBarcodeView').srcObject})")
        assert first["stops"]==1 and first["decodes"]>=2 and first["stream"] is None
        assert first["asks"]==[{"audio":False,"video":{"facingMode":{"ideal":"environment"},"width":{"ideal":1280},"height":{"ideal":720}}}]
        await scanner.get_by_role("button",name="Look up product",exact=True).click()
        await expect(scanner.get_by_text("Camera fixture product",exact=True)).to_be_visible()
        assert len(camera_calls)==1
        await scanner.locator("#rwBarcodeCode").fill("")
        await cp.evaluate("()=>{scanFixture.mode='narrow'}")
        await scanner.get_by_role("button",name="Use live camera",exact=True).click()
        await expect(scanner.locator("#rwBarcodeCode")).to_have_value("9876543210128")
        await expect(scanner.get_by_text("Barcode found. Tap Look up product.",exact=True)).to_be_visible()
        assert await cp.evaluate("()=>scanFixture.narrowHits===3"), "wait for two matching decodes, not one"
        assert await cp.evaluate("()=>scanFixture.stops===2")
        assert len(camera_calls)==1, "live frame decode must not look up a code automatically"
        await cp.evaluate("()=>{scanFixture.mode='denied'}")
        await scanner.get_by_role("button",name="Use live camera",exact=True).click()
        await expect(scanner.get_by_text("Camera access was not granted.",exact=False)).to_be_visible()
        await expect(scanner.locator("#rwBarcodeCode")).to_have_value("")
        await expect(scanner.get_by_role("button",name="Log reviewed serving")).to_have_count(0)
        await scanner.get_by_role("button",name="Look up product",exact=True).click()
        await expect(scanner.get_by_text("Enter an 8-, 12-, 13-, or 14-digit product barcode.",exact=False)).to_be_visible()
        assert len(camera_calls)==1
        await cp.evaluate("()=>{scanFixture.mode='wait'}")
        await scanner.get_by_role("button",name="Use live camera",exact=True).click()
        await expect(scanner.get_by_role("button",name="Stop camera",exact=True)).to_be_visible()
        await cp.wait_for_function("()=>typeof scanFixture.provide==='function'")
        await scanner.get_by_role("button",name="Cancel",exact=True).click()
        await cp.evaluate("()=>scanFixture.provide()")
        await cp.wait_for_function("()=>scanFixture.stops===3")
        assert len(camera_calls)==1
        await cp.evaluate("()=>{scanFixture.mode='denied'}")
        await cp.get_by_role("button",name="Scan barcode",exact=True).click()
        await scanner.get_by_role("button",name="Use live camera",exact=True).click()
        await expect(scanner.get_by_text("Camera access was not granted.",exact=False)).to_be_visible()
        await expect(scanner.locator("#rwBarcodeCode")).to_be_enabled()
        await expect(scanner.get_by_role("button",name="Use live camera",exact=True)).to_be_enabled()
        await scanner.get_by_role("button",name="Cancel",exact=True).click()
        await cp.evaluate("()=>{navigator.mediaDevices.getUserMedia=undefined}")
        await cp.get_by_role("button",name="Scan barcode",exact=True).click()
        await expect(scanner.get_by_role("button",name="Use live camera",exact=True)).to_have_count(0)
        async with cp.expect_file_chooser() as direct_choice:
            await scanner.get_by_role("button",name="Take barcode photo",exact=True).click()
        await (await direct_choice.value).set_files(str(Path(__file__).with_name("fixtures")/"synthetic-nutrition-barcode.png"))
        await expect(scanner.locator("#rwBarcodeCode")).to_have_value("9876543210128")
        assert len(camera_calls)==1
        await camera_ctx.close()
        assert not errors,errors
        await picker_survives_same_day_refresh(b)
        for mode in ("missing","denied"):
            await camera_fallback_picker(b,mode)
        await photo_review_item_controls(b)
        for mode in ("saved","cancel","late-rest","ambiguous","optout","unowned","other-day"):
            await guided_rest_shortcut_portion(b,mode)
        await photo_review_extra_views(b)
        await meal_clip_local_frame(b)
        await b.close()
    print("PASS Chromium: read-only nutrition review and age gate; local barcode photo retry and rotated live-frame fallback, stale/offline lookup protection, explicit same-day save; meal photo preview, consent, editable uncertainty, local item removal and stale photo picker protection")
asyncio.run(main())
