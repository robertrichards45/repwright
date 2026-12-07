/* External agency references only. No automatic scoring or eligibility decisions. */
(function(root){
  'use strict';
  const checkedOn='2026-12-07';
  const rows=[
    {id:'usmc',group:'Military',title:'Marine Corps PFT / CFT',
      url:'https://www.fitness.marines.mil/Training/PFT-CFT/Fitness-Test-Standards/',
      note:'Read the test-specific tables and any policy for your MOS and test date.',
      update:{label:'Marine Corps PFT policy update',url:'https://www.marines.mil/News/Press-Releases/Press-Release-Display/Article/4363803/marine-corps-announces-updated-physical-fitness-standards/'}},
    {id:'army',group:'Military',title:'Army Fitness Test',
      url:'https://www.army.mil/aft/',
      note:'Confirm which assessment and standards apply to your role, component, and date.',
      update:{label:'Army physical fitness policy update',url:'https://api.army.mil/e2/c/downloads/2026/04/29/858da01e/cft-army-directive.pdf'}},
    {id:'navy',group:'Military',title:'Navy Physical Readiness Program',
      url:'https://www.mynavyhr.navy.mil/Support-Services/Culture-Resilience/Physical-Readiness/Guides/',
      note:'Check the current Guide 5A or 5B and confirm which applies.'},
    {id:'airforce',group:'Military',title:'Air Force fitness assessment',
      url:'https://www.af.mil/Fitness/',
      note:'Check the fitness program page for current scoring sheets and amendments.'},
    {id:'spaceforce',group:'Military',title:'Space Force fitness guidance',
      url:'https://www.spaceforce.mil/DesktopModules/ArticleCS/Print.aspx?Article=4371955&ModuleId=1015&PortalId=2',
      note:'Review Guardian-specific guidance; do not assume the Air Force tables apply.'},
    {id:'coastguard',group:'Military',title:'Coast Guard recruiting fitness standards',
      url:'https://www.gocoastguard.com/get-started/eligibility-requirements',
      note:'This is recruiting guidance, not a duty-specific or service-wide score table.'},
    {id:'fbi',group:'Law enforcement examples',title:'FBI Special Agent physical requirements',
      url:'https://www.fbijobs.gov/special-agents/physical-requirements',
      note:'This is for the Special Agent applicant PFT, not a standard for all FBI roles or other agencies.',
      update:{label:'FBI PFT self-evaluation form (PDF)',url:'https://www.fbijobs.gov/file-repository/pft-self-evaluation-form.pdf/download'}},
    {id:'lapd',group:'Law enforcement examples',title:'Los Angeles Police Department applicant PAT',
      url:'https://www.joinlapd.com/pat',
      note:'This example applies to LAPD applicants. Ask your own agency for its current protocol and thresholds.'}
  ].map(row=>Object.freeze({...row,...(row.update?{update:Object.freeze(row.update)}:{})}));
  const entries=Object.freeze(rows);
  // Direct reading links, not scoring snapshots or aliases for the cached reference checks.
  const marineDocs=Object.freeze([
    {label:"Marine Corps order: PFT chapter (MCO 6100.13A)",url:"https://www.marines.mil/Portals/1/Publications/MCO%206100.13A%20W%20ADMIN%20CH-5%20%28SECURED%29.pdf?ver=_Cd9D-v4wfAiMrAXq3Y-Mw%3D%3D#page=25"},
    {label:"PFT applicability notice (MARADMIN 613/25)",url:"https://www.marines.mil/News/Messages/Messages-Display/Article/4363582/advance-notification-of-changes-to-the-marine-corps-physical-fitness-test-and-b/"},
    {label:"Marine Corps Human Performance Branch notices",url:"https://www.fitness.marines.mil/"}
  ].map(item=>Object.freeze(item)));
  const anchors=Object.freeze(Object.fromEntries(rows.map(({id,url})=>[id,url])));
  // A listed supporting document is a separate reference, never a substitute for the landing page.
  const referenceAnchors=Object.freeze({...anchors,...Object.fromEntries(rows.filter(r=>r.update).map(r=>[r.id+'-update',r.update.url]))});
  const aliases=Object.freeze({
    usmc:'USMC Marines US Marine Corps',
    army:'AFT ACFT US Army',
    navy:'Navy PRT PFA USN',
    airforce:'USAF Airforce AF PT',
    spaceforce:'USSF Spaceforce Guardian',
    coastguard:'USCG Coastguard',
    fbi:'Federal Bureau of Investigation',
    lapd:'LAPD police law enforcement'
  });
  function searchEntries(raw=''){
    if(typeof raw!=='string')return [];
    const tokens=value=>value.toLowerCase().match(/[a-z0-9]+/g)||[];
    const find=tokens(raw.slice(0,120));
    return entries.filter(e=>{
      const fields=tokens([e.title,e.group,e.note,e.update?.label,aliases[e.id],...(e.id==='usmc'?marineDocs.map(doc=>doc.label):[])].join(' '));
      return find.every(word=>fields.some(field=>field.startsWith(word)));
    });
  }
  const templateExpires='2027-03-07';
  const actualDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  const templateCurrent=date=>actualDate(date)&&date>=checkedOn&&date<=templateExpires;
  // Format-only starter. Do not guess the applicable scoring category or minimums.
  function marineGeneralPracticeDraft(firstEvent,date){
    if(!templateCurrent(date))throw Error('Recheck the Marine Corps references before using the practice starter.');
    if(!["pull","push"].includes(firstEvent))throw Error('Choose the first event your test administrator confirmed.');
    const pull=firstEvent==="pull";
    return {label:`Marine Corps PFT practice (${pull?"pull-ups":"push-ups"})`,mode:"pass-fail",sourceId:"usmc",checkedOn,events:[
      {label:pull?"Pull-ups":"Push-ups",unit:"rep",direction:"at-least",minimum:"",
        protocol:"Enter only the repetitions that meet the applicable administrator-confirmed test protocol."},
      {label:"Forearm plank",unit:"s",direction:"at-least",minimum:"",
        protocol:"Enter elapsed seconds under the applicable test protocol."},
      {label:"3-mile run",unit:"s",direction:"at-most",minimum:"",
        protocol:"Enter elapsed seconds for the three-mile course under the applicable test protocol."}
    ]};
  }
  function coastGuardRecruitingTemplate(category,date){
    if(!templateCurrent(date))throw Error('Recheck the Coast Guard source before using these prefilled thresholds.');
    if(!['male','female'].includes(category))throw Error('Select the scoring category your recruiter specified.');
    const male=category==='male';
    return {label:`Coast Guard recruiting practice (${male?'male':'female'} category)`,mode:'pass-fail',sourceId:'coastguard',checkedOn,events:[
      {label:'Push-ups',unit:'rep',direction:'at-least',minimum:male?29:15,protocol:`One-minute test using recruiter-confirmed form rules. Source reviewed ${checkedOn}: ${anchors.coastguard}.`},
      {label:'Forearm plank',unit:'s',direction:'at-least',minimum:male?78:69,protocol:'Enter elapsed seconds for a timed forearm plank using recruiter-confirmed rules.'},
      {label:'1.5-mile run',unit:'s',direction:'at-most',minimum:male?749:905,protocol:'Enter total seconds for 1.5 miles using the recruiter-confirmed course and rules.'}
    ]};
  }
  // Thresholds from May 2026 FBI PFT self-evaluation, pages 3–4. For timed points, easier bounds are first.
  const fbiRanges=Object.freeze({
    male:{pull:[2,4,6,8,10,12,14,16,18,20],sprint:[55,52.4,51,49.4,47.9,46,44.9,43.9,42.9,41.9,40.9],
      push:[20,30,33,40,44,50,54,57,61,65,71],run:[809,744,734,694,669,634,614,594,574,559,539]},
    female:{pull:[1,2,3,4,5,6,7,8,9,10],sprint:[67.4,64.9,62.4,59.9,57.4,55.9,53.9,52.9,51.9,50.9,49.9],
      push:[5,14,19,22,27,30,33,36,39,42,45],run:[899,839,814,779,749,716,694,674,665,644,634]}
  });
  function fbiApplicantPracticeTemplate(category,date){
    if(!templateCurrent(date))throw Error('Recheck the FBI form before using these prefilled thresholds.');
    if(!Object.hasOwn(fbiRanges,category))throw Error('Select the scoring category confirmed by your applicant coordinator.');
    const range=fbiRanges[category],source=entries.find(x=>x.id==='fbi').update.url;
    const event=(label,unit,direction,thresholds,protocol,defaultPoints=-2,firstPoints=0)=>({
      label,unit,direction,minimum:thresholds[1-firstPoints],protocol,defaultPoints,
      bandText:thresholds.map((threshold,i)=>threshold+','+(i+firstPoints)).join('\n')
    });
    return {label:`FBI Special Agent PFT practice (${category} category)`,mode:'points',passPoints:10,sourceId:'fbi',checkedOn,events:[
      event('Pull-ups or chin-ups','rep','at-least',range.pull,`Record valid untimed repetitions using the FBI applicant protocol. May 2026 form reviewed ${checkedOn}: ${source}`,0,1),
      event('300-meter sprint','s','at-most',range.sprint,'Record the published timing in seconds to one decimal place. Follow the applicant coordinator’s protocol.'),
      event('Push-ups','rep','at-least',range.push,'Record valid untimed repetitions using the FBI applicant protocol.'),
      event('1.5-mile run','s','at-most',range.run,'Enter whole seconds (for example, 12:24 is 744 seconds). Use the course and protocol confirmed for your test.')
    ]};
  }
  const api=Object.freeze({checkedOn,entries,anchors,referenceAnchors,searchEntries,marineDocs,templateCurrent,marineGeneralPracticeDraft,coastGuardRecruitingTemplate,fbiApplicantPracticeTemplate});
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWFitnessSources=api;
})(typeof window==='undefined'?globalThis:window);
