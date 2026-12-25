"""Isolated browser acceptance: real Coach program writer + real IndexedDB; no AI calls."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
src = (ROOT / "public/app.js").read_text(encoding="utf-8")
db = (ROOT / "public/db.js").read_text(encoding="utf-8")

def between(start, end):
    i = src.index(start)
    return src[i:src.index(end, i)]

code = """
let CHAT=[], coachCompound=null, coachCapture=null, coachReplay=false, coachChangeBusy=false, coachChangeQuestion=null;
let ACTIVE=null, editBuf=null, planEditSaving=false, PROGS={};
const COACH_TOOL_NAMES=new Set(), coachChangeHandlers=new Map(), coachChangeId=()=>crypto.randomUUID();
const coachAutoApplies=()=>false, coachWorkoutTraceText=()=>false, coachRecentRedFlag=()=>null, coachRedFlagHoldText=()=>'';
const pendingCoachChange=()=>CHAT.findLast(m=>m.change?.status==='pending')?.change || null;
const route=()=>'coach', render=()=>{}, toast=()=>{}, noteIncident=()=>{}, diagRecord=()=>{};
const coachRunCompoundNext=async()=>{};
const coachPost=async(q,content,extra={})=>{const m={role:'assistant',content,...extra};CHAT.push(m);return m;};
""" + between("let coachConfirmInFlight=null;", "// Hybrid model routing") + between(
    "async function offerCoachChange(q, proposal, apply, say = null)", "async function undoCoachChange(id)"
) + between("function releaseUntouchedPlanDraft(programId)", "async function coachSessionWrite(") + between(
    "function snapshot(p, label)", "const {cardioSeconds,cardioInterval}"
)

with sync_playwright() as p:
    kind = os.environ.get("REPWRIGHT_BROWSER", "chromium")
    executable = os.environ.get("REPWRIGHT_BROWSER_EXECUTABLE")
    engine = getattr(p, kind)
    browser = engine.launch(**({"executable_path": executable} if executable else {}))
    context = browser.new_context()
    page = context.new_page()
    page.route("https://beyondrep-test.invalid/**", lambda route: route.fulfill(status=200, content_type="text/html", body="<html><body></body></html>"))
    page.goto("https://beyondrep-test.invalid/")
    page.add_script_tag(content=db)
    page.add_script_tag(content=code)
    result = page.evaluate("""async () => {
      const assert=(condition,message)=>{if(!condition)throw Error(message);};
      const initial={id:"pressure",name:"Pressure plan",weeksTotal:1,blocks:[{weeks:[1],days:[{dow:1,name:"Push",items:[{exId:"bench-press",sets:3}]}]}],revisions:[]};
      await RWDB.put("programs",initial.id,initial); PROGS[initial.id]=initial;
      for(let i=1;i<=26;i++){
        const expected=JSON.stringify(PROGS[initial.id]);
        const blocks=JSON.parse(expected).blocks;
        blocks[0].days[0].items[0].sets=3+(i%4);
        await offerCoachChange("edit", {title:"Program adjustment "+i}, async()=>{
          const r=await coachProgramWrite(initial.id,expected,blocks,"Pressure adjustment "+i);
          return r.ok?{ok:true,message:"Saved adjustment "+i,undo:{type:"program",programId:initial.id,after:JSON.stringify(r.stored)}}:r;
        });
        const card=CHAT.at(-1).change;
        assert((await confirmCoachChange(card.id)).ok,"confirmation "+i);
        const saved=await RWDB.get("programs",initial.id);
        assert(card.status==="saved","card "+i);
        assert(JSON.stringify(saved)===JSON.stringify(PROGS[initial.id]),"display/store parity "+i);
        assert(saved.blocks[0].days[0].items[0].sets===3+(i%4),"actual mutation "+i);
        assert(saved.revisions.length===i,"revision "+i);
      }
      return await RWDB.get("programs",initial.id);
    }""")
    page.reload()
    page.add_script_tag(content=db)
    restored = page.evaluate('RWDB.get("programs","pressure")')
    assert restored == result, "saved plan changed on reload"
    assert len(restored["revisions"]) == 26
    print("PASS: 26 actual Coach program writes, 26 independent IndexedDB readbacks, 26 revisions, reload verified")
    browser.close()
