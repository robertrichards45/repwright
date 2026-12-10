/* Bounded metadata inspection before a local workout-plan image is decoded. */
(function(root){
  'use strict';
  const maxBytes=2*1024*1024, maxHead=256*1024, maxSide=4000, maxPixels=6000000;
  const pngSignature=[137,80,78,71,13,10,26,10];
  const formatError='Choose a standard PNG or JPEG screenshot.';
  const sizeError='Choose a PNG or JPEG up to 2 MB and 6 megapixels (up to 4,000 pixels per side).';
  const invalid=()=>{throw Error(formatError);};
  function bounds(width,height,format){
    if(width<64||height<64||width>maxSide||height>maxSide||width*height>maxPixels)throw Error(sizeError);
    return {width,height,format};
  }
  function dimensions(input){
    if(!(input instanceof Uint8Array)||input.length<24)invalid();
    const bytes=input.subarray(0,maxHead), data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if(pngSignature.every((v,i)=>bytes[i]===v)){
      if(bytes.length<33||data.getUint32(8)!==13||String.fromCharCode(...bytes.subarray(12,16))!=='IHDR')invalid();
      return bounds(data.getUint32(16),data.getUint32(20),'png');
    }
    if(bytes[0]!==255||bytes[1]!==216)invalid();
    let i=2;
    while(i+3<bytes.length&&bytes[i]===255){
      while(i<bytes.length&&bytes[i]===255)i++;
      if(i+2>=bytes.length)invalid();
      const marker=bytes[i++];
      if(marker===0||marker===216||marker===217||marker===218)invalid();
      const length=data.getUint16(i);
      if(length<2||i+length>bytes.length)invalid();
      if([192,193,194].includes(marker)){
        if(length<8)invalid();
        return bounds(data.getUint16(i+5),data.getUint16(i+3),'jpeg');
      }
      i+=length;
    }
    invalid();
  }
  async function inspect(file){
    if(!file||!Number.isSafeInteger(file.size)||file.size<=0||file.size>maxBytes)throw Error(sizeError);
    if(typeof file.slice!=='function')invalid();
    const result=dimensions(new Uint8Array(await file.slice(0,maxHead).arrayBuffer()));
    const allowed=result.format==='png'?['','image/png']:['','image/jpeg','image/jpg'];
    if(!allowed.includes(file.type??''))invalid();
    return result;
  }
  const base="/vendor/plan-ocr-7.0.0/";
  const assets=["tesseract.min.js","worker.min.js","tesseract-core-lstm.js","tesseract-core-lstm.wasm","eng.traineddata.gz"];
  const needed="Prepare the picture reader once while connected. Your screenshot itself is not sent.";
  async function prepare(signal){
    if(!root.navigator?.serviceWorker?.controller||!root.caches)throw Error("Reopen BeyondRep online before preparing image reading.");
    const cache=await root.caches.open("rw-vendor");
    for(const asset of assets){
      if(signal?.aborted)throw Error("Image reading cancelled.");
      const path=base+asset;
      const cached=await cache.match(path);
      if(signal?.aborted)throw Error("Image reading cancelled.");
      if(!cached)await cache.add(new Request(path,{signal}));
    }
    if(signal?.aborted)throw Error("Image reading cancelled.");
  }
  async function ready(){
    try{
      if(!root.navigator?.serviceWorker?.controller||!root.caches)return false;
      const cache=await root.caches.open("rw-vendor");
      return (await Promise.all(assets.map(asset=>cache.match(base+asset)))).every(Boolean);
    }catch{return false;}
  }
  let client;
  function loadClient(){
    if(root.Tesseract?.createWorker)return Promise.resolve(root.Tesseract);
    if(client)return client;
    client=new Promise((resolve,reject)=>{
      const script=root.document.createElement("script");
      function fail(){script.remove();reject(Error("The local picture reader could not load. Reopen BeyondRep and try again."));}
      script.src=base+"tesseract.min.js";
      script.onload=()=>{if(root.Tesseract?.createWorker)resolve(root.Tesseract);else fail();};
      script.onerror=fail;
      root.document.head.appendChild(script);
    }).catch(error=>{client=null;throw error;});
    return client;
  }
  async function recognize(file,signal){
    await inspect(file);
    if(signal?.aborted)throw Error("Image reading cancelled.");
    const available=await ready();
    if(signal?.aborted)throw Error("Image reading cancelled.");
    if(!available)throw Error(needed);
    let worker,finished=false,timeout;
    async function close(w){try{await w?.terminate();}catch{}}
    let cancel;
    const deadline=new Promise((resolve,reject)=>{
      cancel=()=>reject(Error("Image reading cancelled."));
      signal?.addEventListener("abort",cancel,{once:true});
      timeout=setTimeout(()=>reject(Error("Image reading timed out. Try a smaller, clear screenshot.")),20000);
    });
    try{
      const run=(async()=>{
        const ocr=await loadClient();
        if(finished||signal?.aborted)throw Error("Image reading cancelled.");
        const w=await ocr.createWorker("eng",1,{workerPath:base+"worker.min.js",corePath:base+"tesseract-core-lstm.js",langPath:base.slice(0,-1),workerBlobURL:false,cacheMethod:"none",errorHandler:()=>{}});
        if(finished||signal?.aborted){await close(w);throw Error("Image reading cancelled.");}
        worker=w;
        await worker.setParameters({tessedit_pageseg_mode:"6"});
        if(finished||signal?.aborted)throw Error("Image reading cancelled.");
        const {data}=await worker.recognize(file);
        const text=String(data?.text||"").trim();
        if(!text||new TextEncoder().encode(text).length>64000)throw Error("No usable text was found. Try a clear screenshot or paste the text.");
        return text;
      })();
      return await Promise.race([run,deadline]);
    }finally{
      finished=true;clearTimeout(timeout);signal?.removeEventListener("abort",cancel);
      void close(worker);
    }
  }
  function mount(host,acceptText,{purpose="plan"}={}){
    if(!host||typeof acceptText!=="function")return;
    const history=purpose==="history";
    host.innerHTML=`<p class="small mute">${history?"Use a clear English PNG or JPEG of your workout, up to 2 MB. The picture stays on this device. The first use downloads a reader (about 5 MB). Not all layouts can be read.":"Use a clear English PNG or JPEG screenshot of the written plan template, up to 2 MB. The picture stays on this device. The first use downloads a reader (about 5 MB). This cannot read scans inside PDF files."}</p>
      <div class="row wrap"><button type="button" class="btn sm" id="planImagePrepare">Prepare picture reader</button>
      <button type="button" class="btn sm" id="planImageChoose">${history?"Choose a workout screenshot":"Choose a plan screenshot"}</button>
      <input type="file" id="planImageFile" accept=".png,.jpg,.jpeg,image/png,image/jpeg" hidden></div>
      <p class="small mute" id="planImageStatus" role="status"></p>
      <button type="button" class="btn sm" id="planImageZoom" aria-pressed="false" aria-controls="planImageFrame" hidden>Zoom screenshot</button>
      <div id="planImageFrame" role="region" aria-label="Screenshot preview. Scroll to inspect when zoomed." tabindex="0" style="max-height:62vh;overflow:auto" hidden>
      <img id="planImagePreview" alt="${history?"Workout screenshot you chose":"Training plan screenshot you chose"}" style="max-width:100%;max-height:340px;object-fit:contain"></div>
      <div id="planImageReview" class="stack" hidden><p class="small mute">Picture reading can misread even valid-looking numbers. Compare the full screenshot with the text below and fix any errors before continuing.</p>
      <label class="f">Text read from the picture<textarea id="planImageText" rows="7" maxlength="64000" spellcheck="false"></textarea></label>
      <label class="switch"><input type="checkbox" id="planImageChecked"> ${history?"I checked the workout date, exercises, sets, weights and units against the picture":"I checked the exercises, sets, reps, rest and units against the picture"}</label>
      <button type="button" class="btn sm" id="planImageUse" disabled>Use checked text</button></div>`;
    if(history){
      for(const el of host.querySelectorAll('[id^="planImage"]'))el.id=el.id.replace("planImage","historyImage");
      host.querySelector("#historyImageZoom").setAttribute("aria-controls","historyImageFrame");
    }
    const byId=id=>host.querySelector("#"+(history?id.replace("planImage","historyImage"):id)), prep=byId("planImagePrepare"), choose=byId("planImageChoose"), file=byId("planImageFile"), status=byId("planImageStatus"),
      pic=byId("planImagePreview"), frame=byId("planImageFrame"), zoom=byId("planImageZoom"), review=byId("planImageReview"), text=byId("planImageText"), checked=byId("planImageChecked"), use=byId("planImageUse");
    let reading=null,preparing=null,previewUrl=null;
    function zoomPicture(active){
      zoom.setAttribute("aria-pressed",String(active));
      zoom.textContent=active?"Fit screenshot":"Zoom screenshot";
      pic.style.width=active?Math.min(1600,Math.max(frame.clientWidth*2,pic.naturalWidth))+"px":"";
      pic.style.maxWidth=active?"none":"100%";pic.style.maxHeight=active?"none":"340px";
      frame.scrollTop=0;frame.scrollLeft=0;
    }
    zoom.onclick=()=>zoomPicture(zoom.getAttribute("aria-pressed")!=="true");
    function clearPicture(){
      zoomPicture(false);frame.hidden=zoom.hidden=true;pic.removeAttribute("src");
      if(previewUrl)root.URL.revokeObjectURL(previewUrl);
      previewUrl=null;
    }
    const observer=new MutationObserver(()=>{
      if(host.isConnected)return;
      reading?.abort();preparing?.abort();clearPicture();observer.disconnect();
    });
    observer.observe(root.document.body,{subtree:true,childList:true});
    prep.onclick=async()=>{
      if(preparing||reading)return;
      const c=preparing=new AbortController();
      prep.disabled=true;choose.disabled=true;status.textContent="Preparing the local picture reader…";
      try{await prepare(c.signal);if(host.isConnected)status.textContent="Picture reader ready for offline use.";}
      catch(error){if(host.isConnected)status.textContent=error.message||"Couldn’t prepare the picture reader.";}
      finally{preparing=null;if(host.isConnected)prep.disabled=choose.disabled=false;}
    };
    choose.onclick=()=>file.click();
    file.onchange=async()=>{
      const selected=file.files[0];file.value="";
      if(!selected)return;
      reading?.abort();clearPicture();
      const c=reading=new AbortController();
      review.hidden=true;text.value="";checked.checked=false;use.disabled=true;
      status.textContent="Reading text on this device…";
      try{
        await inspect(selected);
        if(!host.isConnected||reading!==c)return;
        if(!await ready())throw Error(needed);
        if(!host.isConnected||reading!==c)return;
        previewUrl=root.URL.createObjectURL(selected);pic.src=previewUrl;frame.hidden=zoom.hidden=false;
        const result=await recognize(selected,c.signal);
        if(!host.isConnected||reading!==c)return;
        text.value=result;review.hidden=false;status.textContent=history?"Check the extracted text before reviewing workout history.":"Check the extracted text before reviewing the plan.";
      }catch(error){if(host.isConnected&&reading===c)status.textContent=error.message||(history?"Couldn’t read the workout screenshot.":"Couldn’t read the plan screenshot.");}
      finally{if(reading===c)reading=null;}
    };
    const sync=()=>{use.disabled=!checked.checked||!text.value.trim();};
    checked.onchange=sync;text.oninput=()=>{checked.checked=false;sync();};
    use.onclick=()=>{
      if(use.disabled)return;
      const result=acceptText(text.value.trim());
      status.textContent=result||(history?"Review the unsaved workout before saving.":"Text copied to the unsaved plan. Review it before saving.");
    };
  }
  const api=Object.freeze({dimensions,inspect,prepare,ready,recognize,mount,maxBytes,maxHead,maxPixels,maxSide});
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWPlanImage=api;
})(typeof window==='undefined'?globalThis:window);
