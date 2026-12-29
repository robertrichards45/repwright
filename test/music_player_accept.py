"""Workout music player like a music app (owner request 2026-12-15): in the iPhone app, Now playing shows the cover,
song, artist and album, a position you can drag, play/pause, previous/next, shuffle, repeat and the library's
playlists. Simulated native music library (the real one needs an iPhone build); no network."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
NATIVE = """
window.RW_NATIVE={platform:'ios',guidedCoach:true,appleMusic:true};
window.lib={state:'playing',title:'Lose Yourself',artist:'Eminem',album:'8 Mile',duration:326,position:40,shuffle:'off',repeat:'off',
  artwork:'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z'};
window.sent=[];
window.ReactNativeWebView={postMessage:raw=>{const m=JSON.parse(raw);if(m.type!=='appleMusic')return;sent.push(m);const L=window.lib;let r={ok:true};
  if(m.action==='pause')L.state='paused';if(m.action==='resume'||m.action==='play')L.state='playing';
  if(m.action==='next'){L.title='Till I Collapse';L.position=0;}if(m.action==='previous'){L.title='Lose Yourself';L.position=0;}
  if(m.action==='shuffle')L.shuffle=m.term;if(m.action==='repeat')L.repeat=m.term;if(m.action==='seek')L.position=Number(m.term);
  if(m.action==='playlists')r={ok:true,playlists:['Leg day','Heavy hitters']};
  else if(m.action==='playlist'){L.title='Thunderstruck';L.artist='AC/DC';L.position=0;r={ok:true,...L};}
  else r={ok:true,...L};
  setTimeout(()=>window.dispatchEvent(new CustomEvent('rw-apple-music',{detail:{id:m.id,...r}})),window.delay||30);}};
