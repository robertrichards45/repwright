/* Read only selectable text laid out as the training-plan template. Never render or run PDF actions. */
(function(root){
  'use strict';
  const base='/vendor/pdf-6.5.438/';
  const main=base+'pdf.min.mjs', worker=base+'pdf.worker.min.mjs';
  const maxFile=2*1024*1024,maxPages=4,maxRows=240,maxItems=5500,maxText=64000;
  const labels=['weeks','day','workout','exercise','sets','reps or time','rest seconds','load','notes'];
  const extended=[...labels,'warm-up minutes','cool-down minutes'];
  const formatError='Use a selectable PDF with the BeyondRep template headings on every page. Scans, wrapped rows, and other PDF layouts aren’t supported.';
  const fail=(msg=formatError)=>{throw Error(msg);};
  const normalized=s=>s.trim().toLowerCase().replace(/\s+/g,' ');
  function groupedLines(items){
    if(!Array.isArray(items)||items.length>maxItems)fail();
    const positioned=[], lines=[];
    for(const i of items){
      if(typeof i?.str!=='string'||!i.str.trim())continue;
      const [a,b,c,d,x,y]=i.transform||[];
      if([a,b,c,d,x,y,i.width].some(v=>!Number.isFinite(v))||Math.abs(b)>.15||Math.abs(c)>.15||a<=0||d<=0||
          i.width<0||i.str.length>550||/[\r\n\u0000-\u001f]/.test(i.str))fail();
      positioned.push({text:i.str.trim(),x,y,end:x+i.width});
    }
    positioned.sort((a,b)=>b.y-a.y||a.x-b.x);
    for(const item of positioned){
      const line=lines.at(-1);
      if(!line||line.y-item.y>1.8)lines.push({y:item.y,items:[item]});
      else line.items.push(item);
      if(lines.length>maxRows+1)fail('The PDF contains more than 240 table rows.');
    }
    return lines.map(l=>l.items.sort((a,b)=>a.x-b.x));
  }
  function headerBounds(row,keys){
    if(!row)return null;
    const bounds=[];let next=0;
    for(const key of keys){
      if(!row[next])return null;
      const x=row[next].x;
      if(bounds.length&&x-bounds.at(-1)<10)return null;
      let label='';
      while(next<row.length){
        label=normalized(label+' '+row[next++].text);
        if(label===key)break;
        if(!key.startsWith(label+' '))return null;
      }
      if(label!==key)return null;
      bounds.push(x);
    }
    return next===row.length?bounds:null;
  }
  function cellsFor(items,bounds){
    const col=bounds.map(()=>[]);
    for(const item of items){
      let k=bounds.length-1;while(k>=0&&item.x<bounds[k]-1.5)k--;
      if(k<0||(k+1<bounds.length&&item.end>bounds[k+1]+0.5))fail();
      const prior=col[k].at(-1);
      if(prior&&item.x<prior.end-1)fail();
      col[k].push(item);
    }
    const cells=col.map(parts=>parts.map(p=>p.text).join(' '));
    if(cells.slice(0,7).some(v=>!v))fail('The PDF has a missing or wrapped required cell. Use the original CSV or Excel sheet if available.');
    return cells;
  }
  function parsePages(pages){
    if(!Array.isArray(pages)||!pages.length||pages.length>maxPages)fail('Choose a template PDF with no more than four pages.');
    let headers,rows=[],chars=0;
    for(const items of pages){
      const lines=groupedLines(items);
      const wide=headerBounds(lines[0],extended);
      const narrow=wide?null:headerBounds(lines[0],labels);
      const bounds=wide||narrow, current=wide?extended:labels;
      if(!bounds||(headers&&headers.length!==current.length))fail();
      headers=current;
      for(const row of lines.slice(1)){
        if(rows.length>=maxRows)fail('The PDF contains more than 240 table rows.');
        const cells=cellsFor(row,bounds);
        chars+=cells.join(',').length+1;
        if(chars>maxText)fail('The PDF table is too long. Shorten the plan and try again.');
        rows.push(cells);
      }
    }
    if(!rows.length)fail('No exercise rows were found under the PDF headings.');
    const quote=cell=>'"'+cell.replaceAll('"','""')+'"';
    return [headers,...rows].map(row=>row.map(quote).join(',')).join('\n');
  }
  async function prepare(){
    if(!root.navigator?.serviceWorker?.controller||!root.caches)
      fail('Reopen BeyondRep online before preparing the PDF reader for offline use.');
    const cache=await root.caches.open('rw-vendor');
    for(const url of [main,worker])if(!(await cache.match(url)))await cache.add(url);
    await import(main);
  }
  async function readerAvailable(){
    // A cold offline import() can cache the failed module load in the current page.
    // Check both modules first so reconnecting can recover without losing the draft.
    if(root.navigator?.onLine!==false)return true;
    try{return !!(await root.caches?.match(main))&&!!(await root.caches?.match(worker));}
    catch{return false;}
  }
  async function toRows(data,signal){
    if(!(data instanceof ArrayBuffer)||data.byteLength<8||data.byteLength>maxFile)fail('Choose a PDF up to 2 MB.');
    const signature=new Uint8Array(data,0,5);
    if(String.fromCharCode(...signature)!=='%PDF-')fail('That file isn’t a readable PDF.');
    let task=null,timer=null;
    const abort=()=>{void task?.destroy().catch(()=>{});};
    if(signal?.aborted)fail('PDF reading cancelled.');
    signal?.addEventListener('abort',abort,{once:true});
    try{
      const readerError='The PDF reader needs its first download. Connect once or use CSV, TSV or Excel instead.';
      if(!await readerAvailable())fail(readerError);
      let pdf;
      try{pdf=await import(main);}catch{fail(readerError);}
      if(signal?.aborted)fail('PDF reading cancelled.');
      pdf.GlobalWorkerOptions.workerSrc=worker;
      task=pdf.getDocument({data:new Uint8Array(data),enableScripting:false,isEvalSupported:false,enableXfa:false,disableFontFace:true,
        useWorkerFetch:false,useWasm:false,stopAtErrors:true,disableRange:true,disableStream:true,disableAutoFetch:true});
      task.onPassword=()=>{abort();};
      const deadline=new Promise((resolve,reject)=>{timer=setTimeout(()=>{reject(Error('PDF reading timed out. Export the original table as CSV or Excel.'));abort();},12000);});
      const work=(async()=>{
        let doc;
        try{doc=await task.promise;}catch{fail('Couldn’t open this PDF. Use an unlocked, selectable PDF or the original CSV or Excel sheet.');}
        if(!Number.isInteger(doc.numPages)||doc.numPages<1||doc.numPages>maxPages)fail('Choose a template PDF with no more than four pages.');
        const pages=[];
        for(let page=1;page<=doc.numPages;page++){
          const pageRef=await doc.getPage(page);
          const contents=await pageRef.getTextContent({includeMarkedContent:false});
          if(contents.items.length>maxItems)fail('This PDF page contains too much text.');
          pages.push(contents.items);
        }
        return parsePages(pages);
      })();
      return await Promise.race([work,deadline]);
    }finally{
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      await task?.destroy().catch(()=>{});
    }
  }
  const api={toRows,prepare,parsePages,maxFile};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWPlanPdf=api;
})(typeof window==='undefined'?globalThis:window);
