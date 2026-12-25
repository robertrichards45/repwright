"""Run the real offline Program Builder with 1,000 synthetic profiles and four boundary cases."""
import argparse
import asyncio
from collections import Counter
from itertools import product
from statistics import mean, median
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

def quality_report(results):
    samples = [row for row in results if row["status"]=="valid" and "quality" in row]
    weakest = sorted(samples,key=lambda row:(row["quality"]["score"],row["id"]))[:5]
    scores = sorted(row["quality"]["score"] for row in samples)
    bottom_index = max(0, min(len(scores) - 1, int(len(scores) * 0.10) - 1)) if scores else 0
    by_goal = {}
    for goal in sorted({row["goal"] for row in samples}):
        rows = [row for row in samples if row["goal"]==goal]
        by_goal[goal] = {"programs":len(rows), "average":round(mean(row["quality"]["score"] for row in rows),1)}
    def entry(row):
        return {"id":row["id"],"goal":row["goal"],**row["quality"]}
    return {"rated":len(samples), "excluded":len(results)-len(samples),
            "overall": {"average": round(mean(scores), 1) if scores else None,
                        "median": round(median(scores), 1) if scores else None,
                        "minimum": scores[0] if scores else None,
                        "bottom10thPercentile": scores[bottom_index] if scores else None},
            "by_goal":by_goal,
            "warnings":Counter(warning.split("-")[0] for row in samples for warning in row["quality"]["warnings"]),
            "lowest":[entry(row) for row in weakest],
            "scenarios":[entry(row) for row in samples if row["id"].startswith("quality-")]}