"""

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
        async def lb(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
            return await r.continue_()
        await ctx.route("**/*", lb); await ctx.add_init_script(NATIVE)
        page = await ctx.new_page(); page.set_default_timeout(8000); errors=[]; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#today")
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Workout music", exact=True).click()
        panel = page.get_by_role("dialog", name="Workout music", exact=True)
        # Opens straight onto what's playing: no extra "Now playing" button to find first.
        now = panel.locator(".music-card")
        await expect(now).to_contain_text("Lose Yourself"); await expect(now).to_contain_text("Eminem · 8 Mile")
        check(await panel.locator("#rwNowArt").is_visible(), "cover art shown")
        await expect(panel.locator("#rwNowDur")).to_have_text("5:26"); await expect(panel.locator("#rwNowPos")).to_have_text("0:40")
        # One play/pause button between previous and next, named for what it does now.
        await expect(panel.locator("#rwNowToggle")).to_have_attribute("aria-label", "Pause music")
        await panel.locator("#rwNowToggle").click(); await expect(panel.locator("#rwNowToggle")).to_have_attribute("aria-label", "Play music")
        await panel.locator("#rwNowToggle").click(); await expect(panel.locator("#rwNowToggle")).to_have_attribute("aria-label", "Pause music")
        check(await panel.get_by_role("button", name="Now playing and controls").count() == 0 and await panel.get_by_role("button", name="Pause music").count() == 1,
              "no duplicate Play / Now playing buttons")
        await panel.get_by_role("button", name="Next song").click(); await expect(now).to_contain_text("Till I Collapse")
        await panel.locator("#rwNowShuffle").click(); await expect(panel.locator("#rwNowShuffle")).to_have_text("Shuffle on")
        await panel.locator("#rwNowRepeat").click(); await expect(panel.locator("#rwNowRepeat")).to_have_text("Repeat all")
        await panel.locator("#rwNowRepeat").click(); await expect(panel.locator("#rwNowRepeat")).to_have_text("Repeat one")
        await panel.locator("#rwNowSeek").evaluate("el=>{el.value='120';el.dispatchEvent(new Event('input'));el.dispatchEvent(new Event('change'));}")
        await expect(panel.locator("#rwNowPos")).to_have_text("2:00")
        check(any(m["action"] == "seek" and m["term"] == "120" for m in await page.evaluate("()=>sent")), "dragging the position seeks the song")
        await panel.get_by_role("button", name="Playlists", exact=True).click()
        await panel.get_by_role("button", name="Heavy hitters").click()
        await expect(now).to_contain_text("Thunderstruck")
        check(any(m["action"] == "playlist" and m["term"] == "Heavy hitters" for m in await page.evaluate("()=>sent")), "picking a playlist plays it")
        await page.evaluate("()=>{window.lib.position=200}"); await page.wait_for_timeout(2300)
        await expect(panel.locator("#rwNowPos")).to_have_text("3:20")
        check(True, "the position keeps updating while the player is open")
        # A second tap while the music app is still answering the first waits its turn instead of being dropped.
        await page.evaluate("()=>{window.delay=600}")
        await panel.get_by_role("button", name="Previous song").click()
        await panel.get_by_role("button", name="Playlists", exact=True).click()
        await expect(panel.get_by_role("button", name="Heavy hitters")).to_be_visible()
        await expect(now).to_contain_text("Lose Yourself")
        check(True, "a tap during a slow answer still opens the playlists")
        # Two quick Repeat taps step twice (one, then off, then all), each from the state the first one left.
        await expect(panel.locator("#rwNowRepeat")).to_have_text("Repeat one")
        await panel.locator("#rwNowRepeat").click(); await panel.locator("#rwNowRepeat").click()
        await expect(panel.locator("#rwNowRepeat")).to_have_text("Repeat all")
        repeats = [m["term"] for m in await page.evaluate("()=>sent") if m["action"] == "repeat"]
        check(repeats[-2:] == ["off", "all"], f"two quick Repeat taps send off, then all {repeats}")
        await page.evaluate("()=>{window.delay=30}")
        # Nothing playing yet (fresh app, empty Now Playing): the controls still open, with Play, instead of doing nothing.
        await panel.get_by_role("button", name="Done").click()
        await page.evaluate("()=>{window.lib={state:'stopped',shuffle:'off',repeat:'off'}}")
        await page.get_by_role("button", name="Workout music", exact=True).click()
        panel = page.get_by_role("dialog", name="Workout music", exact=True); now = panel.locator(".music-card")
        await expect(now).to_contain_text("Nothing playing")
        await expect(panel.locator("#rwNowToggle")).to_have_attribute("aria-label", "Play music")
        await page.evaluate("()=>{window.lib={state:'stopped',title:'Stronger',artist:'Kanye West',album:'Graduation',duration:300,position:0,shuffle:'off',repeat:'off'}}")
        await panel.locator("#rwNowToggle").click()
        await expect(now).to_contain_text("Stronger")
        check(True, "with nothing playing, the card offers Play and starts the music")
        # Actual Play -> Done path: native may not count its own shared player as other audio yet.
        # The tap must prepare mixing before the delayed response, and Done must not cancel playback.
        await panel.get_by_role("button", name="Pause music").click()
        await expect(panel.locator("#rwNowToggle")).to_have_attribute("aria-label", "Play music")
        await page.evaluate("""()=>{window.fakeSession={type:'auto'};Object.defineProperty(navigator,'audioSession',{configurable:true,get:()=>window.fakeSession});
          window.delay=600;window.sent.length=0;}""")
        await panel.locator("#rwNowToggle").click()
        check(await page.evaluate("()=>window.fakeSession.type==='ambient'"), "Play prepares mixing before native reply")
        await panel.get_by_role("button", name="Done").click()
        await page.wait_for_timeout(850)
        await page.evaluate("()=>window.dispatchEvent(new CustomEvent('rw-audio-probe',{detail:{id:'push',other:false}}))")
        check(await page.evaluate("()=>window.lib.state==='playing'&&window.fakeSession.type==='ambient'&&sent.filter(m=>m.action==='resume').length===1&&!sent.some(m=>m.action==='pause'||m.action==='stop')"), "Done leaves playback going despite a delayed/false generic audio probe, without replay")
        await page.evaluate("()=>{window.delay=30;window.lib.state='paused'}")
        await page.wait_for_function("()=>window.fakeSession.type==='auto'",timeout=13000)
        check(await page.evaluate("()=>window.lib.state==='paused'&&sent.filter(m=>m.action==='resume').length===1"),"Read-only revalidation recognizes an external pause without starting playback")
        await page.get_by_role("button", name="Workout music", exact=True).click()
        panel=page.get_by_role("dialog",name="Workout music",exact=True)
        await expect(panel.locator("#rwNowToggle")).to_have_attribute("aria-label","Play music")
        await panel.locator("#rwNowToggle").click()
        await expect(panel.locator("#rwNowToggle")).to_have_attribute("aria-label","Pause music")
        await panel.locator("#rwNowToggle").click()
        await expect(panel.locator("#rwNowToggle")).to_have_attribute("aria-label","Play music")
        await panel.get_by_role("button", name="Done").click()
        check(await page.evaluate("()=>window.lib.state==='paused'&&window.fakeSession.type==='auto'"), "Intentional Pause remains paused after Done")
        await page.get_by_role("button", name="Workout music", exact=True).click()
        panel=page.get_by_role("dialog",name="Workout music",exact=True)
        # The music app doesn't answer (old build or Apple Music stuck): the tap says so instead of doing nothing.
        await panel.get_by_role("button", name="Done").click()
        await page.evaluate("()=>{window.ReactNativeWebView={postMessage:()=>{}}}")
        await page.get_by_role("button", name="Workout music", exact=True).click()
        panel = page.get_by_role("dialog", name="Workout music", exact=True)
        await expect(panel.locator("#rwNowArtist")).to_contain_text("didn’t respond", timeout=15000)
        check(True, "no answer from the music app is reported on screen")
        # iPhone said no to Apple Music before: it won't ask again, so the panel explains the Settings switch and opens it.
        await panel.get_by_role("button", name="Done").click()
        await page.evaluate("""()=>{window.RW_NATIVE.openSettings=true;window.sent=[];window.ReactNativeWebView={postMessage:raw=>{const m=JSON.parse(raw);sent.push(m);
          if(m.type==='appleMusic')setTimeout(()=>window.dispatchEvent(new CustomEvent('rw-apple-music',{detail:{id:m.id,ok:false,reason:'permission'}})),30);}}}""")
        await page.get_by_role("button", name="Workout music", exact=True).click()
        panel = page.get_by_role("dialog", name="Workout music", exact=True)
        await panel.get_by_role("button", name="Allow Apple Music access").click()
        await expect(panel.locator("#rwAppleStatus")).to_contain_text("Media & Apple Music")
        await panel.get_by_role("button", name="Open iPhone Settings").click()
        check(any(m.get("type") == "openSettings" for m in await page.evaluate("()=>sent")), "a refused Apple Music permission explains the Settings switch and opens iPhone Settings")
        # Music keeps playing under the app's own sounds: while the phone reports another app's audio, the page's
        # sounds are mixed ("ambient") instead of taking over as main media; back to normal when it stops.
        await panel.get_by_role("button", name="Done").click()
        await page.evaluate("""()=>{window.fakeSession={type:'auto'};Object.defineProperty(navigator,'audioSession',{configurable:true,get:()=>window.fakeSession});
          window.otherPlaying=true;window.probes=0;window.ReactNativeWebView={postMessage:raw=>{const m=JSON.parse(raw);
            if(m.type==='audioProbe'){probes++;setTimeout(()=>window.dispatchEvent(new CustomEvent('rw-audio-probe',{detail:{id:m.id,other:window.otherPlaying}})),20);}}};}""")
        await page.evaluate("()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));}")
        await page.wait_for_function("()=>window.fakeSession.type==='ambient'", timeout=3000)
        check(True, "with another app's music playing, the app's own sounds mix under it")
        await page.evaluate("()=>{window.otherPlaying=false}")
        await page.wait_for_function("()=>window.fakeSession.type==='auto'", timeout=12000)
        check(await page.evaluate("()=>probes>=2"), "when the music stops, the app's sounds go back to normal")
        # Owner report 2026-12-22 (music still cutting out): the phone pushes the change the moment another app's
        # music starts, so a sound between checks can't take over; checks run on every screen, every 4 seconds.
        await page.evaluate("()=>window.dispatchEvent(new CustomEvent('rw-audio-probe',{detail:{id:'push',other:true}}))")
        check(await page.evaluate("()=>window.fakeSession.type") == "ambient", "a pushed 'other music started' switches the app's sounds to mixing at once")
        await page.evaluate("()=>window.dispatchEvent(new CustomEvent('rw-audio-probe',{detail:{id:'push',other:false}}))")
        check(await page.evaluate("()=>window.fakeSession.type") == "auto", "a pushed 'other music stopped' puts them back")
        await page.evaluate("()=>{location.hash='#settings/all'}")
        before = await page.evaluate("()=>probes")
        await page.wait_for_function("n=>probes>n", arg=before, timeout=6000)
        check(True, "the check runs outside a workout too (Settings)")
        # With Spotify (or any other app) playing, a fallback timer tone never plays as media over it. (The phone's
        # regular check must report the same music, or its next answer would rightly undo the push.)
        await page.evaluate("()=>{window.otherPlaying=true;window.dispatchEvent(new CustomEvent('rw-audio-probe',{detail:{id:'push',other:true}}))}")
        # A routine check already in flight when the push arrived can answer with the old state once; the next one
        # reports the same music, so wait for the state to settle instead of reading it at that instant (CI flake).
        probe = "()=>{const was=window.RW_NATIVE.platform;window.RW_NATIVE.platform='ios';const r=window.__rw.musicProtected();window.RW_NATIVE.platform=was;return r===true;}"
        try:
            await page.wait_for_function(probe, timeout=10000)
            protected = True
        except Exception:
            protected = await page.evaluate(probe)
        check(protected is True, "another app's music (Spotify, a podcast) is protected from the fallback timer tone")
        check(not errors, f"no page errors {errors}")
        await browser.close()
        print("PASS Workout music player: cover, song, scrub, play/pause, next/previous, shuffle, repeat and playlists")
asyncio.run(main())
