"""Forged launch only covers a normal home entry and never follows users into another screen."""
import asyncio
import os

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

FIXTURE = """() => {
  window.introAudio = {made:0, played:0, closed:0};
  const realTimeout = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...args) => realTimeout(fn, ms === 180 ? 10000 : ms, ...args);
  Object.defineProperty(navigator,"audioSession",{configurable:true,value:{type:"ambient",state:"inactive"}});
  window.AudioContext = class {
    constructor(){window.introAudio.made++;this.state="suspended";this.sampleRate=8000;this.currentTime=0;this.destination={};}
    resume(){if(window.introResumeImmediately){this.state="running";return Promise.resolve();} return new Promise(resolve=>{window.releaseIntroAudio=()=>{this.state="running";resolve()}});}
    close(){window.introAudio.closed++;this.state="closed";return Promise.resolve();}
    createBuffer(channel,n){return {getChannelData:()=>new Float32Array(n)};}
    decodeAudioData(bytes,ok){const buf={duration:3.15,numberOfChannels:1};if(ok)ok(buf);return Promise.resolve(buf);}
    createBufferSource(){return {connect(){},start(at){if (!Number.isFinite(at)) throw new TypeError("Invalid impact time");window.introAudio.played++;}};}
    createGain(){return {connect(){},gain:{}};}
  };
}"""

async def context_for(browser):
    context = await browser.new_context(viewport={"width":390,"height":844},is_mobile=True)
    await context.route("**/*",lambda r: r.continue_() if r.request.url.startswith(BASE+"/") and
                        r.request.method=="GET" else r.abort())
    await context.add_init_script(f"({FIXTURE})();")
    return context

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for destination in ("#train","#coach","#history"):
            deep = await context_for(browser)
            page = await deep.new_page()
            await page.add_init_script("localStorage.setItem('br-forged-launch-sound-v1','1')")
            await page.goto(BASE+"/"+destination)
            assert await page.locator(".br-launch").count() == 0, destination
            assert await page.evaluate("introAudio.made") == 0, destination
            await deep.close()

        early = await context_for(browser)
        page = await early.new_page()
        release_app = asyncio.Event()
        requested_app = asyncio.Event()
        async def hold_app(route):
            requested_app.set()
            await release_app.wait()
            await route.continue_()
        await page.route("**/app.js", hold_app)
        await page.add_init_script("localStorage.setItem('br-forged-launch-sound-v1','0')")
        try:
            await page.goto(BASE, wait_until="commit")
            await expect(page.locator(".br-launch")).to_be_visible(timeout=3000)
            await asyncio.wait_for(requested_app.wait(), timeout=3)
            assert not release_app.is_set()
            await page.get_by_role("button",name="Skip",exact=True).click()
            assert await page.locator(".br-launch").count() == 0
        finally:
            release_app.set()
        await page.wait_for_load_state("domcontentloaded")
        await early.close()

        home = await context_for(browser)
        page = await home.new_page()
        await page.add_init_script("localStorage.setItem('br-forged-launch-sound-v1','1')")
        await page.goto(BASE+"/#today")
        await expect(page.locator(".br-launch")).to_be_visible()
        await page.wait_for_function("() => introAudio.made === 1")
        await page.evaluate("location.hash='coach'")
        await expect(page.get_by_role("button",name="Talk to Coach",exact=True).first).to_be_visible()
        assert await page.locator(".br-launch").count() == 0
        await page.evaluate("releaseIntroAudio()")
        assert await page.evaluate("introAudio") == {"made":1,"played":0,"closed":1}
        assert await page.evaluate("localStorage.getItem('br-forged-launch-sound-v1')") == "1"
        await home.close()

        changed = await context_for(browser)
        page = await changed.new_page()
        await page.add_init_script("""localStorage.setItem('br-forged-launch-sound-v1','1');
          const schedule = window.setTimeout;
          window.setTimeout = (fn,ms,...args) => schedule(fn,ms===180?10000:ms,...args);""")
        await page.goto(BASE)
        await expect(page.locator(".br-launch")).to_be_visible()
        await page.wait_for_function("() => introAudio.made === 1")
        await page.evaluate("""() => {navigator.audioSession.type = 'play-and-record'; releaseIntroAudio()}""")
        await expect(page.locator(".br-launch")).to_be_visible()
        assert await page.evaluate("introAudio") == {"made":1,"played":0,"closed":1}
        await changed.close()

        quiet = await context_for(browser)
        page = await quiet.new_page()
        await page.add_init_script("localStorage.setItem('br-forged-launch-sound-v1','0')")
        await page.goto(BASE)
        await expect(page.locator(".br-launch")).to_be_visible()
        assert await page.evaluate("introAudio.made") == 0
        # As soon as the keyboard focuses the app underneath, the splash goes away.
        await page.get_by_role("button",name="Start blank workout",exact=True).focus()
        assert await page.locator(".br-launch").count() == 0
        await page.evaluate("location.hash='settings'")
        sound = page.locator("#launchSoundSetting")
        await expect(sound).not_to_be_checked()
        await sound.check()
        assert await page.evaluate("localStorage.getItem('br-forged-launch-sound-v1')") == "1"
        await sound.uncheck()
        assert await page.evaluate("localStorage.getItem('br-forged-launch-sound-v1')") == "0"
        await quiet.close()

        default_audio = await context_for(browser)
        page = await default_audio.new_page()
        await page.add_init_script("navigator.audioSession.type='auto'; navigator.audioSession.state='inactive'; window.introResumeImmediately=true;")
        await page.goto(BASE)
        await expect(page.locator(".br-launch.br-go")).to_be_visible()
        await expect(page.locator(".br-launch")).to_have_count(0, timeout=10000)
        assert await page.evaluate("introAudio") == {"made":0,"played":0,"closed":0}
        assert await page.evaluate("navigator.audioSession.type") == "auto"
        await default_audio.close()

        preview = await context_for(browser)
        page = await preview.new_page()
        await page.add_init_script("window.introResumeImmediately=true")
        await page.goto(BASE+"/forged-intro.html")
        assert await page.evaluate("introAudio.made") == 0
        await page.get_by_role("button",name="Play intro").click()
        await expect(page.locator(".br-launch")).to_be_visible()
        # The fracture is the pre-rendered, physically lit concrete texture, not drawn strokes.
        cracks = page.locator("img.br-launch-cracks")
        await expect(cracks).to_have_count(1)
        await expect(cracks).to_have_attribute("src","brand/fp/impact-concrete.webp")
        await page.wait_for_function("() => document.querySelector('img.br-launch-cracks')?.naturalWidth===760")
        await expect(page.locator(".br-launch")).to_have_css("animation-duration","4s")
        await expect(page.locator(".br-launch-controls button")).to_have_count(1)
        await page.wait_for_function("() => introAudio.played === 1")
        await page.get_by_role("button",name="Skip",exact=True).click()
        assert await page.locator(".br-launch").count() == 0
        assert await page.evaluate("introAudio.closed") == 1
        await expect(page.locator("#forged-audio-result")).to_contain_text("Audio playback started")
        await browser.close()
    print("PASS forged launch: cold deep links skip splash, navigation and keyboard dismiss it, automatic audio yields to non-ambient mode, explicit preview still plays.")

asyncio.run(main())
