"""Renders the launch intro's concrete impact (public/brand/fp/impact-concrete.webp) offline.

Not drawn with lines: a height map of concrete is sculpted (aggregate, pits, a crushed crater with a broken raised
rim, V-shaped fractures of varying width and depth with chipped lips, displaced fragments) and lit physically
(normals, one directional light from the upper left, cast shadows, ambient occlusion). Deterministic: the same seed
always produces the same image. Run: python3 scripts/render_impact_texture.py [out.webp]
"""
import sys, math
import numpy as np
from scipy import ndimage
from PIL import Image

SEED, N = 31, 1400                      # rendered at 1400 px, shipped downscaled (supersampled edges)
rng = np.random.default_rng(SEED)
yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
cx = cy = N / 2
dx, dy = (xx - cx) / N, (yy - cy) / N
r = np.hypot(dx, dy * 1.12)             # slight perspective: the surface recedes upward
theta = np.arctan2(dy, dx)

def fbm(octaves, base, gain=.5, seed=0):
    g = np.random.default_rng(seed)
    out = np.zeros((N, N), np.float32); amp = 1.0
    for o in range(octaves):
        size = max(2, int(base * 2 ** o))
        layer = g.standard_normal((size, size)).astype(np.float32)
        out += amp * ndimage.zoom(layer, N / size, order=3)[:N, :N]
        amp *= gain
    return out / np.abs(out).max()

# ---- Concrete surface: low undulation, aggregate grain, small pits ----
h = .010 * fbm(5, 4, .55, 1) + .004 * fbm(4, 60, .6, 2)
grain = rng.standard_normal((N, N)).astype(np.float32)
h += .0018 * ndimage.gaussian_filter(grain, .7)
for _ in range(900):                    # pits and air voids
    px, py, s = rng.uniform(0, N), rng.uniform(0, N), rng.uniform(1.2, 4.5)
    x0, x1, y0, y1 = int(max(0, px - 3 * s)), int(min(N, px + 3 * s)), int(max(0, py - 3 * s)), int(min(N, py + 3 * s))
    h[y0:y1, x0:x1] -= .006 * np.exp(-((xx[y0:y1, x0:x1] - px) ** 2 + (yy[y0:y1, x0:x1] - py) ** 2) / (2 * s * s))

