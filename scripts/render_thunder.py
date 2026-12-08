"""Renders the launch thunder (public/brand/fp/thunder-impact.m4a) from scripts/render_thunder.html.
Needs Playwright (Chromium), numpy and ffmpeg. Peak-normalises to -1 dBFS with gentle tanh soft limiting (no clipping),
then encodes mono AAC 96 kb/s. Run: python3 scripts/render_thunder.py [out.m4a]"""
import asyncio, os, subprocess, sys, tempfile, wave
import numpy as np
from playwright.async_api import async_playwright

async def render():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page()
        await pg.goto("file://" + os.path.abspath(os.path.join(os.path.dirname(__file__), "render_thunder.html")))
        x = np.array(await pg.evaluate("() => render()"), dtype=np.float32); await b.close(); return x

x = asyncio.run(render())
x = x[: int(44100 * 3.155)]
x = np.tanh(1.6 * x / np.abs(x).max()) ; x *= 10 ** (-1 / 20) / np.abs(x).max()
fade = int(44100 * .25); x[-fade:] *= np.linspace(1, 0, fade)
dest = sys.argv[1] if len(sys.argv) > 1 else "public/brand/fp/thunder-impact.m4a"
with tempfile.TemporaryDirectory() as d:
    wav = os.path.join(d, "t.wav")
    with wave.open(wav, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(44100); w.writeframes((x * 32767).astype(np.int16).tobytes())
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", wav, "-c:a", "aac", "-b:a", "96k", "-ac", "1", dest], check=True)
print(dest, "peak -1 dBFS")
