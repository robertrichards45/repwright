/* Offline import of one plain Excel worksheet. It never runs spreadsheet code. */
(function(root){
  'use strict';
  const maxFile=1048576, maxXml=384000, maxEntries=48;
  const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const docRel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageRel='http://schemas.openxmlformats.org/package/2006/relationships';
  const typeNS='http://schemas.openxmlformats.org/package/2006/content-types';
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const children=(node,local)=>[...node.children].filter(n=>n.localName===local&&n.namespaceURI===node.namespaceURI);
  const fail=(message='The workbook format is unsupported. Save the training-plan sheet as CSV or TSV instead.')=>{throw Error(message);};
  const normalPart=name=>/^(?:\[Content_Types\]\.xml|[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)$/.test(name)
    &&!name.split('/').some(x=>x==='.'||x==='..');
  function zip(data){
    const bytes=new Uint8Array(data), size=bytes.length;
    if(size<22||size>maxFile)fail('Choose an Excel workbook up to 1 MB.');
    const v=new DataView(data), n=(p)=>v.getUint16(p,true), u=(p)=>v.getUint32(p,true);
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
         ||raw>maxXml||(total+=raw)>maxFile||local+30>start)fail();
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
      let stream;
      try{stream=new DecompressionStream('deflate-raw');}
      catch{fail('This browser can’t open compressed Excel files. Save the training-plan sheet as CSV or TSV instead.');}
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
    }
    if(bytes.length!==entry.raw||crcOf(bytes)!==entry.crc)fail();
    const data=decoder.decode(bytes);
    if(/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(data))fail();
    const doc=new DOMParser().parseFromString(data,'application/xml');
    if(doc.documentElement?.localName!==tag||doc.documentElement.namespaceURI!==ns
      ||doc.getElementsByTagNameNS('*','parsererror').length)fail();
    return doc.documentElement;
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
    const value=el.textContent;
    if(value.length>1000||/[\r\n\u0000-\u0008\u000b-\u001f]/.test(value))fail('Use single-line values only in the training-plan sheet.');
    return value;
  }
  function stringCell(el){
    if([...el.children].some(n=>n.namespaceURI!==main||!['t','r','rPh','phoneticPr'].includes(n.localName)))fail();
    return [...el.children].flatMap(n=>n.localName==='t'?[literal(n)]:n.localName==='r'?children(n,'t').map(literal):[]).join('');
  }
  async function toRows(data){
    const parts=zip(data);
    const types=await xml(parts,'[Content_Types].xml','Types',typeNS);
    if(!children(types,'Override').some(el=>el.getAttribute('PartName')==='/xl/workbook.xml'
      &&el.getAttribute('ContentType')==='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'))fail();
    const packageLinks=children(await xml(parts,'_rels/.rels','Relationships',packageRel),'Relationship');
    const workbooks=packageLinks.filter(el=>el.getAttribute('Type')===docRel+'/officeDocument');
    if(packageLinks.some(el=>el.getAttribute('TargetMode'))||workbooks.length!==1||targetPath(workbooks[0])!=='xl/workbook.xml')fail();
    const workbook=await xml(parts,'xl/workbook.xml','workbook',main);
    const layout=children(workbook,'sheets'), sheets=layout.flatMap(x=>children(x,'sheet'));
    if(layout.length!==1||sheets.length!==1||![null,'visible'].includes(sheets[0].getAttribute('state')))
      fail('Use a workbook with one visible training-plan sheet, or save that sheet as CSV or TSV.');
    const links=children(await xml(parts,'xl/_rels/workbook.xml.rels','Relationships',packageRel),'Relationship');
    if(links.some(el=>el.getAttribute('TargetMode')))fail('Remove external workbook links, or save the sheet as CSV or TSV.');
    const id=sheets[0].getAttributeNS(docRel,'id');
    const match=links.filter(el=>el.getAttribute('Id')===id&&el.getAttribute('Type')===docRel+'/worksheet');
    const sheetPath=match.length===1?targetPath(match[0],'xl/'):'';
    if(!/^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(sheetPath))fail();
    const sheet=await xml(parts,sheetPath,'worksheet',main);
    if(sheet.getElementsByTagNameNS(main,'f').length)fail('Use plain values, not formulas, in the training-plan sheet.');
    if(['mergeCells','hyperlinks','drawing','oleObjects'].some(tag=>children(sheet,tag).length))fail();
    if(children(sheet,'cols').flatMap(n=>children(n,'col')).some(n=>['1','true'].includes(n.getAttribute('hidden'))))
      fail('Unhide all training-plan columns before importing.');
    const shared=links.filter(el=>el.getAttribute('Type')===docRel+'/sharedStrings');
    if(shared.length>1)fail();
    const sharedPath=shared.length?targetPath(shared[0],'xl/'):'';
    if(sharedPath&&!/^xl\/[A-Za-z0-9_.-]+\.xml$/.test(sharedPath))fail();
    const strings=sharedPath?children(await xml(parts,sharedPath,'sst',main),'si').map(stringCell):[];
    if(strings.length>3000)fail();
    const grid=children(sheet,'sheetData'), lines=grid.flatMap(x=>children(x,'row'));
    if(grid.length!==1||lines.length>241)fail();
    let width=0, lastRow=0;
    const rows=[];
    for(const line of lines){
      const rowIndex=Number(line.getAttribute('r'));
      if(!Number.isInteger(rowIndex)||rowIndex<=lastRow||rowIndex>241)fail('Use no more than 240 training-plan rows under the headings.');
      lastRow=rowIndex;
      if(['1','true'].includes(line.getAttribute('hidden')))fail('Unhide all training-plan rows before importing.');
      const row=Array(11).fill(''), occupied=new Set();
      for(const cell of children(line,'c')){
        const addr=/^([A-K])([1-9]\d{0,2})$/.exec(cell.getAttribute('r')||'');
        if(!addr||Number(addr[2])!==rowIndex)fail('Use only the columns from the BeyondRep template.');
        const column=addr[1].charCodeAt(0)-65;
        if(occupied.has(column))fail();
        occupied.add(column);
        const type=cell.getAttribute('t'), values=children(cell,type==='inlineStr'?'is':'v');
        if(values.length>1)fail();
        if(!values.length)continue;
        let value=type==='inlineStr'?stringCell(values[0]):literal(values[0]);
        if(type==='s'){
          if(!/^\d{1,4}$/.test(value)||Number(value)>=strings.length)fail();
          value=strings[Number(value)];
        }else if(![null,'n','inlineStr','str'].includes(type))fail('Use text or numbers in the training-plan sheet.');
        row[column]=value;
      }
      if(row.some(v=>v.trim())){
        if(!width)width=row[10].trim()?11:9;
        if(row.slice(width).some(v=>v.trim()))fail('Use only the columns from the BeyondRep template.');
        rows.push(row.slice(0,width));
      }
    }
    if(!rows.length)fail('The training-plan sheet is empty.');
    const quote=value=>'"'+value.replaceAll('"','""')+'"';
    return rows.map(row=>row.map(quote).join(',')).join('\n');
  }
  root.RWPlanWorkbook={toRows,maxFile};
})(window);
