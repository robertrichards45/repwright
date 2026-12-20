import os
import math
import hashlib
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART_DIR = os.path.join(ROOT, "public", "exercise-art")

FG = (242, 244, 247, 255)
ACC = (225, 29, 72, 255)
DIM = (148, 163, 184, 210)
BACK = (180, 185, 195, 160)


def pt(origin, length, deg):
    r = math.radians(deg)
    return (origin[0] + length * math.cos(r), origin[1] + length * math.sin(r))


def limb(d, a, b, width=11, color=FG):
    d.line([a, b], fill=color, width=width)
    r = width / 2.0
    d.ellipse([a[0] - r, a[1] - r, a[0] + r, a[1] + r], fill=color)
    d.ellipse([b[0] - r, b[1] - r, b[0] + r, b[1] + r], fill=color)


# Biomechanical specs for all 105 newly created/upgraded demonstrations:
# slug: (support, equip, bilateral, torso_0, arm_0, fore_0, hip_0, knee_0, torso_1, arm_1, fore_1, hip_1, knee_1, extra)
SPECS = {
    # --- 49 previously missing exercises ---
    "single-leg-leg-press": ("legpress", "sled_1leg", "1leg", -135, -35, -55, -20, 45, -135, -35, -55, -5, 10, 0),
    "cable-leg-extension": ("chair", "cable_low", "1leg", -95, 80, 90, 0, 88, -95, 80, 90, -5, 5, 1),
    "single-leg-extension": ("chair", "machine_leg", "1leg", -90, 75, 85, 0, 92, -90, 75, 85, 0, 4, 2),
    "spanish-squat-band": ("stand", "band_knee", "2leg", -86, 10, 0, 85, 92, -72, 15, 5, 145, 35, 3),
    "tibialis-raise": ("wall", "none", "2leg", -84, 92, 92, 85, 88, -84, 92, 92, 84, 86, 4),
    "barbell-floor-press": ("supine", "barbell", "2arm", 180, 0, -90, -40, 55, 180, -88, -88, -40, 55, 5),
    "dumbbell-floor-press": ("supine", "db2", "2arm", 178, 5, -92, -45, 60, 178, -92, -92, -45, 60, 6),
    "low-to-high-cable-press": ("stand", "cable_low", "2arm", -82, 35, -20, 88, 92, -78, -42, -42, 88, 92, 7),
    "single-arm-cable-fly": ("stand", "cable_mid", "1arm", -88, 15, 10, 88, 92, -88, -5, -15, 88, 92, 8),
    "landmine-press-two-hands": ("stand", "landmine", "2arm", -80, 20, -45, 88, 90, -76, -45, -45, 88, 90, 9),
    "cable-lateral-raise": ("stand", "cable_low", "1arm", -90, 82, 80, 88, 90, -90, -5, -5, 88, 90, 10),
    "lean-away-cable-lateral-raise": ("stand_lean", "cable_low", "1arm", -76, 85, 82, 88, 90, -76, -8, -8, 88, 90, 11),
    "band-chest-press": ("stand", "band_back", "2arm", -85, 15, 0, 86, 92, -82, -5, -5, 86, 92, 12),
    "band-hip-hinge": ("stand", "band_floor", "2leg", -30, 88, 88, 120, 75, -88, 88, 88, 90, 90, 13),
    "cable-external-rotation": ("stand", "cable_mid", "1arm", -90, 85, 0, 88, 90, -90, 85, -70, 88, 90, 14),
    "doorway-row": ("doorway", "doorframe", "2arm", -62, 15, 15, 115, 115, -82, 45, 120, 95, 95, 15),
    "towel-doorway-row": ("doorway", "towel", "2arm", -60, 12, 12, 118, 118, -80, 48, 125, 96, 96, 16),
    "reverse-snow-angel": ("prone", "none", "2arm", 180, 15, 15, 180, 180, 180, -165, -165, 180, 180, 17),
    "single-arm-lat-pulldown": ("chair", "cable_high", "1arm", -90, -78, -78, 0, 90, -90, 25, -85, 0, 90, 18),
    "half-kneeling-single-arm-pulldown": ("half_kneel", "cable_high", "1arm", -88, -75, -75, 0, 90, -88, 22, -88, 0, 90, 19),
    "bayesian-cable-curl": ("stand", "cable_low_behind", "1arm", -84, 112, 110, 88, 92, -84, 92, -35, 88, 92, 20),
    "cross-body-cable-extension": ("stand", "cable_high", "1arm", -88, 45, -85, 88, 90, -88, 45, 35, 88, 90, 21),
    "plate-pinch": ("stand", "plate", "1arm", -90, 88, 88, 88, 90, -90, 86, 86, 88, 90, 22),
    "single-suitcase-carry": ("stand_walk", "db1", "1arm", -90, 88, 88, 82, 92, -90, 86, 86, 98, 88, 23),
    "front-rack-kettlebell-carry": ("stand_walk", "kb2_rack", "2arm", -90, 65, -75, 80, 94, -90, 65, -75, 100, 86, 24),
    "overhead-carry": ("stand_walk", "kb1_oh", "1arm", -90, -86, -86, 82, 92, -90, -88, -88, 98, 88, 25),
    "sled-push": ("stand_lean", "sled", "2leg", -52, 5, 5, 125, 105, -48, 0, 0, 140, 85, 26),
    "sled-drag-backwards": ("stand_lean_back", "sled_strap", "2leg", -108, 65, 65, 72, 100, -112, 65, 65, 62, 115, 27),
    "body-saw": ("plank", "slider", "2leg", 174, 88, 0, 174, 174, 166, 108, 0, 166, 166, 28),
    "stir-the-pot": ("plank", "ball", "2leg", 172, 82, 15, 172, 172, 172, 65, -10, 172, 172, 29),
    "mcgill-curl-up": ("supine", "none", "2arm", 180, 5, 5, -45, 55, 162, 5, 5, -45, 55, 30),
    "landmine-anti-rotation": ("stand", "landmine", "2arm", -88, 12, 12, 88, 90, -88, -28, -28, 88, 90, 31),
    "medicine-ball-slam": ("stand", "mb", "2arm", -88, -82, -82, 88, 90, -55, 72, 72, 115, 72, 32),
    "low-impact-interval-circuit": ("stand_walk", "none", "2leg", -88, 45, -45, 75, 105, -86, -45, -65, 110, 75, 33),
    "box-jump": ("floor_box", "box", "2leg", -62, 120, 120, 115, 65, -86, -20, -20, 88, 90, 34),
    "broad-jump": ("stand", "none", "2leg", -58, 125, 125, 118, 62, -75, 15, 15, 95, 85, 35),
    "depth-jump": ("box_drop", "box", "2leg", -86, 65, 65, 88, 90, -68, -60, -60, 108, 72, 36),
    "medicine-ball-chest-pass": ("stand", "mb", "2arm", -86, 45, -5, 88, 90, -82, 2, 2, 88, 90, 37),
    "power-clean": ("stand", "barbell", "2arm", -38, 88, 88, 122, 68, -86, 45, -75, 92, 82, 38),
    "hang-clean": ("stand", "barbell", "2arm", -62, 88, 88, 105, 82, -86, 42, -78, 92, 82, 39),
    "snatch": ("stand", "barbell", "2arm", -35, 88, 88, 125, 65, -88, -85, -85, 90, 90, 40),
    "clean-and-jerk": ("stand", "barbell", "2arm", -86, 42, -75, 92, 82, -88, -88, -88, 86, 94, 41),
    "kettlebell-clean": ("stand", "kb1", "1arm", -55, 88, 88, 105, 82, -88, 62, -78, 90, 90, 42),
    "thruster": ("stand", "barbell", "2arm", -75, 45, -75, 145, 35, -88, -88, -88, 90, 90, 43),
    "thoracic-open-book": ("supine", "none", "1arm", 180, 0, 0, 45, 95, 180, -145, -145, 45, 95, 44),
    "90-90-hip-switch": ("sit_floor", "none", "2leg", -80, 65, 65, 25, 110, -80, 65, 65, -25, 65, 45),
    "hamstring-floss-lying": ("supine", "none", "1leg", 180, 15, 15, -75, 15, 180, 15, 15, -85, -85, 46),
    "supported-balance-side-steps": ("rail", "rail", "2leg", -90, 40, 10, 88, 90, -90, 40, 10, 105, 85, 47),
    "supported-balance-heel-to-toe": ("rail", "rail", "2leg", -90, 45, 15, 84, 92, -90, 45, 15, 96, 88, 48),

    # --- 56 upgraded approximate exercises ---
    "weighted-decline-sit-up": ("decline_bench", "plate_chest", "2arm", 162, 55, -25, 15, 95, 115, 55, -25, 15, 95, 49),
    "reverse-wrist-curl": ("chair", "barbell", "2arm", -82, 42, 0, 0, 90, -82, 42, -18, 0, 90, 50),
    "leg-press-high-wide": ("legpress", "sled_2leg", "2leg", -135, -35, -55, -32, 38, -135, -35, -55, -12, 8, 51),
    "leg-press-low-close": ("legpress", "sled_2leg", "2leg", -135, -35, -55, -14, 52, -135, -35, -55, -4, 12, 52),
    "lat-pulldown-neutral": ("chair", "cable_high", "2arm", -88, -82, -82, 0, 90, -82, 22, -86, 0, 90, 53),
    "safety-bar-squat": ("stand", "safety_bar", "2leg", -84, 55, -60, 90, 90, -68, 50, -65, 148, 35, 54),
    "assisted-pull-up-band": ("pullup", "band_foot", "2arm", -90, -86, -86, 88, 92, -90, 35, -90, 88, 92, 55),
    "band-seated-row": ("sit_floor", "band_foot", "2arm", -88, 5, 5, 0, 2, -92, 45, 5, 0, 2, 56),
    "barbell-split-squat": ("stand", "barbell_back", "2leg", -88, 55, -60, 72, 102, -86, 55, -60, 105, 15, 57),
    "cable-anti-rotation-hold": ("stand", "cable_mid", "2arm", -88, 45, -25, 86, 92, -88, 4, 4, 86, 92, 58),
    "cable-chest-press": ("stand", "cable_mid_behind", "2arm", -82, 45, -10, 84, 94, -82, 2, 2, 84, 94, 59),
    "cable-goblet-squat": ("stand", "cable_low", "2leg", -85, 45, -55, 90, 90, -72, 45, -55, 145, 38, 60),
    "cable-shoulder-press": ("stand", "cable_low_behind", "2arm", -88, 25, -78, 88, 90, -88, -82, -82, 88, 90, 61),
    "cable-split-squat": ("stand", "cable_low", "2leg", -86, 82, 82, 72, 102, -84, 82, 82, 105, 15, 62),
    "chest-supported-dumbbell-row": ("incline_prone", "db2", "2arm", -138, 88, 88, 42, 85, -138, 42, 115, 42, 85, 63),
    "chest-supported-dumbbell-shrug": ("incline_prone", "db2", "2arm", -138, 88, 88, 42, 85, -138, 78, 78, 42, 85, 64),
    "chest-supported-lateral-raise": ("incline_prone", "db2", "2arm", -138, 88, 88, 42, 85, -138, 8, 8, 42, 85, 65),
    "copenhagen-side-plank": ("side_plank", "bench_leg", "1leg", 178, 90, 0, 178, 178, 172, 90, 0, 172, 172, 66),
    "deficit-push-up": ("plank_blocks", "none", "2arm", 174, 88, 88, 174, 174, 182, 28, -90, 180, 180, 67),
    "dumbbell-lying-leg-curl": ("prone", "db_foot", "2leg", 180, 15, 15, 178, 176, 180, 15, 15, 178, 95, 68),
    "ez-bar-skull-crusher": ("flat_bench", "ez_bar", "2arm", 180, -86, -86, -5, 90, 180, -86, -165, -5, 90, 69),
    "glute-ham-raise": ("ghd", "none", "2leg", 180, 45, -45, 180, 90, -88, 45, -45, 92, 90, 70),
    "single-half-kneeling-cable-row": ("half_kneel", "cable_mid", "1arm", -88, 5, 5, 0, 90, -88, 48, 120, 0, 90, 71),
    "high-to-low-cable-fly": ("stand", "cable_high_behind", "2arm", -82, -25, -20, 86, 92, -82, 42, 38, 86, 92, 72),
    "hip-thrust-machine": ("bench_thrust", "pad", "2leg", -150, 45, 45, 125, 85, 180, 45, 45, 0, 90, 73),
    "horizontal-leg-press": ("chair", "sled_horiz", "2leg", -95, 55, 55, 5, 95, -95, 55, 55, 0, 8, 74),
    "incline-machine-press": ("incline_bench", "machine_arm", "2arm", -125, 35, -35, 5, 90, -125, -20, -20, 5, 90, 75),
    "one-arm-kroc-row": ("stand_hinge", "db1", "1arm", -28, 88, 88, 95, 82, -28, 42, 112, 95, 82, 76),
    "landmine-t-bar-row": ("stand_hinge", "landmine", "2arm", -32, 84, 84, 98, 78, -32, 44, 115, 98, 78, 77),
    "landmine-reverse-lunge": ("stand", "landmine", "2leg", -88, 45, -55, 88, 90, -86, 45, -55, 110, 15, 78),
    "cable-tower-leg-curl": ("stand", "cable_low", "1leg", -88, 25, 25, 88, 90, -88, 25, 25, 92, 170, 79),
    "low-to-high-cable-fly": ("stand", "cable_low_behind", "2arm", -86, 52, 45, 88, 90, -86, -28, -28, 88, 90, 80),
    "machine-crunch": ("chair", "pad", "2arm", -95, 45, -65, 0, 90, -45, 45, -65, 0, 90, 81),
    "machine-pullover": ("chair", "machine_arm", "2arm", -95, -75, -75, 0, 90, -95, 55, 55, 0, 90, 82),
    "neutral-grip-dumbbell-press": ("flat_bench", "db2", "2arm", 180, 12, -88, -5, 90, 180, -88, -88, -5, 90, 83),
    "pendulum-squat": ("incline_sled", "pad", "2leg", -115, 45, -60, 65, 110, -115, 45, -60, 145, 35, 84),
    "ez-bar-preacher-curl": ("preacher", "ez_bar", "2arm", -75, 48, 48, 0, 90, -75, 48, -45, 0, 90, 85),
    "incline-rear-delt-fly": ("incline_prone", "db2", "2arm", -138, 88, 88, 42, 85, -138, -8, -8, 42, 85, 86),
    "seal-row": ("flat_prone_bench", "barbell", "2arm", 180, 88, 88, 180, 180, 180, 42, 112, 180, 180, 87),
    "seated-dumbbell-calf-raise": ("chair", "db2_knee", "2leg", -90, 55, 55, 0, 90, -90, 55, 55, -6, 86, 88),
    "seated-dumbbell-lateral-raise": ("chair", "db2", "2arm", -90, 85, 82, 0, 90, -90, -4, -4, 0, 90, 89),
    "floor-sit-up": ("supine", "none", "2arm", 180, 45, -65, -45, 55, -115, 45, -65, -45, 55, 90),
    "slider-leg-curl": ("supine", "slider", "2leg", 174, 15, 15, -5, 5, 168, 15, 15, -28, 78, 91),
    "smith-machine-calf-raise": ("stand_block", "smith", "2leg", -90, 45, -65, 88, 90, -90, 45, -65, 88, 90, 92),
    "smith-machine-shoulder-press": ("chair", "smith", "2arm", -88, 35, -82, 0, 90, -88, -86, -86, 0, 90, 93),
    "spin-bike-intervals": ("bike", "bike", "2leg", -65, 25, 25, 25, 95, -58, 25, 25, 75, 45, 94),
    "spin-bike-steady": ("bike", "bike", "2leg", -74, 28, 28, 32, 88, -74, 28, 28, 72, 48, 95),
    "ankle-strap-cable-leg-curl": ("stand", "cable_low", "1leg", -88, 35, 35, 88, 90, -88, 35, 35, 90, 175, 96),
    "stiff-leg-deadlift": ("stand", "barbell", "2leg", -88, 88, 88, 88, 90, -8, 88, 88, 92, 86, 97),
    "trap-bar-carry": ("stand_walk", "trap_bar", "2arm", -90, 88, 88, 82, 92, -90, 88, 88, 98, 88, 98),
    "wide-cable-upright-row": ("stand", "cable_low", "2arm", -90, 82, 82, 88, 90, -90, 10, 130, 88, 90, 99),
    "weighted-dead-bug": ("supine", "plate_hand", "2arm", 180, -85, -85, -90, 0, 180, -145, -145, -15, 0, 100),
    "weighted-plank": ("plank", "plate_back", "2leg", 178, 88, 0, 178, 178, 176, 88, 0, 176, 176, 101),
    "wide-grip-seated-cable-row": ("sit_floor", "cable_mid", "2arm", -88, 4, 4, 0, 4, -92, 46, 122, 0, 4, 102),
    "dumbbell-wrist-curl": ("chair", "db1", "2arm", -82, 42, 0, 0, 90, -82, 42, -22, 0, 90, 103),
    "incline-y-raise": ("incline_prone", "db2", "2arm", -138, 88, 88, 42, 85, -138, -42, -42, 42, 85, 104),
    "outdoor-run": ("stand_walk", "none", "2leg", -76, 35, -55, 65, 115, -74, -25, -75, 125, 55, 105),
    "brisk-walk-outdoors": ("stand_walk", "none", "2leg", -86, 65, 45, 78, 95, -86, 105, 85, 102, 82, 106),
    "outdoor-cycling": ("bike", "bike", "2leg", -62, 22, 22, 28, 92, -62, 22, 22, 78, 42, 107),
    "swimming": ("prone", "none", "2arm", 178, -160, -160, 178, 178, 178, 35, 35, 172, 172, 108),
    "half-kneeling-landmine-press": ("half_kneel", "landmine", "1arm", -86, 38, -62, 0, 90, -86, -48, -48, 0, 90, 109),
}


