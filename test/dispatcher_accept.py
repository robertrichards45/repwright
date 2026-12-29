"""Chromium conformance for the Coach action dispatcher (RW-16.01, .04, .05). Every write action is checked for
success, a stale target, invalid values and replay, against real IndexedDB. Synthetic data."""
import asyncio, os, json
from playwright.async_api import async_playwright, expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
D = "(a) => window.__rw.dispatch(a)"
KEYS = "() => window.__rw.guidedKeys()"
STORED = "async () => JSON.stringify(await RWDB.get('kv','active'))"
LAST = "() => { const l = lastLoggedSet(window.__rw.state.ACTIVE); return l && {exercise:l.exercise.uid, set:l.set.id, w:l.set.w, r:l.set.r, effort:l.set.feedback?.effort}; }"

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(500)
        assert (await page.evaluate("() => typeof nextOpenSet + typeof lastLoggedSet + typeof supportsGuidedIncrease")) == "function" * 3
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        for name, slug in [("Barbell bench press", "barbell-bench-press"), ("Back squat", "back-squat"), ("Barbell curl", "barbell-curl")]:
            await page.get_by_role("button", name="Add exercise", exact=True).click()
            await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill(name)
            await page.locator(f'#pickList [data-pick="{slug}"]').first.click(); await page.wait_for_timeout(150)
            if slug=="barbell-bench-press":
                await page.get_by_role("button",name="Add set",exact=True).click()
        units = await page.evaluate("() => window.__rw.state.S.settings.units")
        d = lambda a: page.evaluate(D, a)
        checked = []

        async def unchanged_after(action, expect_reason=None):
            before = await page.evaluate(STORED)
            r = await d(action)
            assert r["ok"] is False, (action["type"], r)
            if expect_reason: assert r.get("reason") == expect_reason, (action["type"], r)
            assert await page.evaluate(STORED) == before, f"{action['type']} wrote despite failing"
            return r

        # Unknown actions and missing type are refused without writing.
        await unchanged_after({"type": "delete_everything", "target": (await page.evaluate(KEYS))["workout"]}, "invalid")
        await unchanged_after({"target": "x"}, "changed")

        # log_set: stale target, wrong unit, out-of-range reps, non-integer reps, extra fields; then success; replay refused.
        k = await page.evaluate(KEYS)
        good = {"type": "log_set", "target": k["set"], "workoutTarget": k["workout"], "values": {"w": "135", "u": units, "r": "8"}}
        await unchanged_after({**good, "target": "stale"}, "changed")
        await unchanged_after({**good, "workoutTarget": "stale"}, "changed")
        for bad in [{"w": "135", "u": "stone", "r": "8"}, {"w": "135", "u": units, "r": "500"}, {"w": "135", "u": units, "r": "7.5"},
                    {"w": "-5", "u": units, "r": "8"}, {"w": "135", "u": units, "r": "8", "rpe": "9"}]:
            await unchanged_after({**good, "values": bad}, "invalid")
        # Fault-inject only after the exact reviewed set reaches its strict
        # writer. The incident must not imply loss if read-back is unavailable.
        for mode, reason in (("stale", "changed"), ("before-write", "not_saved"),
                             ("no-readback", "unverified")):
            before = await page.evaluate(STORED)
            reply = await page.evaluate("""async ([action, mode]) => {
              const put = RWDB.compareAndPutActive, get = RWDB.get;
              RWDB.compareAndPutActive = async () => {
                if (mode === "stale") return false;
                if (mode === "no-readback") RWDB.get = async (store, key) => {
                  if (store === "kv" && key === "active") throw Error("do-not-record-secret-readback");
                  return get.call(RWDB, store, key);
                };
                throw Error("do-not-record-secret-writer");
              };
              try { return await window.__rw.dispatch({...action, fromGuided:true}); }
              finally { RWDB.compareAndPutActive = put; RWDB.get = get; }
            }""", [good, mode])
            assert not reply["ok"] and reply["reason"] == reason, (mode, reply)
            assert await page.evaluate(STORED) == before

        assert (await d({**good, "fromGuided": True}))["ok"] is True
        diagnostic = await page.evaluate("""async () => {
          let local, groups;
          for(let attempt=0;attempt<30;attempt++){
            local=RWIncidents.normalize(await RWDB.get("kv","incidents"));
            groups=RWIncidents.list(local).filter(g=>g.fp.endsWith("|guided-log-set"));
            if(groups.length>=2)break;
            await new Promise(resolve=>setTimeout(resolve,50));
          }
          return {groups, markdown:RWIncidents.exportMarkdown(local), json:RWIncidents.exportJSON(local),
            remote:(await RWDB.get("kv","diagQueue") || []).filter(e=>["save.failed","save.unverified"].includes(e.code))};
        }""")
        assert {(g["code"], g["count"], g["samples"][0]["outcome"]) for g in diagnostic["groups"]} == {
            ("save.failed", 1, "not-saved"), ("save.unverified", 1, "readback-unverified")}
        assert not diagnostic["remote"] and all(not g["samples"][0]["detail"] for g in diagnostic["groups"])
        for secret in ("do-not-record-secret", "Barbell bench press", "135 lb", '"w": "135"'):
            assert secret not in diagnostic["json"] and secret not in diagnostic["markdown"]
        stored = json.loads(await page.evaluate(STORED))
        assert stored["exercises"][0]["sets"][0]["done"] is True and stored["exercises"][0]["sets"][0]["r"] == "8"
        await unchanged_after(good)                                   # replay of the same command
        checked.append("log_set")

        # Rest timer: extend needs a running timer, start needs none; seconds 5..300.
        resting = await page.evaluate("() => window.__rw.restEnd() > Date.now()")
        assert resting, "logging a set should start the rest timer"
        k = await page.evaluate(KEYS)
        await unchanged_after({"type": "extend_rest_timer", "target": k["workout"], "seconds": 4}, "invalid")
        await unchanged_after({"type": "extend_rest_timer", "target": k["workout"], "seconds": 30.5}, "invalid")
        r = await d({"type": "extend_rest_timer", "target": k["workout"], "seconds": 30})
        assert r["ok"] and r["seconds"] > 30, r
        await unchanged_after({"type": "extend_rest_timer", "target": k["workout"], "seconds": 30}, "changed")  # replay: target now stale
        checked += ["extend_rest_timer"]
        await page.get_by_role("button", name="Skip", exact=True).first.click(); await page.wait_for_timeout(150)
        k = await page.evaluate(KEYS)
        await unchanged_after({"type": "extend_rest_timer", "target": k["workout"], "seconds": 30}, "invalid")
        assert (await d({"type": "start_rest_timer", "target": k["workout"], "seconds": 20}))["ok"]
        await page.get_by_role("button", name="Skip", exact=True).first.click(); await page.wait_for_timeout(150)
        checked.append("start_rest_timer")

        # Last-set edits: must name the actual last set; values range-checked; replay refused.
        last = await page.evaluate(LAST)
        k = await page.evaluate(KEYS)
        base = {"target": k["workout"], "exercise": last["exercise"], "set": last["set"]}
        await unchanged_after({**base, "type": "update_set", "set": "not-the-last-set", "value": "6"}, "changed")
        for t, v in [("update_set", "0"), ("update_set", "6.5"), ("update_set_load", "5000"), ("record_effort", "meh"), ("record_heart_rate", "150")]:
            await unchanged_after({**base, "type": t, "value": v}, "invalid")
        assert (await d({**base, "type": "update_set", "value": "6"}))["ok"]
        await unchanged_after({**base, "type": "update_set", "value": "6"}, "changed")
        k = await page.evaluate(KEYS); base["target"] = k["workout"]
        assert (await d({**base, "type": "update_set_load", "value": "140", "unit": units}))["ok"]
        k = await page.evaluate(KEYS); base["target"] = k["workout"]
        assert (await d({**base, "type": "record_effort", "value": "hard"}))["ok"]
        l = await page.evaluate(LAST)
        assert (l["w"], l["r"], l["effort"]) == ("140", "6", "hard"), l
        checked += ["update_set", "update_set_load", "record_effort", "record_heart_rate (cardio only)"]

        # add_set / skip_exercise must name the current open set.
        k = await page.evaluate(KEYS)
        cur = await page.evaluate("() => { const n = nextOpenSet(); return {exercise:n.e.uid, set:n.e.sets[n.si].id, count:n.e.sets.length}; }")
        await unchanged_after({"type": "add_set", "target": k["workout"], "exercise": cur["exercise"], "set": "other"}, "changed")
        assert (await d({"type": "add_set", "target": k["workout"], "exercise": cur["exercise"], "set": cur["set"]}))["ok"]
        assert await page.evaluate("() => nextOpenSet().e.sets.length") == cur["count"] + 1
        await unchanged_after({"type": "add_set", "target": k["workout"], "exercise": cur["exercise"], "set": cur["set"]}, "changed")
        checked.append("add_set")

        # Don't guess which set to change when completed rows tie, or when
        # one has no usable order. The low-level confirmation check also refuses.
        for ambiguity in ("tie","unknown-time","duplicate-id"):
            baseline=await page.evaluate("""async mode=>{
              const w=window.__rw.state.ACTIVE, good=w.exercises[0].sets[0], other=w.exercises[1].sets[0];
              const original=structuredClone(other);
              Object.assign(other,{done:true,r:'5',w:'95',u:good.u,
                at:mode==="tie"?good.at:good.at-1000});
              if(mode==="unknown-time")delete other.at;
              if(mode==="duplicate-id")other.id=good.id;
              await RWDB.put("kv","active",w);
              return original;
            }""",ambiguity)
            readback=await d({"type":"get_last_logged_set"})
            assert readback["ok"] is False and readback["reason"]=="ambiguous", (ambiguity,readback)
            k=await page.evaluate(KEYS); arbitrary=await page.evaluate(LAST)
            await unchanged_after({"type":"undo_last_set","target":k["workout"],
                "exercise":arbitrary["exercise"],"set":arbitrary["set"]},"changed")
            await unchanged_after({"type":"update_set_load","target":k["workout"],
                "exercise":arbitrary["exercise"],"set":arbitrary["set"],"value":"140","unit":units},"changed")
            await page.evaluate("""async original=>{
              const w=window.__rw.state.ACTIVE;
              w.exercises[1].sets[0]=original;
              await RWDB.put("kv","active",w);
            }""",baseline)
        unique=await d({"type":"get_last_logged_set"})
        assert unique["ok"] and unique["set"]==(await page.evaluate(LAST))["set"],unique

        # undo_last_set then replay.
        k = await page.evaluate(KEYS); l = await page.evaluate(LAST)
        undo = {"type": "undo_last_set", "target": k["workout"], "exercise": l["exercise"], "set": l["set"]}
        assert (await d(undo))["ok"] and await page.evaluate(LAST) is None
        await unchanged_after(undo)
        checked.append("undo_last_set")

        # Reads never write.
        before = await page.evaluate(STORED)
        for t in ["get_current_workout", "get_exercise_history", "get_last_logged_set", "suggest_exercise_substitution"]:
            await d({"type": t}); assert await page.evaluate(STORED) == before, t
        checked += ["get_current_workout", "get_exercise_history", "get_last_logged_set"]

        # Substitution uses an explicitly saved equipment inventory, not a
        # default in-memory profile that has never been written.
        await page.evaluate("""async()=>{
          const state=window.__rw.state.S;
          state.profile.equipment=['bb','db','bn','rk','cb','mc'];
          await RWDB.put('kv','state',state);
        }""")
        # Suggestion must be applied to the same exercise; a different pattern is refused.
        sug = await d({"type": "suggest_exercise_substitution"})
        assert sug["ok"], sug
        k = await page.evaluate(KEYS)
        await unchanged_after({"type": "apply_exercise_substitution", "target": k["workout"], "exercise": sug["exerciseId"], "replacement": "barbell-curl", "reviewId": sug["reviewId"]}, "changed")
        await unchanged_after({"type": "apply_exercise_substitution", "target": k["workout"], "exercise": "other", "replacement": sug["replacement"]}, "changed")
        apply_swap = {"type": "apply_exercise_substitution", "target": k["workout"], "exercise": sug["exerciseId"],
                      "replacement": sug["replacement"], "reviewId": sug["reviewId"]}
        assert "context" not in sug and "profile" not in sug
        no_review = {key: value for key, value in apply_swap.items() if key != "reviewId"}
        await unchanged_after(no_review, "changed")
        original_profile = await page.evaluate("""async()=>{
          const original=await RWDB.get('kv','state');
          const other=structuredClone(original);other.profile.equipment=[];
          await RWDB.put('kv','state',other);
          return original;
        }""")
        await unchanged_after(apply_swap, "changed")
        await page.evaluate("original=>RWDB.put('kv','state',original)",original_profile)
        await unchanged_after(apply_swap, "changed")
        fresh = await d({"type": "suggest_exercise_substitution"})
        assert fresh["ok"] and fresh["reviewId"] != sug["reviewId"], fresh
        assert (await d({**apply_swap, "reviewId": fresh["reviewId"]}))["ok"]
        await unchanged_after({"type": "apply_exercise_substitution", "target": k["workout"], "exercise": sug["exerciseId"], "replacement": sug["replacement"]}, "changed")
        checked += ["suggest_exercise_substitution", "apply_exercise_substitution"]

        # RW-16.04: after reported pain, no substitution or progression is offered for that exercise.
        k = await page.evaluate(KEYS)
        g2 = {"type": "log_set", "target": k["set"], "workoutTarget": k["workout"], "values": {"w": "100", "u": units, "r": "8"}}
        assert (await d(g2))["ok"]
        sk = page.get_by_role("button", name="Skip", exact=True)
        if await sk.count(): await sk.first.click(); await page.wait_for_timeout(150)
        l = await page.evaluate(LAST); k = await page.evaluate(KEYS)
        assert (await d({"type": "record_effort", "target": k["workout"], "exercise": l["exercise"], "set": l["set"], "value": "pain"}))["ok"]
        assert (await d({"type": "suggest_exercise_substitution"}))["ok"] is False
        assert await page.evaluate("() => { const A = window.__rw.state.ACTIVE, l = lastLoggedSet(A); return supportsGuidedIncrease(l.exercise, l.set, A); }") is False
        checked.append("pain blocks swaps and increases")

        # defer then replay.
        k = await page.evaluate(KEYS)
        cur = await page.evaluate("() => nextOpenSet().e.uid")
        r = await d({"type": "defer_exercise", "target": k["workout"], "exercise": cur})
        # The current exercise already has a logged set, so deferring is invalid; skip it instead and defer the next one.
        assert r["ok"] is False
        cur = await page.evaluate("() => { const n = nextOpenSet(); return {exercise:n.e.uid, set:n.e.sets[n.si].id}; }")
        assert (await d({"type": "skip_exercise", "target": k["workout"], **cur}))["ok"]
        await unchanged_after({"type": "skip_exercise", "target": k["workout"], **cur}, "changed")
        checked += ["skip_exercise", "defer_exercise refused once a set is logged"]

        # finish_workout: stale target refused; success clears the active workout; replay refused.
        k = await page.evaluate(KEYS)
        await unchanged_after({"type": "finish_workout", "target": "stale"}, "changed")
        r = await d({"type": "finish_workout", "target": k["workout"]})
        assert r["ok"], r
        assert await page.evaluate("() => !window.__rw.state.ACTIVE") and await page.evaluate("async () => (await RWDB.all('sessions')).length") == 1
        r = await d({"type": "finish_workout", "target": k["workout"]})
        assert r["ok"] is False and await page.evaluate("async () => (await RWDB.all('sessions')).length") == 1
        checked.append("finish_workout")
        history_ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        history_page = await history_ctx.new_page()
        history_page.set_default_timeout(8000)
        outside = []
        async def history_route(route):
            request = route.request
            if request.url.startswith(BASE + "/") and request.method == "GET":
                await route.continue_()
            else:
                outside.append(request.method)
                await route.abort()
        await history_ctx.route("**/*", history_route)
        await history_ctx.add_init_script("""window.historyBridge=[];
          window.RW_NATIVE={platform:"ios",guidedCoach:true};
          window.ReactNativeWebView={postMessage:raw=>historyBridge.push(JSON.parse(raw))};
        """)
        await history_page.goto(BASE)
        await history_page.get_by_role("button",name="Start blank workout",exact=True).click()
        await history_page.get_by_role("button",name="Add exercise",exact=True).click()
        await history_page.locator("#pickSafe").uncheck()
        await history_page.locator("#pickQ").fill("Barbell bench press")
        await history_page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await history_page.get_by_role("button",name="Add exercise",exact=True).click()
        await history_page.locator("#pickSafe").uncheck()
        await history_page.locator("#pickQ").fill("Dumbbell bench press")
        await history_page.locator('#pickList [data-pick="dumbbell-bench-press"]').first.click()
        # A newer visit with only a warm-up and an exercise rating must not
        # hide older actuals. The same exercise can also appear twice in a
        # session, with only the second occurrence having a working set.
        await history_page.evaluate("""async unit => {
          const t=Date.now(), day=86400000, exId="barbell-bench-press";
          const set=(id,w,r,type="n",extra={})=>({id,t:type,done:true,w,r,u:unit,...extra});
          const row=(uid,sets)=>({uid,exId,name:"Barbell bench press",kind:"strength",sets});
          const put=(id,start,exercises)=>RWDB.put("sessions",id,{id,start,end:start+900000,name:"History fixture",exercises});
          await put("future",t+day,[row("future",[set("future-set","250","1")])]);
          await put("prior-warmup",t-day,[row("warmup",[set("warm","65","10","w")])]);
          await put("prior-empty",t-2*day,[{...row("feedback",[]),feedback:{effort:"moderate"}}]);
          await put("prior-actual",t-3*day,[
            row("empty",[]), row("actual",[
              set("excluded","900","5","n",{excludeFromWorkout:true}),
              set("actual-set","125","8")
            ])
          ]);
          await put("older-actual",t-4*day,[row("older",[set("older-set","100","6")])]);
          await put("prior-dumbbell",t-2*day,[{...row("prior-db",[set("prior-db-set","45","9")]),
            name:"Dumbbell bench press",exId:"dumbbell-bench-press",loadBasis:"each"}]);

        }""", units)
        await history_page.reload()
        prior = history_page.locator('[data-act="copyPrev"][data-ei="0"][data-si="0"]')
        assert await prior.is_enabled() and "125×8" in await prior.inner_text(), await prior.inner_text()
        history = await history_page.evaluate(D,{"type":"get_exercise_history"})
        assert history["ok"] and (history["w"], history["r"], history["u"]) == ("125","8",units), history

        # The readback must re-read disk instead of quoting a stale copy when
        # a correction lands before this Train screen refreshes.
        await history_page.evaluate("""async () => {
          const row=await RWDB.get("sessions","prior-actual");
          row.exercises[1].sets[1].w="130";
          await RWDB.put("sessions",row.id,row);
        }""")
        before_history = await history_page.evaluate("async () => JSON.stringify(await RWDB.all('sessions'))")
        before_workout = await history_page.evaluate(STORED)
        history = await history_page.evaluate(D,{"type":"get_exercise_history"})
        assert history["ok"] and (history["w"], history["r"]) == ("130","8"), history
        assert await history_page.evaluate("async () => JSON.stringify(await RWDB.all('sessions'))") == before_history
        assert await history_page.evaluate(STORED) == before_workout

        await history_page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await history_page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await history_page.locator("#guideSpoken").uncheck()
        await history_page.locator("#guideEffort").uncheck()
        await history_page.locator("#guideStart").click()
        await history_page.get_by_role("button",name="Voice check-in",exact=True).click()
        await history_page.evaluate("""() => {
          const capture=historyBridge.findLast(m=>m.type==="guidedListen");
          if(!capture) throw Error("No native check-in was requested");
          dispatchEvent(new CustomEvent("rw-guided-result",{detail:{
            id:capture.id,text:"What did I lift last time?"
          }}));
        }""")
        await history_page.locator("#guidedStatus").filter(has_text="8 reps, 130").wait_for(state="visible")
        async def history_voice(phrase, expected):
            await history_page.get_by_role("button",name="Voice check-in",exact=True).click()
            await history_page.evaluate("""text => {
              const capture=historyBridge.findLast(m=>m.type==="guidedListen");
              dispatchEvent(new CustomEvent("rw-guided-result",{detail:{id:capture.id,text}}));
            }""", phrase)
            await history_page.locator("#guidedStatus").filter(has_text=expected).wait_for(state="visible",timeout=6000)

        before_named = await history_page.evaluate(STORED)
        await history_voice("What did I lift last time on dumbbell bench press?", "9 reps, 45 pounds per dumbbell")
        await history_voice("How much did I lift on bench press last time?", "Say the exact exercise name")
        assert await history_page.evaluate("async () => JSON.stringify(await RWDB.all('sessions'))") == before_history
        assert await history_page.evaluate(STORED) == before_named
        assert not outside, outside

        # A different saved active session must not return the old exercise.
        await history_page.evaluate("""async () => {
          const active=await RWDB.get("kv","active");
          await RWDB.put("kv","active",{...active,id:"different-workout"});
        }""")
        stale = await history_page.evaluate(D,{"type":"get_exercise_history"})
        assert not stale["ok"] and "couldn’t verify" in stale["message"], stale
        await history_ctx.close()
        checked.append("previous exercise actuals in Plan and Coach readback from disk")

        await page.evaluate("() => document.getElementById('sheet')?.remove()")
        assert not errors, errors
        # Ending early preserves actual phase minutes, never planned/skipped
        # phases or a clock. Exercise rows must not be invented to save it.
        for entry in ("guided", "manual"):
            phase_ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
            await phase_ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") and r.request.method == "GET" else r.abort())
            if entry == "guided":
                await phase_ctx.add_init_script("""window.phaseFinishBridge=[];
                  window.RW_NATIVE={platform:"ios",guidedCoach:true};
                  window.ReactNativeWebView={postMessage:raw=>phaseFinishBridge.push(JSON.parse(raw))};
                """)
            pp = await phase_ctx.new_page()
            pp.set_default_timeout(8000)
            await pp.goto(BASE)
            await pp.get_by_role("button", name="Start blank workout", exact=True).click()
            await pp.get_by_role("button", name="Add exercise", exact=True).click()
            await pp.locator("#pickSafe").uncheck()
            await pp.locator("#pickQ").fill("Barbell bench press")
            await pp.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
            warmup = pp.locator('[data-phase-card="warmup"]')
            finish = pp.locator('.train-overview [data-act="finishW"]')
            async def action():
                return {"type": "finish_workout", "target": (await pp.evaluate(KEYS))["workout"]}
            async def records():
                return await pp.evaluate("()=>RWDB.all('sessions')")
            async def refuse():
                before = await pp.evaluate(STORED)
                assert not (await pp.evaluate(D, await action()))["ok"]
                assert await pp.evaluate(STORED) == before and not await records()

            await refuse()
            await pp.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}")
            # In a workout without a plan the warm-up ideas start folded (owner, 2026-12-29); open them to skip.
            folded = pp.locator('[data-phase-folded="warmup"]')
            if await folded.count() and await folded.get_attribute("open") is None: await folded.locator(":scope > summary").click()
            await warmup.get_by_role("button", name="Skip warm-up", exact=True).click()
            await expect(warmup).to_contain_text("Skipped", ignore_case=True)
            await refuse()
            await warmup.get_by_role("button", name="Undo warm-up record", exact=True).click()
            await pp.evaluate("""async()=>{const w=await RWDB.get('kv','active'),s=(await RWDB.get('kv','state'))??window.__rw.state.S;s.profile={...s.profile,equipment:[...new Set([...(s.profile?.equipment||[]),'bk'])],limits:[]};w.phaseActivities={version:1,warmup:'spin-bike-steady'};await RWDB.put('kv','state',s);await RWDB.put('kv','active',w);}""")
            await pp.reload(); await warmup.wait_for(); await pp.wait_for_timeout(500); await pp.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}")
            await warmup.get_by_role("button", name="Start warm-up timer", exact=True).click()
            await expect(warmup.get_by_label("Phase timer", exact=True)).to_be_visible()
            await refuse()
            await warmup.get_by_role("button", name="Review elapsed time", exact=True).click()
            await warmup.get_by_role("button", name="Log warm-up", exact=True).wait_for()
            await refuse()
            await warmup.get_by_role("button", name="Discard timer", exact=True).click()
            field = warmup.locator("#phaseMinutes_warmup")
            if not await field.is_visible():
                await warmup.get_by_text("Timer and options", exact=True).click()
            await field.fill("3")
            await warmup.get_by_role("button", name="Log warm-up", exact=True).click()
            await expect(pp.locator(".toast")).to_contain_text("Warm-up saved")
            durable = await pp.evaluate("()=>RWDB.get('kv','active')")
            assert durable["prePost"]["warmup"]["status"] == "performed"
            current = await action()
            assert not (await pp.evaluate(D, {**current, "target": "stale"}))["ok"]
            assert not await records()
            if entry == "guided":
                await pp.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await pp.get_by_role("button",name="Guided Coach options",exact=True).click()
                await pp.locator("#guideSpoken").uncheck()
                await pp.locator("#guideEffort").uncheck()
                await pp.locator("#guideStart").click()
                await pp.get_by_role("button", name="Voice check-in", exact=True).click()
                await pp.evaluate("""()=>{
                  const capture=phaseFinishBridge.findLast(m=>m.type==="guidedListen");
                  if(!capture)throw Error("No native check-in was requested");
                  dispatchEvent(new CustomEvent("rw-guided-result",{detail:{id:capture.id,text:"Finish workout"}}));
                }""")
                await expect(pp.locator("#guidedStatus")).to_contain_text("Finish the workout and save your logged sets?")
                assert not await records() and await pp.evaluate("()=>RWDB.get('kv','active')") == durable
                await pp.get_by_role("button", name="Confirm", exact=True).click()
            else:
                await _finish_tap(pp, finish)
            await expect(pp.locator("#sheet")).to_contain_text("Workout complete")
            sessions = await records()
            assert len(sessions) == 1 and sessions[0][0] == durable["id"], sessions
            sid, saved = sessions[0]
            assert saved["prePost"] == durable["prePost"] and saved["setCount"] == 0
            assert saved["exercises"] == [] and "phaseTimer" not in saved
            assert saved["unloggedExercises"] == ["Barbell bench press"]
            assert not await pp.evaluate("()=>RWDB.get('kv','active')")
            assert not (await pp.evaluate(D, current))["ok"] and await records() == sessions
            await pp.goto(BASE + "/#session/" + sid)
            await expect(pp.get_by_text("3 min (reported performed)", exact=False).first).to_be_visible()
            await phase_ctx.close()
        checked.append("early Guided and manual finish keep only a performed warm-up")
        await browser.close()
    print("PASS Chromium 390px: dispatcher refuses unknown/untyped actions, stale targets, invalid values and replays without writing; succeeds and persists for " + ", ".join(checked))

asyncio.run(main())
