"""Release gate: moving a populated account to a new install loses nothing (Sideloadly build -> TestFlight -> App
Store, reinstall, new phone; the backup file is platform-independent, so the same file restores on Android).

A device with six months of training is seeded: 2 plans with an active plan, 120 workouts with personal records and
private notes, 60 meal days, body measurements, profile, Coach memory, favorites, kept-out exercises, custom
exercises, a 40-message Coach conversation, reminders and an unfinished workout. The backup is made from Settings,
restored on a new install through Settings with the defaults, and every record is compared. Restoring the same
file again adds nothing (no duplicates). Restoring onto a phone that already has its own data merges without
replacing anything that phone has. Confirmed data loss fails this suite. Synthetic data, no network."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

SEED = """async () => {
  const day = 864e5, now = Date.now();
  const S = window.__rw.state.S;
  const ex = ['barbell-bench-press','back-squat','conventional-deadlift','seated-cable-row','lat-pulldown-wide-grip'];
  let mem = [];
  for (const [text, kind] of [['Left knee gets cranky on deep lunges','limit'],['Prefers morning workouts','preference'],['Training for a spring 10K','goal']])
    mem = RWMemory.add(mem, {text, kind, source:'you'}).list;
  const plan = (id, name) => ({id, name, weeksTotal:8, source:'Built on this device', desc:'4 sessions per week',
    blocks:[{name:'Foundation', note:'', weeks:[1,2,3,4,5,6,7,8], days:[1,3,5].map(dow => ({dow, name:`Day ${dow}`,
      items:[{ex:'Barbell bench press', exId:'barbell-bench-press', kind:'strength', sets:3, reps:'5–8', rest:150, load:'', note:''},
             {ex:'Back squat', exId:'back-squat', kind:'strength', sets:3, reps:'5–8', rest:150, load:'', note:''}]}))}], revisions:[]});
  await RWDB.put('programs', 'plan-strength', plan('plan-strength', 'Strength block'));
  await RWDB.put('programs', 'plan-summer', plan('plan-summer', 'Summer cut'));
  for (let i = 0; i < 120; i++) {
    const start = now - (i + 1) * 1.5 * day, id = `w-${i}`, w = 135 + (120 - i);
    await RWDB.put('sessions', id, {id, name:`Workout ${i}`, programId:'plan-strength', wk:1, dow:1, start, end:start + 55 * 60e3,
      volumeLb: w * 5 * 3, setCount:3, source:'repwright',
      exercises:[{uid:`u${i}`, exId:ex[i % 5], name:ex[i % 5], kind:'strength',
        sets:[1,2,3].map(n => ({id:`s${i}-${n}`, t:'n', w:String(w), u:'lb', r:'5', done:true}))}],
      prs: i % 10 === 0 ? [{exId:ex[i % 5], kind:'e1rm', value:w * 1.17}] : [],
      ...(i % 7 === 0 ? {overallFeedback:{version:1, note:`Private note ${i}: felt strong`}} : {})});
  }
  // A warm-up can be the only recorded activity; a cooldown is recorded
  // after genuine work, with no additional working sets attributed to it.
  for (const [id, phase, minutes] of [['w-0', 'warmup', 3], ['w-1', 'cooldown', 5]]) {
    const session = await RWDB.get('sessions', id);
    const warmup = phase === 'warmup';
    const at = warmup ? session.start + minutes * 60e3 : session.end;
    const prePost = RWWorkoutPhases.change(warmup ? {exercises:[]} : session,
      {phase, action:'performed', minutes, category:'general'}, at);
    await RWDB.put('sessions', id, {...session, prePost, ...(warmup ?
      {end:at, volumeLb:0, setCount:0, exercises:[], unloggedExercises:['Barbell bench press'], prs:[]} : {})});
  }
  for (let i = 0; i < 60; i++) {
    const d = new Date(now - i * day).toISOString().slice(0, 10);
    await RWDB.put('meals', d, [{id:`m${i}`, name:'Chicken and rice', kcal:650, protein:48, carbs:70, fat:14, src:'manual'}]);
  }
  const state = (await RWDB.get('kv', 'state')) || JSON.parse(JSON.stringify(S));
  await RWDB.put('kv', 'state', {...state, activeProgramId:'plan-strength', startDate:'2026-11-02',
    profile:{...state.profile, firstName:'Robin', goals:['strength','fatloss'], experience:'intermediate', equipment:['bb','rk','bn','db','cb'], limits:['knee']},
    coachMemory:mem, favorites:['back-squat','seated-cable-row'], avoidExercises:['outdoor-run'],
    customEx:[{id:'my-sled-push', n:'My sled push', m:'quads', s:'', e:'other', p:'squat', d:'beginner', custom:true}],
    body:[{date:'2026-12-01', weight:204, waist:35}, {date:'2026-12-08', weight:202}],
    settings:{...state.settings, units:'lb', restDefault:150, coachIntensity:state.settings?.coachIntensity}});
  await RWDB.put('kv', 'chat', Array.from({length:40}, (_, i) => ({role:i % 2 ? 'assistant' : 'user', content:`Message ${i}`, at:now - (40 - i) * 60e3})));
  await RWDB.put('kv', 'active', {id:'open-1', name:'Unfinished', start:now - 20 * 60e3, exercises:[{uid:'ua', exId:'back-squat', name:'Back squat', kind:'strength',
    sets:[{id:'a1', t:'n', w:'225', u:'lb', r:'5', done:true}, {id:'a2', t:'n', w:'', u:'lb', r:'', done:false}]}]});
}"""

SNAP = """async () => {
  const st = await RWDB.get('kv', 'state') || {};
  const pick = ({profile, coachMemory, favorites, avoidExercises, customEx, activeProgramId, startDate, body}) =>
    ({firstName:profile?.firstName, goals:profile?.goals, equipment:profile?.equipment, limits:profile?.limits,
      coachMemory:(coachMemory || []).map(m => m.text), favorites, avoidExercises, customEx:(customEx || []).map(x => x.id), activeProgramId, startDate,
      body:(body || []).map(b => JSON.stringify(Object.keys(b).sort().map(k => [k, b[k]]))).sort()});
  return {state:pick(st), units:st.settings?.units, restDefault:st.settings?.restDefault,
    sessions:Object.fromEntries((await RWDB.all('sessions')).map(([k, v]) => [k, JSON.stringify(v)])),
    programs:Object.fromEntries((await RWDB.all('programs')).map(([k, v]) => [k, JSON.stringify(v.blocks)])),
    meals:Object.fromEntries((await RWDB.all('meals')).map(([k, v]) => [k, JSON.stringify(v)])),
    chat:JSON.stringify(await RWDB.get('kv', 'chat') || []), active:(await RWDB.get('kv', 'active'))?.id || null};
}"""

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def phone(browser, errors):
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, accept_downloads=True)
    await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") and "/api/" not in r.request.url else r.abort())
    page = await ctx.new_page(); page.set_default_timeout(20000)
    page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE + "/"); await page.wait_for_function("()=>!!window.__rw?.state.S&&!!window.RWMemory")
    return page

async def restore(page, path, expect_checked):
    await page.goto(BASE + "/#settings/all"); await page.wait_for_function("() => !!document.querySelector('#restore')?.onchange")
    await page.locator("#restore").set_input_files(path)
    await expect(page.locator("#restoreConfirm")).to_be_visible()
    preview = await page.locator("[aria-label='Backup restore counts']").inner_text()
    checked = await page.locator("#restorePreferences").is_checked()
    check(checked == expect_checked, f"preferences box {'selected' if expect_checked else 'left as is'} by default")
    await page.locator("#restoreConfirm").click()
    await expect(page.get_by_text("Backup restored.", exact=False).first).to_be_visible()
    await page.reload(); await page.wait_for_function("()=>!!window.__rw?.state.S")
    return preview

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM")); errors = []
        old = await phone(browser, errors)
        await old.evaluate(SEED); await old.reload(); await old.wait_for_function("()=>!!window.__rw?.state.S")
        before = await old.evaluate(SNAP)
        check(len(before["sessions"]) == 120 and len(before["meals"]) == 60 and len(before["programs"]) >= 2, "populated account: 120 workouts, 60 meal days, plans")
        await old.goto(BASE + "/#settings/all"); await old.wait_for_selector("[data-act=backup]")
        async with old.expect_download() as dl:
            await old.locator("[data-act=backup]").first.click()
        path = await (await dl.value).path()
        backup = json.load(open(path))
        check(sum(1 for s in backup["sessions"] if s.get("overallFeedback")) == 18, "private workout notes are in the backup")
        check(len(backup.get("chat", [])) == 40 and backup.get("active", {}).get("id") == "open-1", "Coach conversation and the unfinished workout are in the backup")
        check("integrity" in backup, "backup carries a checksum")
        phase_rows = {row["id"]: row for row in backup["sessions"] if row["id"] in ("w-0", "w-1")}
        for row_id, phase, minutes in (("w-0", "warmup", 3), ("w-1", "cooldown", 5)):
            entry = phase_rows[row_id]
            original = json.loads(before["sessions"][row_id])
            check(entry["prePost"][phase] == original["prePost"][phase] and
                  entry["prePost"][phase]["status"] == "performed" and
                  entry["prePost"][phase]["minutes"] == minutes and
                  entry["exercises"] == original["exercises"] and
                  entry["setCount"] == (0 if phase == "warmup" else 3) and
                  entry.get("unloggedExercises") == original.get("unloggedExercises"),
                  f"{row_id} backup preserves exact {phase} history without extra working sets")

        # New install (TestFlight switch, reinstall or a new phone): restore with the defaults.
        new = await phone(browser, errors)
        preview = await restore(new, path, True)
        check("Private workout notes: 18" in preview and "Coach conversation: Will be restored" in preview, "restore preview lists notes and the Coach conversation")
        after = await new.evaluate(SNAP)
        for key in ("sessions", "programs", "meals"):
            missing = [k for k in before[key] if k not in after[key]]
            changed = [k for k in before[key] if k in after[key] and after[key][k] != before[key][k]]
            check(not missing and not changed, f"{key}: all {len(before[key])} restored unchanged (missing {missing[:3]}, changed {changed[:3]})")
        for field, value in before["state"].items():
            check(after["state"].get(field) == value, f"state.{field} restored {value if after["state"].get(field) != value else ""} -> {after["state"].get(field) if after["state"].get(field) != value else ""}")
        check(after["units"] == "lb" and after["restDefault"] == 150, "settings restored")
        check(after["chat"] == before["chat"], "Coach conversation restored")
        check(after["active"] == "open-1", "unfinished workout restored")
        for row_id, label in (("w-0", "Warm-up: 3 min (reported performed)"),
                              ("w-1", "Cool-down: 5 min (reported performed)")):
            await new.goto(BASE + f"/#session/{row_id}")
            await expect(new.locator("p.small").filter(has_text=label)).to_be_visible()


        # The same file again: nothing is duplicated or changed.
        preview2 = await restore(new, path, False)
        check("Workouts: 0 to add · 120 already here" in preview2, "second restore adds no workouts")
        again = await new.evaluate(SNAP)
        check(again == after, "second restore changes nothing (no duplicates)")

        # A phone that already has its own data: the backup adds, never replaces.
        other = await phone(browser, errors)
        await other.evaluate("""async()=>{const now=Date.now();
          await RWDB.put('sessions','own-1',{id:'own-1',name:'Phone workout',start:now-3600e3,end:now-1800e3,volumeLb:100,setCount:1,source:'repwright',exercises:[],prs:[]});
          await RWDB.put('kv','chat',[{role:'user',content:'my own chat',at:now}]);}""")
        await other.reload(); await other.wait_for_function("()=>!!window.__rw?.state.S")
        await restore(other, path, False)
        merged = await other.evaluate(SNAP)
        check("own-1" in merged["sessions"] and len(merged["sessions"]) == 121, "the phone's own workout stays and all 120 are added")
        check("my own chat" in merged["chat"] and "Message 0" not in merged["chat"], "the phone's own Coach conversation is kept, not mixed")
        # A used phone can explicitly merge otherwise-skipped overlapping diary days.
        # Only exact, distinct entry IDs qualify; no-ID legacy days stay untouched.
        overlap=await phone(browser, errors)
        day, legacy_day=sorted(before["meals"])[-2:]
        original=json.loads(before["meals"][day])[0]
        local_entry={**original,"id":"device-only-meal","name":"Local lunch"}
        legacy_entry={"name":"Legacy entry with no ID","cal":90}
        await overlap.evaluate("""async ({d,old,local,legacy})=>{
          await RWDB.put('meals',d,[local]);
          await RWDB.put('meals',old,[legacy]);
        }""",{"d":day,"old":legacy_day,"local":local_entry,"legacy":legacy_entry})
        await overlap.reload()
        await overlap.goto(BASE+"/#settings/all")
        merge=overlap.get_by_role("checkbox",name="Add 1 new entry to existing meal log days")
        # A newer UI paired with an already-cached older database script must not
        # offer a merge the older writer would silently ignore.
        await overlap.evaluate("()=>{RWDB.supportsBackupMealMerges=false}")
        await overlap.locator("#restore").set_input_files(path)
        await expect(overlap.locator("#restoreConfirm")).to_be_visible()
        await expect(merge).to_have_count(0)
        await overlap.get_by_role("button",name="Cancel",exact=True).click()
        await overlap.evaluate("()=>{RWDB.supportsBackupMealMerges=true}")
        await overlap.locator("#restore").set_input_files(path)
        await expect(merge).to_be_visible(timeout=3500)
        await expect(merge).not_to_be_checked()
        await merge.check()
        # An exact overlap changed after review: the whole restore must refuse.
        await overlap.evaluate("""async ({d,local})=>{
          await RWDB.put('meals',d,[local,{id:'peer-meal',name:'Peer lunch',cal:50}]);
        }""",{"d":day,"local":local_entry})
        await overlap.locator("#restoreConfirm").click()
        await expect(overlap.locator(".toast")).to_contain_text("Nothing from the backup was saved")
        unchanged=await overlap.evaluate(SNAP)
        assert not unchanged["sessions"]
        assert [r["id"] for r in json.loads(unchanged["meals"][day])]==["device-only-meal","peer-meal"]
        await overlap.reload()
        await overlap.locator("#restore").set_input_files(path)
        await merge.check()
        await overlap.locator("#restoreConfirm").click()
        await expect(overlap.locator(".toast")).to_contain_text("Backup restored")
        result=await overlap.evaluate(SNAP)
        rows=json.loads(result["meals"][day])
        assert rows[0]==local_entry and rows[1]["id"]=="peer-meal" and rows[2]==original
        assert json.loads(result["meals"][legacy_day])==[legacy_entry]
        assert len(result["sessions"])==120
        await overlap.locator("#restore").set_input_files(path)
        await expect(overlap.locator("#restoreConfirm")).to_be_visible()
        await expect(merge).to_have_count(0)
        check(not errors, f"no page errors: {errors}")
        await browser.close()
        print("PASS Populated migration: a full account moves to a new install with nothing lost, restoring twice duplicates nothing, and restoring onto a used phone only adds")

asyncio.run(main())
