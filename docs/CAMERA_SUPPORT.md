# BeyondRep camera coach: supported movements

The camera coach runs pose detection on the phone (MediaPipe pose model served from the app itself). Video is never uploaded; an optional clip of a set is saved only on that phone and can be deleted from the camera screen. Logging never needs the camera.

| Movement | Camera angle | What it measures | Status |
|---|---|---|---|
| Bodyweight squat | Side view | Rep count, lowering time, bottom pause, depth consistency | Supported |
| Bodyweight squat | Front view | Rep count only | Supported (limited) |
| Push-up | Side view | Rep count and elbow angle | Beta |
| Plank | Side view | Hold time and hip position | Beta |
| Barbell bench press | Side view | Rep count and bottom elbow angle | Beta |
| Conventional deadlift | Side view | Rep count and starting torso angle | Beta |

Not measured: load, bar speed, joint safety or form quality beyond what is listed. Camera-only logs never trigger weight increases (see RW-17.03). Accuracy on real devices, lighting and angles is an owner device check (RW-20.02).
