"""Loopback acceptance: exact wrist-origin review, durable save, and no AI network."""
import ast, asyncio, os, socket, subprocess, time, urllib.request
from pathlib import Path
from playwright.async_api import async_playwright
def free_port():
    with socket.socket() as server:
        server.bind(("127.0.0.1", 0))
        return server.getsockname()[1]

def fixture_constants():
    tree = ast.parse(Path(__file__).with_name("plan_set_targets_accept.py").read_text())
    return {node.targets[0].id:ast.literal_eval(node.value) for node in tree.body
            if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name) and node.targets[0].id in {"SEED","BENCH"}}

FIXTURE = fixture_constants()
SEED, BENCH = FIXTURE["SEED"], FIXTURE["BENCH"]

async def main():
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    server = subprocess.Popen(["node", "server.js"], env={"PATH":os.environ["PATH"], "HOME":"/tmp", "PORT":str(port)},
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: urllib.request.urlopen(base + "/api/health", timeout=1); break
            except Exception: time.sleep(.2)
        async with async_playwright() as p:
            browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
            ctx = await browser.new_context(service_workers="block")
            denied = []
            async def route(r):
                if not r.request.url.startswith(base + "/") or r.request.method != "GET":
                    denied.append(r.request.url)
                    return await r.abort()
                await r.continue_()
            await ctx.route("**/*", route)
            await ctx.add_init_script("""window.watchReplies=[];
              window.RW_NATIVE={platform:'ios',watch:true,watchCoach:true};
              window.ReactNativeWebView={postMessage:raw=>watchReplies.push(JSON.parse(raw))};""")
            page = await ctx.new_page()
            await page.goto(base + "/#coach")
            await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
            await page.evaluate(SEED)
            await page.reload()
            await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
            before = await page.evaluate(BENCH)
            async def wrist(text, **extra):
                rid = await page.evaluate("""detail=>{
                  const id=crypto.randomUUID();
                  window.dispatchEvent(new CustomEvent('rw-watch-coach-request',{detail:{...detail,id,at:Date.now(),workoutId:'',key:''}}));
                  return id;
                }""", {"text":text, **extra})
                await page.wait_for_function("id=>watchReplies.some(m=>m.type==='watchCoachReply'&&m.id===id)", arg=rid, timeout=8000)
                return await page.evaluate("id=>watchReplies.find(m=>m.type==='watchCoachReply'&&m.id===id)", rid)
            request = "Make the third set of barbell bench press 195 lb today"
            offer = await wrist(request)
            assert offer.get("confirmId"), offer
            assert await page.evaluate(BENCH) == before
            wrong = await wrist("Confirm", changeId="different-review", answer="confirm")
            assert not wrong["ok"] and not wrong.get("confirmId") and await page.evaluate(BENCH) == before
            result = await wrist("Confirm", changeId=offer["confirmId"], answer="confirm")
            assert result["ok"] and result["text"] == "Saved.", result
            after = await page.evaluate(BENCH)
            assert after != before and any(any(r["w"]=="195" for r in b["item"].get("setTargets",{}).get("rows",[])) for b in after)
            repeat = await wrist("Confirm", changeId=offer["confirmId"], answer="confirm")
            assert not repeat["ok"] and await page.evaluate(BENCH) == after
            await page.reload()
            await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
            assert await page.evaluate(BENCH) == after and not denied
            print("Watch review saved one exact change and survived reload; mismatched/repeated taps did not write; no provider requests.")
            await browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)

if __name__ == "__main__":
    asyncio.run(main())
