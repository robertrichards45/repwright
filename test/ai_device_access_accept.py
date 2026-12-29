"""The installed web interface can enroll and remember an approved device without a passcode.
Runs a separate loopback server with synthetic credentials and a mocked provider."""
import asyncio
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
ADMIN = "synthetic-ai-device-admin-key-for-tests"
LEGACY = "fixture-legacy-app-pass"
TEST_CREDENTIAL = "synthetic-test-credential-for-device-access-only"
NATIVE_KEY = "synthetic-native-build-key-for-device-access-only"
SOURCE = r"""
const http=require('http'), listen=http.Server.prototype.listen;
http.Server.prototype.listen=function(...args){this.once('listening',()=>console.log('QA_PORT='+this.address().port));return listen.apply(this,args);};
global.fetch=async url=>{
  if(String(url).startsWith('https://api.openai.com/'))return Response.json({
    status:'completed',output:[{type:'message',content:[{type:'output_text',text:'Mock Coach reply'}]}]
  });
  return new Response('',{status:404});
};
require('./server');
"""
async def check(base):
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        await page.goto(base+"/#coach")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate("""async()=>{const s=window.__rw.state.S;
          await RWDB.put('kv','state',{...s,settings:{...s.settings,aiPass:'',aiConsent:true,aiConsentProvider:'openai',coachMicMuted:false}});}""")
        await page.reload()
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.locator('[data-act="liveCoach"]').first.click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Connect this device")
        await expect(page.locator("#liveCoachStart")).to_be_disabled()
        await page.get_by_role("link",name="Connect this device",exact=True).click()
        await expect(page.locator('[data-setv="aiPass"]')).to_have_count(0)
        await page.get_by_role("button",name="Connect this device",exact=True).click()
        await expect(page.locator("#aiAccessStatus")).to_contain_text("Waiting for approval")
        blocked=await page.evaluate("""async()=> (await fetch('/api/model-check',{method:'POST',
          headers:{'content-type':'application/json','x-rw-provider':'openai'},body:JSON.stringify({kind:'catalog'})})).status""")
        assert blocked==401
        admin=await p.request.new_context(base_url=base,extra_http_headers={"x-rw-access-key":ADMIN})
        pending=(await (await admin.get("/api/ai-access/admin/list")).json())["pending"]
        assert len(pending)==1 and pending[0]["approved"] is False
        assert (await admin.post("/api/ai-access/admin/approve",data={"id":pending[0]["id"]})).ok
        await expect(page.get_by_role("button",name="Disconnect AI access")).to_be_visible()
        assert await page.evaluate("async()=>{const h=await (await fetch('/api/health')).json();return h.deviceAccess.authorized&&!h.passcode;}")
        cookies=await ctx.cookies()
        session=next(c for c in cookies if c["name"]=="__Host-rw-ai-session")
        assert session["httpOnly"] and session["secure"] and session["sameSite"]=="Strict"
        assert await page.evaluate("()=>window.__rw.state.S.settings.aiPass")== ""
        await page.goto(base+"/#coach")
        await page.locator('[data-act="liveCoach"]').first.click()
        await expect(page.locator("#liveCoachStart")).to_be_enabled()
        # The actual public AI route accepts the authorized cookie with no x-rw-pass.
        async def catalog(tab):
            return await tab.evaluate("""async()=>{const r=await fetch('/api/model-check',{method:'POST',
              headers:{'content-type':'application/json','x-rw-provider':'openai'},body:JSON.stringify({kind:'catalog'})});return r.status;}""")
        assert await catalog(page)==200
        cross=await p.request.new_context(base_url=base,extra_http_headers={
            "cookie":session["name"]+"="+session["value"],"origin":"https://untrusted.example"})
        assert (await cross.post("/api/model-check",headers={"x-rw-provider":"openai"},data={"kind":"catalog"})).status==401
        await page.reload()
        assert await catalog(page)==200
        another=await browser.new_context(service_workers="block")
        guest=await another.new_page()
        await guest.goto(base)
        await guest.wait_for_function("()=>!!window.__rw?.state.S")
        assert await catalog(guest)==401
        wrong=await p.request.new_context(base_url=base,extra_http_headers={"x-rw-access-key":"wrong"})
        assert (await wrong.get("/api/ai-access/admin/list")).status==401
        # The separate capped test credential cannot turn into a lasting device session.
        testing=await p.request.new_context(base_url=base,extra_http_headers={"x-rw-pass":TEST_CREDENTIAL})
        assert (await testing.post("/api/ai-access/migrate",data={})).status==401
        for expected in (200,200,429):
            result=await testing.post("/api/model-check",headers={"x-rw-provider":"openai"},data={"kind":"catalog"})
            assert result.status==expected,result.status
        assert await catalog(page)==200
        # Users who already entered the legacy code automatically migrate it once.
        await guest.evaluate("""async pass=>{const s=window.__rw.state.S;await RWDB.put('kv','state',{...s,
          settings:{...s.settings,aiPass:pass,aiConsent:true,aiConsentProvider:'openai'}});}""",LEGACY)
        # Worst timing, every time: another part of the app asked for the server status just before the move finished, so
        # that answer still says "not approved". It used to be reused, and the old code stayed saved (1 run in 12 in CI).
        await guest.add_init_script("""(()=>{const real=window.fetch;let release=null;window.fetch=async(u,o)=>{const url=String(u?.url||u);
          if(url.includes('/api/ai-access/migrate')){
            const early=await real('/api/health',{cache:'no-store'}).then(r=>r.text());
            window.__earlyHealth=early;const done=await real(u,o);
            window.dispatchEvent(new Event('online'));   // a second status check starts, answered from before the move
            return done;}
          if(url.includes('/api/health')&&window.__earlyHealth){const t=window.__earlyHealth;window.__earlyHealth=null;await new Promise(r=>setTimeout(r,400));
            return new Response(t,{headers:{'content-type':'application/json'}});}
          return real(u,o);};})()""")
        await guest.reload()
        await guest.wait_for_function("async()=>{const h=await (await fetch('/api/health')).json();return h.deviceAccess.authorized&&!h.passcode;}")
        await guest.wait_for_function("()=>window.__rw.state.S.settings.aiPass===''")
        assert await catalog(guest)==200
        # The signed TestFlight shell's separate build key remains usable
        # without an approval, and cannot mint a durable trusted-device session.
        native=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
        await native.add_init_script("window.RW_NATIVE={appPass:"+json.dumps(NATIVE_KEY)+"};")
        native_page=await native.new_page()
        await native_page.goto(base+"/#coach")
        await native_page.wait_for_function("()=>window.__rw?.state.S.settings.aiPass===" + json.dumps(NATIVE_KEY))
        await native_page.evaluate("""async()=>{const s=window.__rw.state.S;await RWDB.put('kv','state',{...s,
          settings:{...s.settings,aiConsent:true,aiConsentProvider:'openai',coachMicMuted:false}});}""")
        await native_page.reload()
        await native_page.wait_for_function("()=>window.__rw?.state.S.settings.aiPass===" + json.dumps(NATIVE_KEY))
        await native_page.locator('[data-act="liveCoach"]').first.click()
        await expect(native_page.locator("#liveCoachStart")).to_be_enabled()
        await expect(native_page.get_by_role("link",name="Connect this device",exact=True)).to_have_count(0)
        assert await native_page.evaluate("""async()=>{const h=await (await fetch('/api/health')).json();
          const r=await fetch('/api/model-check',{method:'POST',headers:{'content-type':'application/json',
            'x-rw-provider':'openai','x-rw-pass':window.__rw.state.S.settings.aiPass},body:'{"kind":"catalog"}'});
          return !h.deviceAccess.authorized&&r.status===200;}""")
        build=await p.request.new_context(base_url=base,extra_http_headers={"x-rw-pass":NATIVE_KEY})
        assert (await build.post("/api/ai-access/migrate",data={})).status==401
        await native_page.goto(base+"/#settings/ai")
        await expect(native_page.get_by_role("button",name="Use trusted-device access")).to_be_visible()
        await expect(native_page.locator('[data-setv="aiPass"]')).to_have_count(0)
        # Disconnecting a trusted phone invalidates its server-side credential.
        await page.goto(base+"/#settings/ai")
        await page.get_by_role("button",name="Disconnect AI access").click()
        await expect(page.get_by_role("button",name="Connect this device",exact=True)).to_be_visible()
        assert await catalog(page)==401
        assert not errors,errors
        await browser.close()