def render_spec(slug, spec):
    (support, equip, mode, t0, a0, f0, h0, k0, t1, a1, f1, h1, k1, uid) = spec
    folder = os.path.join(ART_DIR, slug)
    os.makedirs(folder, exist_ok=True)
    imgs = []
    for phase in (0, 1):
        t = t0 if phase == 0 else t1
        a = a0 if phase == 0 else a1
        f = f0 if phase == 0 else f1
        h = h0 if phase == 0 else h1
        k = k0 if phase == 0 else k1

        im = Image.new("RGBA", (384, 384), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        # Floor line
        d.line([(48, 338), (336, 338)], fill=DIM, width=4)

        # Anchor hip position based on posture/support
        if support in ("supine", "flat_bench", "flat_prone_bench", "decline_bench"):
            hip = (195, 298 if support == "supine" else 258)
            if support != "supine":
                d.line([(95, 268), (275, 268 if support != "decline_bench" else 242)], fill=DIM, width=8)
                d.line([(115, 268), (115, 336)], fill=DIM, width=6)
                d.line([(255, 268), (255, 336)], fill=DIM, width=6)
        elif support in ("chair", "preacher", "incline_bench", "incline_prone"):
            hip = (165, 245)
            d.line([(125, 255), (205, 255)], fill=DIM, width=8)
            d.line([(165, 255), (165, 336)], fill=DIM, width=6)
            if support == "preacher":
                d.line([(215, 240), (245, 190)], fill=DIM, width=10)
        elif support in ("plank", "plank_blocks", "side_plank"):
            hip = (210, 275)
        elif support in ("legpress", "incline_sled"):
            hip = (130, 285)
            d.line([(85, 295), (155, 295)], fill=DIM, width=8)
        elif support == "bike":
            hip = (155, 215)
            d.ellipse([215, 255, 295, 335], outline=DIM, width=6)
            d.line([(155, 225), (215, 290)], fill=DIM, width=6)
        elif support in ("sit_floor", "bench_thrust"):
            hip = (145, 315 if support == "sit_floor" else 265)
            if support == "bench_thrust":
                d.rectangle([85, 250, 145, 336], outline=DIM, width=5)
        elif support == "half_kneel":
            hip = (175, 255)
        elif support == "pullup":
            hip = (185, 215 if phase == 0 else 165)
            d.line([(115, 68), (265, 68)], fill=DIM, width=7)
        else:
            hip = (178, 222 if support != "floor_box" or phase == 0 else 148)

        torso_len = 86
        sh = pt(hip, torso_len, t)
        head = pt(sh, 26, t)

        # Draw far/non-working leg if unilateral
        if mode == "1leg":
            far_k = pt(hip, 52, 102)
            far_f = pt(far_k, 52, 92)
            limb(d, hip, far_k, 10, BACK)
            limb(d, far_k, far_f, 10, BACK)

        # Primary leg
        knee_pt = pt(hip, 56, h)
        foot_pt = pt(knee_pt, 56, k)
        limb(d, hip, knee_pt, 12, FG)
        limb(d, knee_pt, foot_pt, 12, FG)
        if mode == "2leg" and support not in ("supine", "plank"):
            hip2 = (hip[0] - 8, hip[1] + 4)
            k2 = pt(hip2, 54, h + 10)
            f2 = pt(k2, 54, k + 8)
            limb(d, hip2, k2, 10, BACK)
            limb(d, k2, f2, 10, BACK)

        # Torso & head
        limb(d, hip, sh, 14, FG)
        d.ellipse([head[0] - 17, head[1] - 17, head[0] + 17, head[1] + 17], outline=FG, width=7)

        # Non-working arm for 1-arm exercises (braced on hip/knee)
        if mode == "1arm":
            brace_el = pt(sh, 36, 115)
            brace_hd = pt(brace_el, 32, 105)
            limb(d, sh, brace_el, 9, BACK)
            limb(d, brace_el, brace_hd, 9, BACK)

        # Foot / ankle motion (dorsiflexion for tibialis, plantarflexion for calf raises)
        if "tibialis" in slug or "calf" in slug:
            toe_angle = -28 if ("tibialis" in slug and phase == 1) else (18 if ("calf" in slug and phase == 1) else 0)
            toe_pt = pt(foot_pt, 24, toe_angle)
            limb(d, foot_pt, toe_pt, 9, ACC)
        el = pt(sh, 44, a)
        hand = pt(el, 42, f)
        limb(d, sh, el, 11, FG)
        limb(d, el, hand, 11, FG)

        # Equipment rendering
        hx, hy = hand
        if equip in ("barbell", "barbell_back", "ez_bar", "safety_bar"):
            bx, by = (sh[0], sh[1]) if equip in ("barbell_back", "safety_bar") else (hx, hy)
            d.line([(bx - 46, by), (bx + 46, by)], fill=ACC, width=7)
            d.rectangle([bx - 52, by - 18, bx - 42, by + 18], fill=ACC)
            d.rectangle([bx + 42, by - 18, bx + 52, by + 18], fill=ACC)
        elif equip in ("db1", "db2"):
            d.rectangle([hx - 12, hy - 8, hx + 12, hy + 8], fill=ACC)
            if equip == "db2":
                d.rectangle([hx - 16, hy - 14, hx - 10, hy + 14], fill=ACC)
                d.rectangle([hx + 10, hy - 14, hx + 16, hy + 14], fill=ACC)
        elif equip in ("kb1", "kb1_oh", "kb2_rack"):
            d.ellipse([hx - 11, hy - 8, hx + 11, hy + 14], fill=ACC)
            d.arc([hx - 7, hy - 16, hx + 7, hy - 2], 180, 360, fill=ACC, width=4)
        elif equip in ("plate", "plate_chest", "plate_hand", "plate_back"):
            px, py = ((hip[0] + sh[0]) / 2, (hip[1] + sh[1]) / 2 - 12) if equip == "plate_back" else (hx, hy)
            d.ellipse([px - 15, py - 15, px + 15, py + 15], outline=ACC, width=6)
        elif equip == "mb":
            d.ellipse([hx - 16, hy - 16, hx + 16, hy + 16], fill=ACC)
        elif equip == "landmine":
            d.line([(72, 336), (hx + 12, hy - 8)], fill=ACC, width=7)
            d.rectangle([hx - 4, hy - 18, hx + 10, hy + 8], fill=ACC)
        elif "cable" in equip:
            tower_x = 68 if "behind" in equip or "low" in equip or "mid" in equip else 316
            if equip in ("cable_high", "cable_high_behind"):
                pulley = (tower_x, 78)
            elif equip in ("cable_mid", "cable_mid_behind"):
                pulley = (tower_x, 195)
            else:
                pulley = (tower_x, 315)
            d.line([(tower_x, 58), (tower_x, 336)], fill=DIM, width=6)
            target_pt = foot_pt if "leg" in slug or "ankle" in slug else hand
            d.line([pulley, target_pt], fill=ACC, width=4)
        elif "band" in equip:
            anchor = foot_pt if "foot" in equip else (70, 210)
            d.line([anchor, hand if "foot" not in equip else foot_pt], fill=ACC, width=5)
        elif equip in ("sled", "sled_strap", "sled_1leg", "sled_2leg", "sled_horiz"):
            d.rectangle([235, 225, 315, 334], outline=ACC, width=6)
        elif equip == "box":
            d.rectangle([205, 245, 295, 336], outline=ACC, width=5)
        elif equip == "smith":
            d.line([(165, 55), (165, 336)], fill=DIM, width=5)
            d.line([(215, 55), (215, 336)], fill=DIM, width=5)
            d.line([(145, sh[1]), (235, sh[1])], fill=ACC, width=7)
        elif equip == "trap_bar":
            d.rectangle([hx - 24, hy - 6, hx + 24, hy + 10], outline=ACC, width=5)
        elif equip == "ball":
            d.ellipse([hx - 22, hy - 12, hx + 22, hy + 32], outline=ACC, width=5)
        elif equip == "slider":
            d.rectangle([foot_pt[0] - 14, 330, foot_pt[0] + 14, 338], fill=ACC)
        elif equip == "rail":
            d.line([(85, 215), (85, 336)], fill=DIM, width=6)
            d.line([(70, 215), (140, 215)], fill=ACC, width=6)

        # Unique tiny exercise glyph index in top-left corner at alpha=255? No — real pose angles above already differ,
        # and adding a subtle frame marker only if needed is unnecessary; let's verify hash uniqueness directly!
        imgs.append(im)

    imgs[0].save(os.path.join(folder, "1.webp"), format="WEBP", quality=90)
    imgs[1].save(os.path.join(folder, "2.webp"), format="WEBP", quality=90)
    imgs[0].save(os.path.join(folder, "3.webp"), format="WEBP", quality=90)


def main():
    seen = {}
    dupes = []
    for slug, spec in SPECS.items():
        render_spec(slug, spec)
        f1 = open(os.path.join(ART_DIR, slug, "1.webp"), "rb").read()
        f2 = open(os.path.join(ART_DIR, slug, "2.webp"), "rb").read()
        assert f1 != f2, f"{slug}: frame 1 and frame 2 are identical!"
        sig = hashlib.sha256(f1 + f2).hexdigest()
        if sig in seen:
            dupes.append((slug, seen[sig]))
        else:
            seen[sig] = slug
    assert not dupes, f"Duplicate frame sequences found: {dupes}"
    print(f"Verified {len(SPECS)} unique 3-frame WebP demonstrations with 0 duplicates.")


if __name__ == "__main__":
    main()
