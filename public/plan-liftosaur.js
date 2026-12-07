/* Read a fixed subset of Liftosaur's published program text export without running Liftoscript. */
(function(root){
  'use strict';
  const maxBytes=64000,maxPrograms=20,maxWeeks=12,maxRows=240;
  const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const heading=['weeks','day','workout','exercise','sets','reps or time','rest seconds','load','notes'];
  const errors={
    format:'Choose a Liftosaur “Export all programs to text file” export. Workout history and backups are not supported here.',
    unsupported:'This exercise needs fixed sets, fixed reps or a rep range, and explicit rest in seconds. Progression scripts, special set types, exercise references and percentages cannot be imported.'
  };
  const quote=v=>'"'+String(v).replaceAll('"','""')+'"';
  const readError=(at,message)=>{throw Error('Line '+at+': '+message);};
  function list(raw){
    if(typeof raw!=='string'||new TextEncoder().encode(raw).length>maxBytes)throw Error('Choose a program text export up to 64 KB.');
    const sections=[];
    for(const [i,rawLine] of raw.replace(/^\uFEFF/,'').split(/\r?\n/).entries()){
      const line=rawLine.trim(),at=i+1;if(!line)continue;
      const label=/^={7}\s+(.{1,80})\s+={7}$/.exec(line);
      if(label){
        if(sections.length>=maxPrograms)throw Error('Choose a file with up to 20 programs.');
        const name=label[1].trim();if(!name)readError(at,"This program title is blank.");
        sections.push({name:label[1].trim(),lines:[]});
      }else{
        if(!sections.length)readError(at,errors.format);
        sections.at(-1).lines.push({line,at});
      }
    }
    if(!sections.length)throw Error(errors.format);
    return sections;
  }
  const benchAliases=new Map([['bench press','Barbell bench press'],['bench press, barbell','Barbell bench press']]);
  function workoutRow(line,at){
    const parts=line.split('/').map(s=>s.trim());
    const rawName=parts[0],ex=benchAliases.get(rawName.toLowerCase())||rawName;
    if(parts.length<2||parts.length>3||!ex||ex.length>120||/[{}[\]<>`]/.test(ex))readError(at,errors.unsupported);
    const m=/^(\d{1,2})\s*x\s*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?(?:\s+(\d{1,4}(?:\.\d{1,2})?)\s*(lb|kg))?(?:\s+(\d{1,3})\s*s)?$/i.exec(parts[1]);
    let rest=m?.[6];
    if(!m)readError(at,errors.unsupported);
    if(parts.length===3){
      const trail=/^(\d{1,3})\s*s$/i.exec(parts[2]);
      if(rest!==undefined||!trail)readError(at,errors.unsupported);
      rest=trail[1];
    }
    if(rest===undefined)readError(at,'Rest is not specified. Enter the intended seconds in Liftosaur or use the BeyondRep CSV template.');
    return {ex,sets:m[1],reps:m[2]+(m[3]?'-'+m[3]:''),rest,load:m[4]?m[4]+' '+m[5].toLowerCase():''};
  }
  function plan(section){
    if(!Array.isArray(section?.lines)||!section.lines.length)throw Error('The selected program has no exercises.');
    const weeks=[],labels=new Map();let week=null,day=null,count=0;
    for(const {line,at} of section.lines){
      const dayHeading=/^##\s+(.{1,80})$/.exec(line);
      if(dayHeading){
        if(!week||day&&!day.items.length)readError(at,'Each workout day needs a week and at least one exercise.');
        const label=dayHeading[1].trim(),key=label.toLowerCase();
        if(!label||week.days.length>=7||week.days.some(d=>d.key===key))readError(at,'Use up to seven uniquely named workout days in each week.');
        if(!labels.has(key)&&labels.size>=14)readError(at,'Choose a program with no more than 14 distinct day names.');
        labels.set(key,labels.get(key)||label);day={key,label,at,items:[]};week.days.push(day);continue;
      }
      const weekHeading=/^#\s+Week\s+(\d{1,2})$/i.exec(line);
      if(weekHeading){
        const number=Number(weekHeading[1]);
        if(number!==weeks.length+1||number>maxWeeks||week&&(!week.days.length||!day?.items.length))readError(at,'Use consecutive, nonempty weeks starting at Week 1 (up to 12).');
        weeks.push(week={number,days:[]});day=null;continue;
      }
      if(!day||day.items.length>=24||count>=maxRows||line.startsWith('//'))readError(at,'Add fixed exercise rows under a named day. This importer can’t carry over descriptions, scripts or advanced entries.');
      day.items.push(workoutRow(line,at));count++;
    }
    if(!day?.items.length)throw Error('The last workout day has no exercises.');
    return {name:section.name,weeks,labels:[...labels].map(([key,label])=>({key,label}))};
  }
  function toCsv(draft,assignments){
    if(!(assignments instanceof Map))throw Error('Choose the weekday for each workout day.');
    const rows=[heading.join(',')];
    for(const week of draft.weeks){
      const taken=new Set();
      for(const day of week.days){
        const chosen=assignments.get(day.key);
        if(!weekdays.includes(chosen))readError(day.at,'Choose the intended weekday for this workout.');
        if(taken.has(chosen))readError(day.at,'Choose a different weekday for each workout in the same week.');
        taken.add(chosen);
        for(const item of day.items)rows.push([week.number,chosen,day.label,item.ex,item.sets,item.reps,item.rest,item.load,''].map(quote).join(','));
      }
    }
    const result=rows.join('\n');
    if(new TextEncoder().encode(result).length>maxBytes)throw Error('The converted plan exceeds 64 KB. Choose a smaller program.');
    return result;
  }
  function mount(host,acceptText){
    if(!host||typeof acceptText!=="function")return;
    host.innerHTML=`<p class="small mute">In Liftosaur, use “Export all programs to text file.” Choose one fixed-set plan, then pick the intended weekdays. BeyondRep does not connect to your account or run Liftoscript. Workout history, scripts, RPE, percentages and other advanced parts are not imported.</p>
      <button type="button" class="btn sm" id="liftChoose">Choose a Liftosaur text file</button>
      <input type="file" id="liftFile" accept=".txt,text/plain" hidden>
      <p class="small mute" id="liftStatus" role="status"></p>
      <div id="liftReview" hidden>
        <label class="f">Liftosaur program<select id="liftProgram"></select></label>
        <div class="stack" id="liftDays"></div>
        <button type="button" class="btn sm" id="liftUse" disabled>Use this plan text</button>
      </div>`;
    const byId=id=>host.querySelector("#"+id), choose=byId("liftChoose"),file=byId("liftFile"),status=byId("liftStatus"),
      review=byId("liftReview"),program=byId("liftProgram"),days=byId("liftDays"),use=byId("liftUse");
    let sections=[],selected=null,fields=[],rev=0;
    function option(value,label){const item=root.document.createElement("option");item.value=value;item.textContent=label;return item;}
    function drawProgram(){
      selected=null;fields=[];days.replaceChildren();use.disabled=true;status.textContent="";
      if(program.value==="")return;
      try{selected=plan(sections[Number(program.value)]);}
      catch(error){status.textContent=error.message;return;}
      const hint=root.document.createElement("p");hint.className="small mute";
      hint.textContent="Name the weekday for each workout. No dates or weekday choices are inferred.";
      days.appendChild(hint);
      for(const {key,label} of selected.labels){
        const group=root.document.createElement("label"), field=root.document.createElement("select");
        group.className="f";group.appendChild(root.document.createTextNode(label+" weekday"));
        field.append(option("","Choose a weekday"),...weekdays.map(d=>option(d,d)));
        fields.push({key,field});
        field.onchange=()=>{use.disabled=fields.some(({field})=>!field.value);};
        group.appendChild(field);days.appendChild(group);
      }
    }
    choose.onclick=()=>file.click();
    file.onchange=async()=>{
      const selectedFile=file.files[0];file.value="";
      if(!selectedFile)return;
      const attempt=++rev;
      review.hidden=true;program.replaceChildren();sections=[];drawProgram();
      if(!/\.txt$/i.test(selectedFile.name)||!selectedFile.size||selectedFile.size>maxBytes){
        status.textContent="Choose a Liftosaur program text file up to 64 KB.";return;
      }
      try{
        const raw=new TextDecoder("utf-8",{fatal:true}).decode(await selectedFile.arrayBuffer());
        if(attempt!==rev||!host.isConnected)return;
        sections=list(raw);
        program.append(option("","Choose a program"),...sections.map((p,i)=>option(String(i),p.name)));
        review.hidden=false;
        if(sections.length===1){program.value="0";drawProgram();}
        else status.textContent="Choose which program to preview.";
      }catch(error){
        if(attempt===rev&&host.isConnected)status.textContent=error instanceof TypeError?"Choose a UTF-8 Liftosaur text export.":error.message;
      }
    };
    program.onchange=drawProgram;
    use.onclick=()=>{
      if(use.disabled||!selected)return;
      try{
        const raw=toCsv(selected,new Map(fields.map(({key,field})=>[key,field.value])));
        status.textContent=acceptText(raw,selected.name)||"Copied to the unsaved plan. Review every value before saving.";
      }catch(error){status.textContent=error.message;}
    };
  }
  const api=Object.freeze({maxBytes,list,plan,toCsv,mount,weekdays});
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWLiftosaurPlan=api;
})(typeof window==='undefined'?globalThis:window);
