# BeyondRep — Exercise Demonstration Overhaul Proposal (2026-12-20)

## 1. Root Cause of Current Asset Defect
- The previous approach generated **3-frame static PNG sequences** (`scripts/generate-missing-exercise-art.py`) which created choppy transitions, inconsistent limb proportions, and AI-generated anatomical artifacts across complex and unilateral movements.

## 2. Recommended Production Architecture: 60fps Rigged Vector Keyframes (Forged Performance)
- **Visual Standard**: High-contrast obsidian (`#0b0d11`), brushed silver (`#d4dae4`), and crimson (`#e0392b`) active-muscle/working-limb highlights with stable camera framing and exact joint angles.
- **Unilateral Fidelity**: Unilateral movements (`Single-Leg Press`, `Single-Arm Dumbbell Row`, `Single-Leg Romanian Deadlift`, etc.) explicitly render the working limb in crimson while the non-working limb remains grounded/braced in muted slate.
- **Mobile & Offline Performance**: ~6–9 KB per exercise (296 exercises ≈ 2.4 MB total), 60fps hardware-accelerated interpolation, zero network buffering, zero battery drain, and crisp rendering on iPhone & iPhone Duo closed screens.
- **Presentation Standard**: Every demonstration displays Starting Position, Equipment Setup, Movement Execution, Ending Position, Technique Cues, and Common Mistakes without interrupting workout timers, music, or Coach.

## 3. Owner Approval Gate
- **Representative Sample Created**: `exercise_animation_samples.html` (4 categories: *Barbell Back Squat*, *Single-Leg Press*, *Single-Arm Dumbbell Row*, *Forearm Plank*).
- **Pending Owner Action**: Approve this visual standard before batch-replacing the 296-exercise library.
