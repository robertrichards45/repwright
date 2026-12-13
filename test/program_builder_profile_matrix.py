"""Run the real offline Program Builder with 1,000 synthetic profiles and four boundary cases."""
import argparse
import asyncio
from collections import Counter
from itertools import product
import json
import os
from urllib.parse import urlparse

from playwright.async_api import async_playwright

GOALS = ("general", "fatloss", "muscle", "bodybuilding", "strength", "powerlifting", "conditioning", "consistency")
EXPERIENCE = ("new", "returning", "intermediate", "advanced", "professional")
EQUIPMENT = (
    ("bw",),
    ("db", "bn", "bd"),
    ("bb", "rk", "bn", "db", "pb", "bk"),
    ("bb", "rk", "bn", "db", "pb", "cb", "lp", "mc", "kb", "bd", "bk", "tm", "rw", "el"),
    ("bw", "bk"),
)
AVAILABILITY = ((1, 15), (2, 30), (3, 45), (4, 60), (6, 90))

INSTALL = """() => {
  const {S,PROGS}=window.__rw.state;
  const profile=structuredClone(S.profile);
  const equipmentFits=(expression,gear)=>!expression||expression.split('|').some(group=>
    group.split('+').every(required=>required==='bw'||gear.includes(required)));
  const catalog=new Map(RW.EX_RAW.map(([n,m,s,e,p,r,f])=>{
    const id=n.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
    return [id,{id,n,m,s,e,p,r,f}];
  }));
  const put=RWDB.put;
  let proposed=null;
  RWDB.put=(store,key,value)=>{
    if(store!=='programs')return put(store,key,value);
    proposed=structuredClone(value);
    return Promise.resolve();
  };
  window.runProgramCases=async cases=>{
    const outcomes=[];
    for(const fixture of cases){
      proposed=null;
      document.querySelectorAll('.toast').forEach(node=>node.remove());
      S.profile={...profile,goals:[fixture.goal],age:fixture.age,experience:fixture.experience,
        daysPerWeek:fixture.sessions,sessionMin:fixture.minutes,equipment:fixture.gear,limits:fixture.limits,
        limitNotes:fixture.limitNotes,avoid:fixture.avoid,activities:fixture.activities,onlyActivities:fixture.onlyActivities};
      history.replaceState(null,'','#build');
      render();
      document.querySelector('#rwBuildRecovery').value=fixture.recovery;
      const weekdays=[...document.querySelectorAll('[data-rw-weekday]:checked')].map(input=>Number(input.value)).sort();
      document.querySelector('[data-premium=buildRules]').click();
      await Promise.resolve();
      await Promise.resolve();
      const save=document.querySelector('[data-premium=savePlanLater]');
      if(!save){
        const message=document.querySelector('.toast')?.textContent.trim()||'';
        const expected=fixture.expectedRefusal && new RegExp(fixture.expectedRefusal,'i').test(message);
        outcomes.push({id:fixture.id,status:expected?'explained-refusal':'unexpected-refusal',message});
        continue;
      }
      save.click();
      await Promise.resolve();
      await Promise.resolve();
      if(!proposed){
        outcomes.push({id:fixture.id,status:'missing-save',message:document.querySelector('.toast')?.textContent.trim()});
        continue;
      }
      delete PROGS[proposed.id];
      const problems=[];
      const weeks=proposed.blocks.flatMap(block=>block.weeks).sort((a,b)=>a-b);
      if(JSON.stringify(weeks)!==JSON.stringify(Array.from({length:proposed.weeksTotal},(_,i)=>i+1)))
        problems.push(['week-coverage']);
      const rules=trainingProfile(proposed,S.profile);
      for(const block of proposed.blocks){
        if(JSON.stringify(block.days.map(day=>day.dow).sort())!==JSON.stringify(weekdays))
          problems.push(['weekdays',block.name]);
        for(const day of block.days){
          if(!day.items.length)problems.push(['empty-day',day.dow]);
          if(estMinutes(day)>fixture.minutes)problems.push(['over-time',estMinutes(day),fixture.minutes]);
          const work=day.items.filter(item=>item.kind!=='warmup');
          if(new Set(work.map(item=>item.exId)).size!==work.length)problems.push(['duplicate-movement',day.dow]);
          for(const item of work){
            const exercise=catalog.get(item.exId);
            if(!exercise){problems.push(['unknown-movement',item.ex]);continue;}
            if(!equipmentFits(exercise.e,fixture.gear))problems.push(['equipment',exercise.id]);
            if(!allowed(exercise,rules))problems.push(['saved-restriction',exercise.id]);
            if(!Number.isInteger(item.sets)||item.sets<1||!String(item.reps).trim())problems.push(['prescription',exercise.id]);
          }
        }
      }
      if(fixture.mustRefuse)problems.push(['outside-approved-scope',fixture.mustRefuse]);
      const unique=[...new Map(problems.map(problem=>[JSON.stringify(problem),problem])).values()];
      outcomes.push({id:fixture.id,status:unique.length?'invalid':'valid',problems:unique});
    }
    return outcomes;
  };
}"""

