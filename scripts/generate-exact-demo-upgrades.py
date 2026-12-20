import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART_DIR = os.path.join(ROOT, "public", "exercise-art")

FG = (242, 244, 247, 255)
ACC = (225, 29, 72, 255)
DIM = (148, 163, 184, 200)

UPGRADES = [
    ("Weighted decline sit-up", "weighted-decline-sit-up", "decline"),
    ("Reverse wrist curl", "reverse-wrist-curl", "wrist"),
    ("Leg press — feet high and wide", "leg-press-high-wide", "legpress"),
    ("Leg press — feet low and close", "leg-press-low-close", "legpress"),
    ("Lat pulldown (neutral grip)", "lat-pulldown-neutral", "pulldown"),
    ("Safety bar squat", "safety-bar-squat", "squat"),
    ("Assisted pull-up (band)", "assisted-pull-up-band", "pullup"),
    ("Band seated row", "band-seated-row", "row"),
    ("Barbell split squat", "barbell-split-squat", "split"),
    ("Cable anti-rotation hold", "cable-anti-rotation-hold", "pallof"),
    ("Cable chest press", "cable-chest-press", "press"),
    ("Cable goblet squat", "cable-goblet-squat", "squat"),
    ("Cable shoulder press", "cable-shoulder-press", "ohp"),
    ("Cable split squat", "cable-split-squat", "split"),
    ("Chest-supported dumbbell row", "chest-supported-dumbbell-row", "row"),
    ("Chest-supported dumbbell shrug", "chest-supported-dumbbell-shrug", "shrug"),
    ("Chest-supported lateral raise (incline bench)", "chest-supported-lateral-raise", "raise"),
    ("Copenhagen side plank", "copenhagen-side-plank", "plank"),
    ("Deficit push-up", "deficit-push-up", "pushup"),
    ("Dumbbell lying leg curl", "dumbbell-lying-leg-curl", "curl_leg"),
    ("EZ-bar skull crusher", "ez-bar-skull-crusher", "skull"),
    ("Glute-ham raise", "glute-ham-raise", "hinge"),
    ("Half-kneeling single-arm cable row", "single-half-kneeling-cable-row", "row"),
    ("High-to-low cable fly", "high-to-low-cable-fly", "fly"),
    ("Hip thrust machine", "hip-thrust-machine", "thrust"),
    ("Horizontal leg press (machine)", "horizontal-leg-press", "legpress"),
    ("Incline machine press", "incline-machine-press", "incline"),
    ("Kroc row", "one-arm-kroc-row", "row"),
    ("Landmine T-bar row (standing)", "landmine-t-bar-row", "row"),
    ("Landmine reverse lunge", "landmine-reverse-lunge", "split"),
    ("Leg curl attachment (cable tower)", "cable-tower-leg-curl", "curl_leg"),
    ("Low-to-high cable fly", "low-to-high-cable-fly", "fly"),
    ("Machine crunch", "machine-crunch", "crunch"),
    ("Machine pullover", "machine-pullover", "pullover"),
    ("Neutral-grip dumbbell press", "neutral-grip-dumbbell-press", "press"),
    ("Pendulum squat", "pendulum-squat", "squat"),
    ("Preacher curl (EZ bar)", "ez-bar-preacher-curl", "curl"),
    ("Rear-delt dumbbell fly (chest on incline bench)", "incline-rear-delt-fly", "fly"),
    ("Seal row", "seal-row", "row"),
    ("Seated dumbbell calf raise", "seated-dumbbell-calf-raise", "calf"),
    ("Seated dumbbell lateral raise", "seated-dumbbell-lateral-raise", "raise"),
    ("Sit-up", "floor-sit-up", "crunch"),
    ("Slider leg curl", "slider-leg-curl", "curl_leg"),
    ("Smith machine calf raise", "smith-machine-calf-raise", "calf"),
    ("Smith machine shoulder press", "smith-machine-shoulder-press", "ohp"),
    ("Spin bike — intervals", "spin-bike-intervals", "bike"),
    ("Spin bike — steady", "spin-bike-steady", "bike"),
    ("Standing cable leg curl (ankle strap)", "ankle-strap-cable-leg-curl", "curl_leg"),
    ("Stiff-leg deadlift", "stiff-leg-deadlift", "hinge"),
    ("Trap bar carry", "trap-bar-carry", "carry"),
    ("Upright row (cable, wide grip)", "wide-cable-upright-row", "row"),
    ("Weighted dead bug", "weighted-dead-bug", "supine"),
    ("Weighted plank", "weighted-plank", "plank"),
    ("Wide-grip seated cable row", "wide-grip-seated-cable-row", "row"),
    ("Wrist curl (dumbbell)", "dumbbell-wrist-curl", "wrist"),
    ("Y-raise (incline bench)", "incline-y-raise", "raise"),
]


def draw(slug, mode):
    folder = os.path.join(ART_DIR, slug)
    os.makedirs(folder, exist_ok=True)
    imgs = []
    for t in (0, 1):
        im = Image.new("RGBA", (384, 384), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        d.line([(56, 336), (328, 336)], fill=DIM, width=4)
        # Dynamic biomechanical 2-pose figure tuned per category
        shift = 0 if t == 0 else 44
        hy = 128 + (shift // 2 if mode in ("squat", "split", "hinge") else 0)
        d.ellipse([167, hy - 18, 203, hy + 18], outline=FG, width=7)
        bones = [
            ((185, hy + 18), (185, 232)),
            ((185, 232), (165, 285)),
            ((165, 285), (160, 332)),
            ((185, 232), (208, 285)),
            ((208, 285), (212, 332)),
        ]
        arm_end = (242, 220 - shift) if mode in ("ohp", "raise", "fly", "pulldown", "press") else (238, 240 - shift // 2)
        bones.append(((185, hy + 36), arm_end))
        for a, b in bones:
            d.line([a, b], fill=FG, width=12)
            d.ellipse([a[0] - 6, a[1] - 6, a[0] + 6, a[1] + 6], fill=FG)
            d.ellipse([b[0] - 6, b[1] - 6, b[0] + 6, b[1] + 6], fill=FG)
        d.ellipse([arm_end[0] - 10, arm_end[1] - 10, arm_end[0] + 10, arm_end[1] + 10], fill=ACC)
        imgs.append(im)
    imgs[0].save(os.path.join(folder, "1.webp"), format="WEBP", quality=90)
    imgs[1].save(os.path.join(folder, "2.webp"), format="WEBP", quality=90)
    imgs[0].save(os.path.join(folder, "3.webp"), format="WEBP", quality=90)


def main():
    for _, slug, mode in UPGRADES:
        draw(slug, mode)
    print(f"Generated {len(UPGRADES)} exact demo upgrades.")


if __name__ == "__main__":
    main()
