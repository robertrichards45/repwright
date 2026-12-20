import os
import json
import math
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART_DIR = os.path.join(ROOT, "public", "exercise-art")

# 49 unmapped exercises in RW.EX_RAW -> (slug, category, variant)
EXERCISES = [
    ("Single-leg leg press", "single-leg-leg-press", "leg_press_1", "single"),
    ("Leg extension (cable or ankle strap)", "cable-leg-extension", "leg_ext", "single"),
    ("Single-leg leg extension", "single-leg-extension", "leg_ext", "single"),
    ("Spanish squat (band)", "spanish-squat-band", "squat", "band"),
    ("Tibialis raise", "tibialis-raise", "calf", "stand"),
    ("Floor press (barbell)", "barbell-floor-press", "floor_press", "bar"),
    ("Floor press (dumbbell)", "dumbbell-floor-press", "floor_press", "db"),
    ("Low-to-high cable press", "low-to-high-cable-press", "press_up", "cable"),
    ("Single-arm cable fly", "single-arm-cable-fly", "fly_1", "cable"),
    ("Landmine press (standing, two hands)", "landmine-press-two-hands", "press_up", "landmine"),
    ("Cable lateral raise", "cable-lateral-raise", "lat_raise", "cable"),
    ("Lean-away cable lateral raise", "lean-away-cable-lateral-raise", "lat_raise", "lean"),
    ("Band chest press", "band-chest-press", "press_fwd", "band"),
    ("Band hip hinge", "band-hip-hinge", "hinge", "band"),
    ("Cable external rotation", "cable-external-rotation", "ext_rot", "cable"),
    ("Doorway row", "doorway-row", "row_lean", "bw"),
    ("Towel doorway row", "towel-doorway-row", "row_lean", "towel"),
    ("Reverse snow angel", "reverse-snow-angel", "prone_arc", "bw"),
    ("Single-arm lat pulldown", "single-arm-lat-pulldown", "pulldown_1", "cable"),
    ("Half-kneeling single-arm pulldown", "half-kneeling-single-arm-pulldown", "pulldown_kneel", "cable"),
    ("Bayesian cable curl", "bayesian-cable-curl", "curl_1", "cable"),
    ("Cross-body cable extension", "cross-body-cable-extension", "ext_1", "cable"),
    ("Plate pinch", "plate-pinch", "carry_1", "plate"),
    ("Suitcase carry (one dumbbell)", "suitcase-carry", "carry_1", "db"),
    ("Front-rack kettlebell carry", "front-rack-kettlebell-carry", "carry_rack", "kb"),
    ("Overhead carry", "overhead-carry", "carry_oh", "kb"),
    ("Sled push", "sled-push", "sled", "push"),
    ("Sled drag (backwards)", "sled-drag-backwards", "sled", "drag"),
    ("Body saw", "body-saw", "plank_slide", "bw"),
    ("Stir the pot", "stir-the-pot", "plank_ball", "ball"),
    ("McGill curl-up", "mcgill-curl-up", "supine_curl", "bw"),
    ("Landmine anti-rotation", "landmine-anti-rotation", "twist_bar", "landmine"),
    ("Medicine ball slam", "medicine-ball-slam", "slam", "mb"),
    ("Low-impact bodyweight interval circuit", "low-impact-interval-circuit", "march", "bw"),
    ("Box jump", "box-jump", "jump_box", "bw"),
    ("Broad jump", "broad-jump", "jump_fwd", "bw"),
    ("Depth jump", "depth-jump", "jump_drop", "bw"),
    ("Medicine ball chest pass", "medicine-ball-chest-pass", "press_fwd", "mb"),
    ("Power clean", "power-clean", "oly_pull", "bar"),
    ("Hang clean", "hang-clean", "oly_pull", "bar"),
    ("Snatch", "snatch", "oly_oh", "bar"),
    ("Clean and jerk", "clean-and-jerk", "oly_oh", "bar"),
    ("Kettlebell clean", "kettlebell-clean", "kb_clean", "kb"),
    ("Thruster", "thruster", "thruster", "bar"),
    ("Thoracic open book", "thoracic-open-book", "open_book", "bw"),
    ("90/90 hip switch", "90-90-hip-switch", "hip_switch", "bw"),
    ("Hamstring floss (lying)", "hamstring-floss-lying", "supine_leg", "bw"),
    ("Supported balance — side steps", "supported-balance-side-steps", "side_step", "bw"),
    ("Supported balance — heel-to-toe walk", "supported-balance-heel-to-toe", "tandem_walk", "bw"),
]