def profiles():
    result = []
    for i, (goal, experience, gear, (sessions, minutes)) in enumerate(product(GOALS, EXPERIENCE, EQUIPMENT, AVAILABILITY)):
        result.append(dict(id=f"profile-{i:04d}", goal=goal, experience=experience, gear=gear, sessions=sessions, minutes=minutes,
                           age=(18, 25, 36, 47, 60, 68, 76)[i % 7], limits=["impact"] if i % 7 == 0 else [],
                           limitNotes="Lower back restrictions" if i % 11 == 0 else "",
                           avoid="bench press" if i % 13 == 0 else "", recovery=("unknown", "good", "limited")[i % 3],
                           activities=[], onlyActivities=False))
    boundary = dict(result[0], goal="general", experience="intermediate", gear=EQUIPMENT[3], minutes=45,
                    sessions=3, recovery="good", limitNotes="", avoid="", limits=[], age=30)
    result.extend([
        dict(boundary, id="minor", age=16, mustRefuse="generic adult program for a minor", expectedRefusal="adults|minor"),
        dict(boundary, id="pregnancy", limitNotes="Currently pregnant", mustRefuse="pregnancy requires a reviewed programming pathway", expectedRefusal="pregnancy or postpartum"),
        dict(boundary, id="rehabilitation", limitNotes="Looking for rehabilitation after a recent injury",
             mustRefuse="injury rehabilitation requires a reviewed programming pathway", expectedRefusal="injury rehabilitation"),
        dict(boundary, id="impossible-cycling", gear=["bw"], activities=["cycling"], onlyActivities=True,
             mustRefuse="cycling only with no bicycle available", expectedRefusal="no exercises match"),
    ])
    return result

async def run(base, fixtures):
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        context = await browser.new_context(viewport={"width":390,"height":844},timezone_id="America/New_York",service_workers="block")
        async def route(handler):
            url=handler.request.url
            if url==base+"/api/health":
                return await handler.fulfill(json={"ok":True,"ai":False,"passcode":False})
            if handler.request.method=="GET" and url.startswith(base+"/") and "/api/" not in url:
                return await handler.continue_()
            await handler.abort()
        await context.route("**/*",route)
        page=await context.new_page()
        await page.goto(base+"/#build")
        await page.wait_for_function("()=>!!window.__rw?.state.S && !!document.querySelector('#rwBuildRecovery')")
        await page.evaluate(INSTALL)
        results=[]
        for index in range(0,len(fixtures),20):
            results.extend(await page.evaluate("cases=>window.runProgramCases(cases)",fixtures[index:index+20]))
        await browser.close()
        return results

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base",default=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187"))
    parser.add_argument("--limit",type=int,default=1004)
    parser.add_argument("--report-only",action="store_true",help="Show current findings without a failing command status")
    args=parser.parse_args()
    if urlparse(args.base).hostname not in {"127.0.0.1","localhost","::1"}:
        parser.error("This synthetic test must use a loopback instance")
    cases=profiles()
    assert len(cases)==1004 and len({p["id"] for p in cases})==len(cases)
    results=asyncio.run(run(args.base.rstrip("/"),cases[:args.limit]))
    breakdown=Counter(row["status"] for row in results)
    problems=Counter(problem[0] for row in results for problem in row.get("problems",[]))
    print(json.dumps({"profiles":len(results),"outcomes":breakdown,"problems":problems},sort_keys=True))
    findings=[row for row in results if row["status"] not in {"valid","explained-refusal"}]
    examples={}
    for row in findings:
        for problem in row.get("problems",[[row["status"]]]):
            examples.setdefault(problem[0],row)
    for reason,row in examples.items():
        print(json.dumps({"example":reason,**row},ensure_ascii=True))
    if findings and not args.report_only:
        raise SystemExit(1)

if __name__=="__main__":
    main()
