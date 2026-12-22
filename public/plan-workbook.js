/* Offline import of single- and multi-worksheet Excel (.xlsx) workbooks. Never executes macros or formulas. */
(function(root){
  'use strict';
  const maxFile=5*1024*1024, maxXml=2*1024*1024, maxEntries=256, maxRowsPerSheet=1000, maxCols=52;
  const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const docRel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageRel='http://schemas.openxmlformats.org/package/2006/relationships';
  const typeNS='http://schemas.openxmlformats.org/package/2006/content-types';
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const children=(node,local)=>[...(node?.children||[])].filter(n=>n.localName===local&&(!node.namespaceURI||!n.namespaceURI||n.namespaceURI===node.namespaceURI));
  const fail=(message='The workbook format is unsupported or corrupted. Save the training plan as .xlsx, CSV, or TSV.')=>{throw Error(message);};
  const normalPart=name=>/^(?:\[Content_Types\]\.xml|[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)$/.test(name)
    &&!name.split('/').some(x=>x==='.'||x==='..');

  function parseXmlFallback(str){
    // Minimal strict XML parser for Node/headless test environments without DOMParser.
    const decodeEnt=s=>s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g,(_,e)=>{
      if(e==='lt')return '<';if(e==='gt')return '>';if(e==='amp')return '&';if(e==='quot')return '"';if(e==='apos')return "'";
      return e.startsWith('#x')?String.fromCodePoint(parseInt(e.slice(2),16)):String.fromCodePoint(parseInt(e.slice(1),10));
    });
    const makeEl=(tagName,attrs,nsMap)=>{
      const idx=tagName.indexOf(':');
      const prefix=idx>=0?tagName.slice(0,idx):'';
      const localName=idx>=0?tagName.slice(idx+1):tagName;
      const namespaceURI=nsMap[prefix]||'';
      return {
        tagName,localName,namespaceURI,attrs,children:[],textContent:'',
        getAttribute(name){return Object.prototype.hasOwnProperty.call(this.attrs,name)?this.attrs[name]:null;},
        getAttributeNS(ns,local){
          for(const [k,v] of Object.entries(this.attrs)){
            const i=k.indexOf(':');
            if(i>=0&&k.slice(i+1)===local&&(nsMap[k.slice(0,i)]===ns||!ns))return v;
            if(i<0&&!ns&&k===local)return v;
          }
          return null;
        },
        getElementsByTagNameNS(_ns,local){
          const out=[];
          const walk=n=>{for(const c of n.children){if(c.localName===local)out.push(c);walk(c);}};
          walk(this);return out;
        },
      };
    };
    const rootNode=makeEl('root',{},{});
    const stack=[{el:rootNode,nsMap:{}}];
    const tok=/<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    const attrRe=/([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    const clean=str.replace(/^\uFEFF/,'').replace(/<\?[\s\S]*?\?>/g,'').replace(/<!--[\s\S]*?-->/g,'');
    let m;
    while((m=tok.exec(clean))){
      if(m[5]!=null){
        const cur=stack[stack.length-1].el;
        const txt=decodeEnt(m[5]);
        cur.textContent+=txt;
        continue;
      }
      const isClose=!!m[1], tag=m[2], rawAttrs=m[3]||'', selfClose=!!m[4];
      if(isClose){
        if(stack.length<=1||stack[stack.length-1].el.tagName!==tag)fail('Corrupted XML in workbook.');
        const popped=stack.pop().el;
        if(stack.length>1)stack[stack.length-1].el.textContent+=popped.textContent;
        continue;
      }
      const parentNs=stack[stack.length-1].nsMap;
      const nsMap={...parentNs};
      const attrs={};
      let am;attrRe.lastIndex=0;
      while((am=attrRe.exec(rawAttrs))){
        const k=am[1], v=decodeEnt(am[2]!=null?am[2]:am[3]||'');
        attrs[k]=v;
        if(k==='xmlns')nsMap['']=v;
        else if(k.startsWith('xmlns:'))nsMap[k.slice(6)]=v;
      }
      const el=makeEl(tag,attrs,nsMap);
      stack[stack.length-1].el.children.push(el);
      if(!selfClose)stack.push({el,nsMap});
    }
    if(stack.length!==1||rootNode.children.length!==1)fail('Corrupted XML in workbook.');
    return rootNode.children[0];
  }

  function zip(data){
    const bytes=data instanceof Uint8Array?data:new Uint8Array(data), size=bytes.length;
    const buf=bytes.buffer, baseOffset=bytes.byteOffset;
    if(size<22||size>maxFile)fail('Choose an Excel workbook up to 5 MB.');
    const v=new DataView(buf,baseOffset,size), n=p=>v.getUint16(p,true), u=p=>v.getUint32(p,true);
    let end=-1;
    for(let i=size-22;i>=Math.max(0,size-65557);i--)if(u(i)===0x06054b50&&i+22+n(i+20)===size){end=i;break;}
    if(end<0||n(end+4)||n(end+6)||n(end+8)!==n(end+10))fail();
    const count=n(end+10),start=u(end+16);
    if(!count||count>maxEntries||start+u(end+12)!==end)fail();
    const parts=new Map(), ranges=[];
    let cursor=start,total=0;
    for(let i=0;i<count;i++){
      if(cursor+46>end||u(cursor)!==0x02014b50)fail();
      const pathSize=n(cursor+28), extra=n(cursor+30), comment=n(cursor+32);
      const flags=n(cursor+8), method=n(cursor+10), crc=u(cursor+16);
      const compressed=u(cursor+20), raw=u(cursor+24), local=u(cursor+42);
      if(cursor+46+pathSize+extra+comment>end||n(cursor+34)||(flags&~0x80e)||![0,8].includes(method)
         ||raw>maxXml||(total+=raw)>maxFile*3||local+30>start)fail();
      const name=decoder.decode(bytes.subarray(cursor+46,cursor+46+pathSize));
      if(!normalPart(name)||parts.has(name.toLowerCase()))fail();
      if(/(?:vba|externallinks|embeddings|activex|querytables|connections|pivotcache)/i.test(name))fail('Use a plain Excel workbook without macros, external data or embedded objects.');
      if(u(local)!==0x04034b50||n(local+6)!==flags||n(local+8)!==method||n(local+26)!==pathSize)fail();
      const offset=local+30+pathSize+n(local+28);
      if(offset+compressed>start||decoder.decode(bytes.subarray(local+30,local+30+pathSize))!==name)fail();
      if(!(flags&8)&&(u(local+14)!==crc||u(local+18)!==compressed||u(local+22)!==raw))fail();
      ranges.push([local,offset+compressed]);
      parts.set(name.toLowerCase(),{method,crc,raw,data:bytes.subarray(offset,offset+compressed)});
      cursor+=46+pathSize+extra+comment;
    }
    if(cursor!==end)fail();
    ranges.sort((a,b)=>a[0]-b[0]);
    if(ranges.some((range,i)=>i&&range[0]<ranges[i-1][1]))fail();
    return parts;
  }

  function crcOf(data){
    let c=0xffffffff;
    for(const n of data){
      c^=n;
      for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);
    }
    return (c^0xffffffff)>>>0;
  }

  async function xml(parts,name,tag,ns){
    const entry=parts.get(name.toLowerCase());
    if(!entry)fail();
    let bytes=entry.data;
    if(entry.method===8){
      if(typeof DecompressionStream==='function'){
        const stream=new DecompressionStream('deflate-raw');
        const compressed=new ReadableStream({start(controller){controller.enqueue(bytes);controller.close();}});
        const reader=compressed.pipeThrough(stream).getReader();
        const out=new Uint8Array(entry.raw);let received=0;
        try{
          for(;;){
            const {value,done}=await reader.read();
            if(done)break;
            if(received+value.byteLength>out.length){await reader.cancel();fail();}
            out.set(value,received);received+=value.byteLength;
          }
          if(received!==out.length)fail();
        }finally{reader.releaseLock();}
        bytes=out;
      }else if(typeof require==='function'){
        bytes=new Uint8Array(require('node:zlib').inflateRawSync(bytes));
      }else{
        fail('This browser can’t open compressed Excel files. Save the sheet as CSV or TSV instead.');
      }
    }
    if(bytes.length!==entry.raw||crcOf(bytes)!==entry.crc)fail();
    const data=decoder.decode(bytes);
    if(/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(data))fail();
    if(typeof DOMParser==='function'){
      const doc=new DOMParser().parseFromString(data,'application/xml');
      if(doc.documentElement?.localName!==tag||doc.documentElement.namespaceURI!==ns
        ||doc.getElementsByTagNameNS('*','parsererror').length)fail();
      return doc.documentElement;
    }
    const docEl=parseXmlFallback(data);
    if(docEl.localName!==tag||(ns&&docEl.namespaceURI&&docEl.namespaceURI!==ns))fail();
    return docEl;
  }

  function targetPath(rel,directory=''){
    if(!rel||rel.getAttribute('TargetMode'))fail();
    const target=rel.getAttribute('Target')||'';
    const path=target.startsWith('/')?target.slice(1):directory+target;
    if(!normalPart(path))fail();
    return path;
  }

  function literal(el){
    if(el.children.length)fail();
    return String(el.textContent||'').replace(/[\r\n]+/g,' ').replace(/[\u0000-\u0008\u000b-\u001f]/g,'').slice(0,1000);
  }

  function stringCell(el){
    return [...(el.children||[])].flatMap(n=>n.localName==='t'?[literal(n)]:n.localName==='r'?children(n,'t').map(literal):[]).join('');
  }

  function colLettersToIndex(letters){
    let idx=0;
    for(let i=0;i<letters.length;i++)idx=idx*26+(letters.charCodeAt(i)-64);
    return idx-1;
  }

  async function extractWorkbook(data){
    const parts=zip(data);
    const types=await xml(parts,'[Content_Types].xml','Types',typeNS);
    if(!children(types,'Override').some(el=>el.getAttribute('PartName')==='/xl/workbook.xml'
      &&el.getAttribute('ContentType')==='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'))fail();
    const packageLinks=children(await xml(parts,'_rels/.rels','Relationships',packageRel),'Relationship');
    const workbooks=packageLinks.filter(el=>el.getAttribute('Type')===docRel+'/officeDocument');
    if(packageLinks.some(el=>el.getAttribute('TargetMode'))||workbooks.length!==1||targetPath(workbooks[0])!=='xl/workbook.xml')fail();
    const workbook=await xml(parts,'xl/workbook.xml','workbook',main);
    const layout=children(workbook,'sheets'), allSheets=layout.flatMap(x=>children(x,'sheet'));
    const visibleSheets=allSheets.filter(s=>[null,'','visible'].includes(s.getAttribute('state')));
    if(!visibleSheets.length)fail('The workbook has no visible worksheets.');
    const links=children(await xml(parts,'xl/_rels/workbook.xml.rels','Relationships',packageRel),'Relationship');
    if(links.some(el=>el.getAttribute('TargetMode')))fail('Remove external workbook links, or save the sheet as CSV or TSV.');
    const shared=links.filter(el=>el.getAttribute('Type')===docRel+'/sharedStrings');
    if(shared.length>1)fail();
    const sharedPath=shared.length?targetPath(shared[0],'xl/'):'';
    if(sharedPath&&!/^xl\/[A-Za-z0-9_.-]+\.xml$/.test(sharedPath))fail();
    const strings=sharedPath?children(await xml(parts,sharedPath,'sst',main),'si').map(stringCell):[];

    const extracted=[];
    const warnings=[];
    for(let sIdx=0;sIdx<visibleSheets.length;sIdx++){
      const sh=visibleSheets[sIdx];
      const sheetName=sh.getAttribute('name')||`Sheet ${sIdx+1}`;
      const id=sh.getAttributeNS(docRel,'id');
      const match=links.filter(el=>el.getAttribute('Id')===id&&el.getAttribute('Type')===docRel+'/worksheet');
      if(match.length!==1)continue;
      const sheetPath=targetPath(match[0],'xl/');
      if(!/^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(sheetPath))fail();
      const sheet=await xml(parts,sheetPath,'worksheet',main);
      const grid=children(sheet,'sheetData'), lines=grid.flatMap(x=>children(x,'row'));
      if(lines.some(line=>['1','true'].includes(line.getAttribute('hidden'))))
        fail('Unhide all rows on visible worksheets before importing so the review reflects the entire plan.');
      if(!grid.length||lines.length>maxRowsPerSheet){
        warnings.push(`Worksheet "${sheetName}" exceeded ${maxRowsPerSheet} rows and was truncated.`);
      }
      const rows=[];
      let formulaWithoutValue=0;
      for(const line of lines.slice(0,maxRowsPerSheet)){
        const rowIndex=Number(line.getAttribute('r'));
        const rowCells=[];
        for(const cell of children(line,'c')){
          const addr=/^([A-Z]{1,2})([1-9]\d{0,3})$/.exec(cell.getAttribute('r')||'');
          if(!addr||(rowIndex&&Number(addr[2])!==rowIndex))continue;
          const column=colLettersToIndex(addr[1]);
          if(column<0||column>=maxCols)continue;
          const type=cell.getAttribute('t');
          const hasFormula=children(cell,'f').length>0;
          const values=children(cell,type==='inlineStr'?'is':'v');
          if(!values.length){
            if(hasFormula)formulaWithoutValue++;
            continue;
          }
          let value=type==='inlineStr'?stringCell(values[0]):literal(values[0]);
          if(type==='s'){
            if(!/^\d+$/.test(value)||Number(value)>=strings.length)continue;
            value=strings[Number(value)];
          }else if(type==='b'){
            value=value==='1'?'TRUE':'FALSE';
          }
          while(rowCells.length<=column)rowCells.push('');
          rowCells[column]=String(value).trim();
        }
        if(rowCells.some(v=>v!==''))rows.push(rowCells);
      }
      if(formulaWithoutValue>0){
        warnings.push(`Worksheet "${sheetName}" contained ${formulaWithoutValue} formula cell(s) without cached values.`);
      }
      if(rows.length)extracted.push({name:sheetName,index:sIdx,rows});
      else warnings.push(`Worksheet "${sheetName}" was empty and skipped.`);
    }
    if(!extracted.length)fail('All worksheets in this Excel workbook were empty.');
    return {sheets:extracted,warnings};
  }

  async function toRows(data){
    const wb=await extractWorkbook(data);
    if(wb.sheets.length!==1){
      fail('This workbook has multiple worksheets; use multi-sheet workbook review.');
    }
    const quote=value=>'"'+String(value??'').replaceAll('"','""')+'"';
    const maxW=Math.max(...wb.sheets[0].rows.map(r=>r.length));
    return wb.sheets[0].rows.map(row=>{
      const padded=[...row];
      while(padded.length<maxW)padded.push('');
      return padded.map(quote).join(',');
    }).join('\n');
  }

  const api={toRows,extractWorkbook,maxFile};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWPlanWorkbook=api;
})(typeof window==='undefined'?globalThis:window);