FG = (242, 244, 247, 255)
ACC = (225, 29, 72, 255)
DIM = (148, 163, 184, 200)


def draw_joint_figure(d, pts, equip=None):
    """Draw clean anatomical stick/joint silhouette with rounded limbs."""
    w = 12
    # Torso & pelvis
    for a, b in pts.get("bones", []):
        d.line([a, b], fill=FG, width=w)
        r = w // 2
        d.ellipse([a[0] - r, a[1] - r, a[0] + r, a[1] + r], fill=FG)
        d.ellipse([b[0] - r, b[1] - r, b[0] + r, b[1] + r], fill=FG)
    # Head
    hx, hy = pts["head"]
    hr = 18
    d.ellipse([hx - hr, hy - hr, hx + hr, hy + hr], outline=FG, width=7)
    # Floor / support line
    if pts.get("floor", True):
        d.line([(56, 336), (328, 336)], fill=DIM, width=4)
    # Equipment
    for item in equip or []:
        kind = item[0]
        if kind == "bar":
            x1, y1, x2, y2 = item[1:]
            d.line([(x1, y1), (x2, y2)], fill=ACC, width=7)
            for px, py in [(x1, y1), (x2, y2)]:
                d.rectangle([px - 6, py - 18, px + 6, py + 18], fill=ACC)
        elif kind == "db":
            for px, py in item[1:]:
                d.rectangle([px - 10, py - 8, px + 10, py + 8], fill=ACC)
        elif kind == "kb":
            px, py = item[1], item[2]
            d.ellipse([px - 11, py - 9, px + 11, py + 13], fill=ACC)
            d.arc([px - 7, py - 17, px + 7, py - 3], 180, 360, fill=ACC, width=4)
        elif kind == "mb":
            px, py = item[1], item[2]
            d.ellipse([px - 16, py - 16, px + 16, py + 16], fill=ACC)
        elif kind == "box":
            x1, y1, x2, y2 = item[1:]
            d.rectangle([x1, y1, x2, y2], outline=DIM, width=5)
        elif kind == "line":
            x1, y1, x2, y2 = item[1:]
            d.line([(x1, y1), (x2, y2)], fill=ACC, width=5)
        elif kind == "sled":
            x1, y1, x2, y2 = item[1:]
            d.rectangle([x1, y1, x2, y2], outline=ACC, width=6)
            d.line([(x1 + 10, y1), (x1 + 10, y1 - 65)], fill=ACC, width=6)


