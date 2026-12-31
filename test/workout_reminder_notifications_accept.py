"""Workout reminders as iPhone notifications (owner report 2026-12-18): the web app sends the next two weeks of
reminder times to the native app; turning reminders off clears them; logging today's workout drops today's;
nothing is sent without the native flag. Simulated native bridge."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for flag in (True, False):
            ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
            await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") and "/api/" not in r.request.url else r.abort())
            await ctx.add_init_script(f"""window.RW_NATIVE={{platform:'ios',workoutReminders:{str(flag).lower()}}};window.sentNative=[];
              window.ReactNativeWebView={{postMessage:raw=>sentNative.push(JSON.parse(raw))}};""")
            pg = await ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
            await pg.goto(BASE + "/#today"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
            await pg.evaluate("""async()=>{const s=window.__rw.state.S;Object.assign(s,{imported:true,welcomeDismissed:true});await RWDB.put('kv','state',s);
              await RWDB.put('kv','workoutReminders',{settings:{enabled:true,mode:'custom',days:[0,1,2,3,4,5,6],start:'23:58',end:'23:59',quietFrom:'',quietUntil:'',snoozeMinutes:30,maxSnoozes:2,tone:'direct'},action:null});}""")
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(800)
            msgs = lambda: pg.evaluate("()=>sentNative.filter(m=>m.type==='workoutReminders')")
            if not flag:
                assert await msgs() == [], "nothing sent without the native flag"
                await ctx.close(); continue
            items = (await msgs())[-1]["items"]
            assert 12 <= len(items) <= 14, items
            assert all(i["id"].startswith("workout-reminder-") and i["title"].startswith("Workout time") and "workout window is open" in i["body"] for i in items), items[0]
            assert len({i["id"] for i in items}) == len(items) and items == sorted(items, key=lambda i: i["at"])
            first = items[0]["id"]
            n = len(await msgs()); await pg.wait_for_timeout(1200)
            assert len(await msgs()) == n, "an unchanged schedule is not re-sent"
            # Logging a workout today removes today's reminder.
            await pg.evaluate("""async()=>{const now=Date.now(),mid=new Date(new Date().setHours(0,0,0,0)).getTime();
              // Keep the logged workout inside today's local date even just after midnight.
              const t=Math.max(now,mid+600500);await RWDB.put('sessions','done1',{id:'done1',name:'Quick',start:t-600000,end:t-60000,setCount:1,volumeLb:100,source:'repwright',
              exercises:[{exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[{t:'n',w:'100',u:'lb',r:'5',done:true,at:t-300000}]}]});}""")
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(800)
            after = (await msgs())[-1]["items"]
            today = await pg.evaluate("()=>{const d=new Date();return 'workout-reminder-'+[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}")
            assert today not in [i["id"] for i in after], (today, after[:2])
            # Turning reminders off sends an empty list, which cancels them on the phone.
            await pg.evaluate("async()=>{const r=await RWDB.get('kv','workoutReminders');r.settings.enabled=false;await RWDB.put('kv','workoutReminders',r);}")
            await pg.reload(); await pg.wait_for_function("()=>!!window.__rw?.state.S"); await pg.wait_for_timeout(800)
            assert (await msgs())[-1]["items"] == []
            await pg.goto(BASE + "/#settings/all")
            await expect(pg.locator("#workoutReminderSettings")).to_contain_text("arrive as notifications")
            assert not errors, errors
            await ctx.close()
        await b.close()
    print("PASS workout reminder notifications: two weeks scheduled, deduplicated, today's dropped after training, cleared when off, iPhone wording, nothing without the native flag")
asyncio.run(main())