def main():
    with tempfile.TemporaryDirectory(prefix="rw-access-fixture-") as folder:
        env={**os.environ,"PORT":"0","OPENAI_API_KEY":"fixture-unused","APP_PASSCODE":LEGACY,
             "RW_AI_ACCESS_FILE":str(Path(folder)/"devices.json"),"RW_AI_ACCESS_ADMIN_KEY":ADMIN,
             "TEST_PASSCODE_SHA256":hashlib.sha256(TEST_CREDENTIAL.encode()).hexdigest(),"TEST_AI_DAILY_REQUESTS":"2",
             "APP_BUILD_KEY_REPOSITORY":"fixture/beyondrep","APP_BUILD_KEY":NATIVE_KEY,
             "RW_USAGE_LEDGER_FILE":"","RW_FEEDBACK_FILE":"","RW_DIAGNOSTICS_DIR":"","RAILWAY_PUBLIC_DOMAIN":""}
        child=subprocess.Popen(["node","-e",SOURCE],cwd=ROOT,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
        try:
            for line in child.stdout:
                match=re.search(r"QA_PORT=(\d+)",line)
                if match: break
            else: raise RuntimeError("Fixture server did not start")
            asyncio.run(check("http://localhost:"+match.group(1)))
        finally:
            child.terminate()
            child.wait(timeout=15)
    print("PASS trusted device approval, real Coach UI, no-code authorization, migration, reload and revocation")

if __name__=="__main__":
    main()