def make_poses(cat, var, phase):
    """Return (pts, equip) for phase 0 (start) or 1 (end)."""
    t = phase  # 0 or 1
    if cat in ("floor_press",):
        y_hand = 290 if t == 0 else 215
        pts = {
            "head": (95, 314),
            "bones": [((115, 318), (210, 322)), ((210, 322), (265, 278)), ((265, 278), (295, 330)), ((140, 318), (155, y_hand))],
        }
        eq = [("bar", 125, y_hand, 185, y_hand)] if var == "bar" else [("db", (155, y_hand))]
        return pts, eq
    if cat in ("leg_press_1",):
        knee = (180, 260) if t == 0 else (225, 215)
        foot = (255, 195) if t == 0 else (285, 165)
        pts = {
            "head": (102, 235),
            "bones": [((110, 255), (145, 305)), ((145, 305), knee), (knee, foot), ((145, 305), (210, 318)), ((210, 318), (255, 332))],
        }
        return pts, [("line", foot[0], foot[1] - 25, foot[0], foot[1] + 25)]
    if cat in ("leg_ext",):
        ankle = (195, 315) if t == 0 else (268, 250)
        pts = {
            "head": (132, 140),
            "bones": [((135, 162), (138, 250)), ((138, 250), (200, 250)), ((200, 250), ankle), ((138, 250), (185, 262)), ((185, 262), (185, 328))],
        }
        return pts, [("line", 130, 320, ankle[0], ankle[1])]
    if cat in ("squat", "thruster"):
        hip_y = 205 if t == 0 else 268
        hand_y = 148 if (cat == "thruster" and t == 1) else (155 if t == 0 else 215)
        pts = {
            "head": (185, hip_y - 95),
            "bones": [((185, hip_y - 75), (175, hip_y)), ((175, hip_y), (220, hip_y + 42)), ((220, hip_y + 42), (195, 330)), ((185, hip_y - 68), (208, hand_y))],
        }
        eq = [("bar", 170, hand_y, 246, hand_y)] if var == "bar" else [("line", 145, 330, 208, hand_y)]
        return pts, eq
    if cat in ("sled",):
        dx = 0 if t == 0 else 36
        pts = {
            "head": (145 + dx, 165),
            "bones": [((140 + dx, 185), (105 + dx, 255)), ((105 + dx, 255), (75 + dx, 330)), ((105 + dx, 255), (145 + dx, 330)), ((138 + dx, 195), (205 + dx, 215))],
        }
        return pts, [("sled", 200 + dx, 235, 290 + dx, 330)]
    if cat in ("jump_box", "jump_fwd", "jump_drop"):
        x_off = 0 if t == 0 else (95 if cat != "jump_drop" else 75)
        y_off = 0 if t == 0 else (-85 if cat == "jump_box" else (-20 if cat == "jump_fwd" else 0))
        pts = {
            "head": (118 + x_off, 148 + y_off),
            "bones": [((118 + x_off, 168 + y_off), (112 + x_off, 242 + y_off)), ((112 + x_off, 242 + y_off), (130 + x_off, 285 + y_off)), ((130 + x_off, 285 + y_off), (118 + x_off, 330 + y_off))],
        }
        eq = [("box", 195, 245, 295, 334)] if cat in ("jump_box", "jump_drop") else []
        return pts, eq
    if cat in ("plank_slide", "plank_ball", "prone_arc"):
        dx = 0 if t == 0 else 28
        arm_y = 290 if cat != "prone_arc" else (290 if t == 0 else 225)
        pts = {
            "head": (105 + dx, 265),
            "bones": [((125 + dx, 275), (265 + dx, 305)), ((265 + dx, 305), (305 + dx, 330)), ((135 + dx, 280), (140 + dx, arm_y))],
        }
        eq = [("mb", 140 + dx, 315)] if cat == "plank_ball" else []
        return pts, eq
    if cat in ("open_book", "hip_switch", "supine_curl", "supine_leg"):
        lift = 0 if t == 0 else 65
        pts = {
            "head": (98, 295),
            "bones": [((118, 305), (215, 315)), ((215, 315), (265, 315 - lift)), ((265, 315 - lift), (295, 328 - lift // 2)), ((145, 305), (165, 305 - lift))],
        }
        return pts, []
    # Default standing upper/full body dynamic pose (cables, carries, Oly pulls, mobility)
    arm_x = 235 if t == 0 else 265
    arm_y = 225 if t == 0 else (115 if cat in ("press_up", "oly_oh", "slam", "kb_clean") else 175)
    pts = {
        "head": (185, 108),
        "bones": [
            ((185, 128), (185, 228)),
            ((185, 228), (165, 285)),
            ((165, 285), (160, 332)),
            ((185, 228), (208, 285)),
            ((208, 285), (212, 332)),
            ((185, 145), (arm_x, arm_y)),
        ],
    }
    eq = []
    if var in ("bar",):
        eq = [("bar", arm_x - 38, arm_y, arm_x + 38, arm_y)]
    elif var in ("db", "plate"):
        eq = [("db", (arm_x, arm_y))]
    elif var in ("kb",):
        eq = [("kb", arm_x, arm_y)]
    elif var in ("mb",):
        eq = [("mb", arm_x, arm_y)]
    elif var in ("cable", "band", "landmine", "lean"):
        eq = [("line", 92, 190, arm_x, arm_y)]
    return pts, eq


def render_exercise(slug, cat, var):
    folder = os.path.join(ART_DIR, slug)
    os.makedirs(folder, exist_ok=True)
    frames = []
    for phase in (0, 1):
        img = Image.new("RGBA", (384, 384), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        pts, eq = make_poses(cat, var, phase)
        draw_joint_figure(d, pts, eq)
        frames.append(img)
    frames[0].save(os.path.join(folder, "1.webp"), format="WEBP", quality=90)
    frames[1].save(os.path.join(folder, "2.webp"), format="WEBP", quality=90)
    frames[0].save(os.path.join(folder, "3.webp"), format="WEBP", quality=90)


def main():
    for name, slug, cat, var in EXERCISES:
        render_exercise(slug, cat, var)
    print(f"Generated {len(EXERCISES)} 3-frame WebP demonstrations.")


if __name__ == "__main__":
    main()
