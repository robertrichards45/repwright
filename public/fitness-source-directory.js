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
    {id:'lapd',group:'Law enforcement example',title:'Los Angeles Police Department applicant PAT',
      url:'https://www.joinlapd.com/pat',
      note:'This example applies to LAPD applicants. Ask your own agency for its current protocol and thresholds.'}
  ].map(row=>Object.freeze({...row,...(row.update?{update:Object.freeze(row.update)}:{})}));
  const entries=Object.freeze(rows);
  const anchors=Object.freeze(Object.fromEntries(rows.map(({id,url})=>[id,url])));
  const templateExpires='2027-03-07';
  const actualDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  const templateCurrent=date=>actualDate(date)&&date>=checkedOn&&date<=templateExpires;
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
  const api=Object.freeze({checkedOn,entries,anchors,templateCurrent,coastGuardRecruitingTemplate});
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWFitnessSources=api;
})(typeof window==='undefined'?globalThis:window);
