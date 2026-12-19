"""Convert an Everkinetic (CC BY-SA 4.0) two-pose drawing into the app's illustration format: white line art on a
transparent background, both poses cropped to one shared box so they line up, 384 px WebP, frames start/end/start.
Usage: python3 tools/everkinetic_import.py <everkinetic images-web dir> <everkinetic-name> <app-folder>
Afterwards: add the folder to RW_EXERCISE_ART.map and .everkinetic, review it, record it in
test/fixtures/exercise-art-reviewed.json and run node tools/exercise_demo_register.js."""
import os, sys
from PIL import Image, ImageOps
src, name, slug = sys.argv[1:4]
out = os.path.join(os.path.dirname(__file__), "..", "public", "exercise-art", slug); os.makedirs(out, exist_ok=True)
def alpha(path):
    g = ImageOps.grayscale(Image.open(path).convert("RGB"))
    return ImageOps.invert(g).point(lambda v: 0 if v < 24 else min(255, int(v * 1.15)))
a1, a2 = alpha(f"{src}/{name}-1.png"), alpha(f"{src}/{name}-2.png")
b1, b2 = a1.getbbox(), a2.getbbox()
box = (min(b1[0], b2[0]), min(b1[1], b2[1]), max(b1[2], b2[2]), max(b1[3], b2[3]))
w, h = box[2] - box[0], box[3] - box[1]; side = int(max(w, h) * 1.06)
cx, cy = (box[0] + box[2]) // 2, (box[1] + box[3]) // 2
sq = (cx - side // 2, cy - side // 2, cx - side // 2 + side, cy - side // 2 + side)
for i, a in ((1, a1), (2, a2), (3, a1)):
    m = Image.new("L", (side, side), 0); m.paste(a.crop((max(0, sq[0]), max(0, sq[1]), sq[2], sq[3])), (max(0, -sq[0]), max(0, -sq[1])))
    m = m.resize((384, 384), Image.LANCZOS)
    img = Image.new("RGBA", (384, 384), (255, 255, 255, 0)); img.putalpha(m)
    img.save(os.path.join(out, f"{i}.webp"), "WEBP", quality=86, method=6)
print("wrote", out)