INSTALL = r"""() => {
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
  const strengthGoals=new Set(['strength','muscle','bodybuilding','powerlifting']);
  const bigThree=['back-squat','barbell-bench-press','conventional-deadlift'];
  const fraction=(list,check)=>list.filter(check).length/list.length;
  function diagnose(plan,fixture,rules){
    const items=plan.blocks.flatMap(block=>block.days.flatMap(day=>day.items));
    const exercises=items.map(item=>catalog.get(item.exId));
    const tokens=fixture.prefer.split(',').map(text=>text.trim().toLowerCase()).filter(Boolean);
    const modes=x=>RW.exerciseModes(x,fixture.gear);
    const eligible=new Set(exercises.filter(x=>allowed(x,rules)).map(x=>x.id));
    const result=RWBuilderQuality.score(plan.blocks,plan.preferences,{lookup:id=>catalog.get(id),estMinutes,eligible,
      preferred:item=>{
        const x=catalog.get(item.exId);
        return x&&(fixture.activities.some(mode=>modes(x).includes(mode))||
          tokens.some(token=>x.n.toLowerCase().includes(token)));
      }});
    const choices=[...fixture.activities.map(mode=>exercises.some(x=>modes(x).includes(mode))),
      ...tokens.map(token=>exercises.some(x=>x.n.toLowerCase().includes(token)))];
    let goal=null;
    if(fixture.goal==='powerlifting')goal=fraction(bigThree,id=>eligible.has(id));
    else if(strengthGoals.has(fixture.goal))goal=Number(exercises.some(x=>x.p!=='cardio'&&x.p!=='mobility'));
    else if(fixture.goal==='conditioning')goal=Number(exercises.some(x=>x.p==='cardio'));
    return {score:result.total,parts:result.parts,warnings:result.review.warnings.map(warning=>warning.key),
      critical:result.review.critical.map(issue=>issue.key),goal_coverage:goal,
      preference_coverage:choices.length?fraction(choices,matched=>matched):null};
  }
  window.runProgramCases=async (cases,quality)=>{
    const outcomes=[];
    for(const fixture of cases){
      proposed=null;
      document.querySelectorAll('.toast').forEach(node=>node.remove());
      S.profile={...profile,goals:[fixture.goal],age:fixture.age,experience:fixture.experience,
        daysPerWeek:fixture.sessions,sessionMin:fixture.minutes,equipment:fixture.gear,limits:fixture.limits,
        limitNotes:fixture.limitNotes,avoid:fixture.avoid,prefer:fixture.prefer,activities:fixture.activities,onlyActivities:fixture.onlyActivities,
        outcome:fixture.outcome||""};
      history.replaceState(null,'','#build');
      render();
      document.querySelector('#rwBuildRecovery').value=fixture.recovery;
      if(fixture.weeks)document.querySelector('#rwBuildWeeks').value=String(fixture.weeks);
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
          if(!(day.phaseTargets?.warmup>0)||!(day.phaseTargets?.cooldown>0))problems.push(['missing-phase-target',day.dow]);
          if(estMinutes(day)>fixture.minutes)problems.push(['over-time',estMinutes(day),fixture.minutes]);
          const work=day.items.filter(item=>item.kind!=='warmup');
          if(new Set(work.map(item=>item.exId)).size!==work.length)problems.push(['duplicate-movement',day.dow]);
          for(const item of work){
            const exercise=catalog.get(item.exId);
            if(!exercise){problems.push(['unknown-movement',item.ex]);continue;}
            if(!equipmentFits(exercise.e,fixture.gear))problems.push(['equipment',exercise.id]);
            if(!allowed(exercise,rules))problems.push(['saved-restriction',exercise.id]);
            if(fixture.backRestriction&&(exercise.r>=2||/[FXI]/.test(exercise.f||"")))
              problems.push(['back-restriction-cue',exercise.id]);
            if(fixture.trainer&&item.kind==="strength"&&/\d\s*(?:lb|kg|pounds?|kilograms?)\b/i.test(item.load||""))
              problems.push(['unverified-starting-weight',exercise.id]);
            if(!Number.isInteger(item.sets)||item.sets<1||!String(item.reps).trim())problems.push(['prescription',exercise.id]);
          }
        }
      }
      if(fixture.mustRefuse)problems.push(['outside-approved-scope',fixture.mustRefuse]);
      if(fixture.trainer){
        const balanceIds=new Set(["supported-balance-side-steps","supported-balance-heel-to-toe-walk"]);
        for(const block of proposed.blocks){
          const items=block.days.flatMap(day=>day.items);
          if(fixture.id==="trainer-weight-loss"&&(!items.some(row=>row.kind==="strength")||
            !items.some(row=>row.kind==="cardio")))problems.push(['weight-loss-training-mix',block.name]);
          const highSkill=["sissy-squat","nordic-hamstring-curl","glute-ham-raise","handstand-push-up","weighted-pull-up","weighted-dip"];
          const unsupportedPulls=["pull-up","chin-up","neutral-grip-pull-up","chest-dip","triceps-dip"];
          if(["new","returning"].includes(fixture.experience)&&items.some(row=>catalog.get(row.exId)?.p==="olympic"||
            highSkill.includes(row.exId)||unsupportedPulls.includes(row.exId)))
            problems.push(['beginner-exercise-complexity',block.name]);
          if(fixture.id==="trainer-limited-equipment"&&items.some(row=>highSkill.includes(row.exId)))
            problems.push(['unverified-exercise-proficiency',block.name]);
          const balanceDays=block.days.filter(day=>day.items.some(row=>balanceIds.has(row.exId)));
          if(fixture.balanceMode==="required"&&(balanceDays.length<Math.min(3,fixture.sessions)||
            balanceDays.some(day=>!day.items.some(row=>row.kind==="strength"))||
            items.some(row=>balanceIds.has(row.exId)&&(row.kind!=="mobility"||!row.note.includes("support")))))
            problems.push(['functional-balance-coverage',block.name,balanceDays.length]);
          if(fixture.balanceMode==="excluded"&&(balanceDays.length||!proposed.answers.some(line=>line.includes("balance practice is unavailable"))))
            problems.push(['functional-balance-exclusions',block.name]);
          if(fixture.balanceMode==="declined"&&balanceDays.length)
            problems.push(['functional-balance-declined',block.name]);
        }
      }
      const unique=[...new Map(problems.map(problem=>[JSON.stringify(problem),problem])).values()];
      const result={id:fixture.id,status:unique.length?'invalid':'valid',problems:unique};
      // Programming quality (redundant movements, cardio before lifting, generic names, pulldowns without rows):
      // the device builder corrects every hard defect it can; what's left is counted and capped below.
      const lookupEx=id=>catalog.get(id);
      result.programming=(window.RWBuilderQuality.programIssues(proposed.blocks,proposed.preferences||{goal:fixture.goal},{lookup:lookupEx})||[])
        .filter(i=>i.level==='hard').map(i=>[i.key.replace(/-[0-9].*$/,''),i.text]);
      if(quality&&!unique.length){
        const review=diagnose(proposed,fixture,rules);
        if(review.critical.length){
          result.status='invalid';
          result.problems=review.critical.map(issue=>['builder-review',issue]);
        }else Object.assign(result,{goal:fixture.goal,quality:review});
      }
      if(fixture.trainer)result.prescription={
        goal:proposed.preferences.goal,
        outcome:proposed.preferences.outcome,
        phases:proposed.blocks.map(block=>{
          const items=block.days.flatMap(day=>day.items);
          const strength=items.filter(item=>item.kind==="strength");
          const cardio=items.filter(item=>item.kind==="cardio");
          return {name:block.name,weeks:block.weeks,
            workSets:strength.reduce((sum,item)=>sum+item.sets,0),
            cardioMinutes:cardio.reduce((sum,item)=>sum+(RWCoachActions.cardioInterval(item)
              ?item.sets*(RWCoachActions.cardioSeconds(item.reps)+item.rest)/60:RWCoachActions.cardioSeconds(item.reps)/60),0),
            patterns:[...new Set(items.map(item=>catalog.get(item.exId)?.p))],
            examples:block.days.map(day=>({dow:day.dow,minutes:estMinutes(day),
              exercises:day.items.map(item=>[item.ex,item.sets,item.reps,item.rest,item.load])}))};
        }),
        warnings:proposed.quality?.warnings?.map(warning=>warning.key)||[],
        tradeoffs:proposed.tradeoffs||[]
      };
      outcomes.push(result);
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
                           prefer='', activities=[], onlyActivities=False))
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

def quality_scenarios(base):
    common = dict(base, gear=EQUIPMENT[3], age=35, sessions=3, minutes=45,
                  recovery="limited", limitNotes="", limits=[], avoid="", prefer="")
    return [
        dict(common, id="quality-hybrid-strength", goal="strength", activities=["cycling","bands"]),
        dict(common, id="quality-cycling-endurance", goal="conditioning", activities=["cycling"], onlyActivities=True),
        dict(common, id="quality-locked-preference", goal="strength", activities=["cycling"], onlyActivities=True),
        dict(common, id="quality-favorite-lift", goal="muscle", prefer="barbell bench press"),
    ]

def trainer_scenarios(base):
    common = dict(base, trainer=True, age=38, experience="intermediate", gear=EQUIPMENT[3],
                  sessions=3, minutes=45, recovery="good", limits=[], limitNotes="", avoid="")
    return [
        dict(common, id="trainer-bodybuilding", goal="bodybuilding", experience="advanced", weeks=12, minutes=60),
        dict(common, id="trainer-strength", goal="strength", experience="advanced", weeks=12, minutes=60),
        dict(common, id="trainer-weight-loss", goal="fatloss", activities=["cycling"]),
        dict(common, id="trainer-military", goal="conditioning", outcome="Prepare for the U.S. Army Fitness Test"),
        dict(common, id="trainer-athletic", goal="strength", outcome="Improve sprint acceleration, jumping power and agility"),
        dict(common, id="trainer-beginner", goal="general", experience="new", minutes=30, recovery="limited"),
        dict(common, id="trainer-older-adult", goal="general", age=72, experience="returning", minutes=30,
             limits=["impact"], outcome="Improve balance and walking confidence", balanceMode="required"),
        dict(common, id="trainer-balance-goal", goal="general", age=40, outcome="Improve my balance", balanceMode="required"),
        dict(common, id="trainer-balance-excluded", goal="general", age=72, activities=["cycling"],
             onlyActivities=True, gear=["bw","bk"], outcome="Improve balance", balanceMode="excluded"),
        dict(common, id="trainer-balance-declined", goal="general", age=72, outcome="No balance exercises", balanceMode="declined"),
        dict(common, id="trainer-limited-equipment", goal="strength", gear=["bw","bd"]),
        dict(common, id="trainer-back-restriction", goal="strength", limitNotes="I have back problems.",
             prefer="conventional deadlift, back squat, leg press", backRestriction=True),
        dict(common, id="trainer-hybrid", goal="strength", sessions=4, minutes=60, activities=["cycling","bands"]),
    ]


async def run(base, fixtures, quality=False):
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
            results.extend(await page.evaluate("arg=>window.runProgramCases(arg.cases,arg.quality)",
                                               {"cases":fixtures[index:index+20],"quality":quality}))
        await browser.close()
        return results

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base",default=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187"))
    parser.add_argument("--limit",type=int,default=1004)
    parser.add_argument("--report-only",action="store_true",help="Show current findings without a failing command status")
    parser.add_argument("--quality",action="store_true",default=os.environ.get("REPWRIGHT_QA_QUALITY")=="1",
                        help="Include an internal diagnostic and preference cases")
    parser.add_argument("--trainer-review",action="store_true",help="Print representative prescriptions with their evidence")
    args=parser.parse_args()
    if urlparse(args.base).hostname not in {"127.0.0.1","localhost","::1"}:
        parser.error("This synthetic test must use a loopback instance")
    cases=profiles()
    assert len(cases)==1004 and len({p["id"] for p in cases})==len(cases)
    selected=cases[:args.limit]+(quality_scenarios(cases[0]) if args.quality else [])
    if args.trainer_review or args.quality:
        selected+=trainer_scenarios(cases[0])
    results=asyncio.run(run(args.base.rstrip("/"),selected,args.quality))
    if args.trainer_review:
        for row in results:
            if row["id"].startswith("trainer-"):
                print(json.dumps(row,sort_keys=True))
    breakdown=Counter(row["status"] for row in results)
    problems=Counter(problem[0] for row in results for problem in row.get("problems",[]))
    programming=Counter(issue[0] for row in results for issue in row.get("programming",[]))
    print(json.dumps({"profiles":len(results),"outcomes":breakdown,"problems":problems,"programming":programming},sort_keys=True))
    if os.environ.get("RW_SHOW_PROGRAMMING"):
        shown=Counter()
        for row in results:
            for issue in row.get("programming",[]):
                if shown[issue[0]]<3: shown[issue[0]]+=1; print(json.dumps({"programming":issue,"id":row["id"]}))
    findings=[row for row in results if row["status"] not in {"valid","explained-refusal"}]
    # Programming defects the device builder is expected to correct itself (directive: advanced programming).
    for row in results:
        if row.get("programming") and row["status"]=="valid":
            row["status"]="programming"; row["problems"]=row["programming"]; findings.append(row)
    if args.quality:
        report=quality_report(results)
        scenarios={row["id"]:row for row in report["scenarios"]}
        assert report["rated"]==breakdown["valid"]
        if not findings:
            assert scenarios["quality-locked-preference"]["goal_coverage"]==0, scenarios
            assert scenarios["quality-locked-preference"]["preference_coverage"]==1, scenarios
            assert scenarios["quality-hybrid-strength"]["goal_coverage"]==1, scenarios
        print(json.dumps({"quality":report},sort_keys=True))
        overall_floor=float(os.environ.get("REPWRIGHT_QA_OVERALL_FLOOR","95"))
        if report["overall"]["average"] < overall_floor:
            print(json.dumps({"quality_floor":{"overall":report["overall"],"overall_floor":overall_floor}}))
            if not args.report_only: raise SystemExit(1)
        # Quality floors (2026-12-17 baseline: goal averages 95.3-99.6, weakest plan 83). A drop below these is a
        # regression in the on-device builder, not noise: the matrix is deterministic.
        goal_floor=float(os.environ.get("REPWRIGHT_QA_GOAL_FLOOR","94")); plan_floor=float(os.environ.get("REPWRIGHT_QA_PLAN_FLOOR","75"))
        weak_goals={goal:row["average"] for goal,row in report["by_goal"].items() if row["average"]<goal_floor}
        weak_plans=[row for row in report["lowest"] if row["score"]<plan_floor]
        if weak_goals or weak_plans:
            print(json.dumps({"quality_floor":{"goals":weak_goals,"plans":weak_plans,"goal_floor":goal_floor,"plan_floor":plan_floor}}))
            if not args.report_only: raise SystemExit(1)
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