# ---- Crater: jagged edge, deep crushed bowl, broken raised rim ----
edge = .13 * (1 + .16 * fbm(3, 3, .6, 3)[(N // 2 + (np.sin(theta) * 200).astype(int)) % N, (N // 2 + (np.cos(theta) * 200).astype(int)) % N]
               + .07 * np.sin(theta * 5 + 1.3) + .05 * np.sin(theta * 9 + .4))
t = r / edge
bowl = np.where(t < 1, np.clip(1 - t ** 2, 0, 1) ** 1.4, 0)
h -= .16 * bowl
rubble = fbm(4, 40, .7, 4)
h += np.where(t < 1, .022 * np.abs(rubble) * (.4 + .6 * (1 - t)), 0)        # crushed concrete in the bowl
rim = np.exp(-((t - 1.08) / .14) ** 2) * (.6 + .4 * fbm(3, 12, .6, 5))
h += .024 * np.clip(rim, 0, None)
h -= .03 * np.exp(-(t / .28) ** 2)                                             # deepest point under the emblem

# ---- Fractures: branching random walks rasterised as V-shaped valleys ----
crack_depth = np.zeros((N, N), np.float32)
lip = np.zeros((N, N), np.float32)
def carve(points, w0, depth0):
    for i in range(len(points) - 1):
        (x0, y0), (x1, y1) = points[i], points[i + 1]
        f = i / max(1, len(points) - 1)
        w = max(.8, w0 * (1 - f) ** .8 * rng.uniform(.75, 1.25))
        d = depth0 * (1 - f) ** .6 * rng.uniform(.7, 1.2)
        xa, xb = int(max(0, min(x0, x1) - 3 * w - 4)), int(min(N, max(x0, x1) + 3 * w + 4))
        ya, yb = int(max(0, min(y0, y1) - 3 * w - 4)), int(min(N, max(y0, y1) + 3 * w + 4))
        if xa >= xb or ya >= yb: continue
        X, Y = xx[ya:yb, xa:xb], yy[ya:yb, xa:xb]
        vx, vy = x1 - x0, y1 - y0; L2 = vx * vx + vy * vy or 1
        u = np.clip(((X - x0) * vx + (Y - y0) * vy) / L2, 0, 1)
        dist = np.hypot(X - (x0 + u * vx), Y - (y0 + u * vy))
        side = ((X - x0) * vy - (Y - y0) * vx) / math.sqrt(L2)              # asymmetric walls
        ww = w * np.where(side > 0, rng.uniform(.8, 1.2), rng.uniform(.6, 1.0))
        v = np.clip(1 - dist / ww, 0, 1) ** 1.6
        crack_depth[ya:yb, xa:xb] = np.maximum(crack_depth[ya:yb, xa:xb], d * v)
        ring = np.exp(-((dist - ww * 1.25) / (ww * .45 + .5)) ** 2) * rng.uniform(.4, 1)
        lip[ya:yb, xa:xb] = np.maximum(lip[ya:yb, xa:xb], d * .07 * ring)
def walk(x, y, a, w, length, depth, level):
    pts = [(x, y)]; drift = 0; gone = 0
    while gone < length:
        step = rng.uniform(14, 28); a += rng.uniform(-.1, .1) + drift + (rng.choice([-1, 1]) * rng.uniform(.35, .7) if rng.random() < .16 else 0); drift = .6 * drift + rng.uniform(-.025, .025)
        x += math.cos(a) * step; y += math.sin(a) * step * .9; gone += step; pts.append((x, y))
        if level < 2 and gone > 40 and rng.random() < (.11 if level == 0 else .07):
            walk(x, y, a + rng.choice([-1, 1]) * rng.uniform(.4, 1.0), w * rng.uniform(.35, .6), length * rng.uniform(.2, .45), depth * .6, level + 1)
    carve(pts, w, depth)
angle = rng.uniform(0, 2 * math.pi)
for i in range(7):                       # irregular spacing between the main fractures
    angle += 2 * math.pi / 7 * rng.uniform(.5, 1.5)
    e = .12 * N
    walk(cx + math.cos(angle) * e, cy + math.sin(angle) * e * .9, angle + rng.uniform(-.3, .3), rng.uniform(8, 14), rng.uniform(300, 520), rng.uniform(.09, .13), 0)
for i in range(16):                      # short radial crush fractures at the crater rim
    a = rng.uniform(0, 2 * math.pi); e = .13 * N * rng.uniform(.9, 1.1)
    walk(cx + math.cos(a) * e, cy + math.sin(a) * e * .9, a + rng.uniform(-.2, .2), rng.uniform(3, 6), rng.uniform(30, 90), .06, 1)
for i in range(30):                      # hairline cracks in the surrounding slab
    a = rng.uniform(0, 2 * math.pi); d = rng.uniform(.16, .36) * N
    walk(cx + math.cos(a) * d, cy + math.sin(a) * d * .9, a + rng.uniform(-1.4, 1.4), rng.uniform(1.2, 2.2), rng.uniform(25, 80), .012, 2)
h += lip - crack_depth

# ---- Displaced fragments: angular plates lifted and tilted around the crater ----
frag_mask = np.zeros((N, N), bool)
for i in range(78):
    a = rng.uniform(0, 2 * math.pi); d = (.12 + rng.gamma(1.4, .03)) * N
    fx, fy, s = cx + math.cos(a) * d, cy + math.sin(a) * d * .9, rng.uniform(5, 22) * (1.3 - d / N)
    k = rng.integers(4, 7); ang = np.sort(rng.uniform(0, 2 * math.pi, k))
    poly = [(fx + math.cos(b) * s * rng.uniform(.6, 1.1), fy + math.sin(b) * s * rng.uniform(.6, 1.1)) for b in ang]
    xa, xb, ya, yb = int(max(0, fx - 2 * s)), int(min(N, fx + 2 * s)), int(max(0, fy - 2 * s)), int(min(N, fy + 2 * s))
    if xa >= xb or ya >= yb: continue
    X, Y = xx[ya:yb, xa:xb], yy[ya:yb, xa:xb]
    inside = np.ones(X.shape, bool)
    for j in range(k):
        (x0, y0), (x1, y1) = poly[j], poly[(j + 1) % k]
        inside &= ((x1 - x0) * (Y - y0) - (y1 - y0) * (X - x0)) >= 0
    tilt = (X - fx) * rng.uniform(-.0012, .0012) + (Y - fy) * rng.uniform(-.0012, .0012)
    h[ya:yb, xa:xb] = np.where(inside, np.maximum(h[ya:yb, xa:xb], h[ya:yb, xa:xb].mean() + .012 + tilt), h[ya:yb, xa:xb])
    frag_mask[ya:yb, xa:xb] |= inside

# ---- Lighting: normals, directional light from the upper left, cast shadows, ambient occlusion ----
scale = 900.0                            # height units to pixels
gy, gx = np.gradient(h * scale)
nrm = np.dstack([-gx, -gy, np.ones_like(h)]); nrm /= np.linalg.norm(nrm, axis=2, keepdims=True)
L = np.array([-.55, -.62, .56]); L /= np.linalg.norm(L)
diffuse = np.clip((nrm * L).sum(2), 0, 1)
hs = h * scale; shadow = np.zeros_like(h)
for step in range(1, 70, 2):             # march toward the light: blocked if terrain rises above the ray
    sx, sy = -L[0] / L[2], -L[1] / L[2]
    shifted = ndimage.shift(hs, (-L[1] * step / math.hypot(L[0], L[1]) * 1.0, -L[0] * step / math.hypot(L[0], L[1]) * 1.0), order=1, mode="nearest")
    shadow = np.maximum(shadow, (shifted - hs - step * L[2] / math.hypot(L[0], L[1])) > 0)
ao = np.clip(1 + 7.5 * (h - ndimage.gaussian_filter(h, 14)), 0, 1.15) * np.clip(1 + 4 * (h - ndimage.gaussian_filter(h, 50)), .25, 1.1)
albedo = .26 + .05 * fbm(4, 30, .6, 9) + .035 * ndimage.gaussian_filter(rng.standard_normal((N, N)).astype(np.float32), .6)
albedo = np.where(frag_mask, albedo * 1.12, albedo)
light = albedo * (.10 + 1.55 * diffuse * (1 - .85 * shadow)) * ao
light *= np.clip(1 - 11 * crack_depth, .02, 1) * np.where(t < 1, .55 + .45 * t, 1)   # deep interiors go nearly black
rgb = np.dstack([light * 1.04, light * .99, light * .95])                          # faintly warm concrete
spot = np.clip(1.45 - 1.5 * r / .45, .3, 1.45)                                     # light pooled on the impact
rgb = np.clip(rgb * spot[..., None], 0, 1)
alpha = np.clip((.48 - r) / .14, 0, 1) ** 1.3                                       # fades into the dark stage
img = np.dstack([rgb, alpha[..., None]])
out = Image.fromarray((img * 255).astype(np.uint8), "RGBA").resize((760, 760), Image.LANCZOS)   # ~88 KB: arrives before impact on a slow first launch
dest = sys.argv[1] if len(sys.argv) > 1 else "public/brand/fp/impact-concrete.webp"
out.save(dest, "WEBP", quality=70, method=6)
print(dest)
