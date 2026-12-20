# BeyondRep Coach: internal TestFlight acceptance

Use a disposable test account and workout. Note the TestFlight build, iPhone/iOS, headphones, music app, and whether the screen was locked. Do not include transcripts, health details, or credentials in reports.

1. **Wake + music:** Start Apple Music (repeat with Spotify if used) over your usual Bluetooth headphones. With BeyondRep foregrounded, try “Hey Coach,” then “Hey Coach, what’s my next set?” Check that music does not stop, the listening/draft cue is clear, and trailing words arrive intact. Verify background conversation and near-matches do not wake Coach.
2. **Interrupt + recover:** Ask a question, interrupt Coach with a correction, then ask a follow-up. The old answer should stop; the new one should be audible; music should recover. Switch audio route once, then repeat. Lock/unlock and return: verify recovery and any supported timer alert, not continuous locked-screen wake.
3. **Memory:** Ask Coach to remember a synthetic equipment preference. Start a new chat, restart the app, and ask by voice and text. If a second device is available, sign in as the same account to repeat the check. Sign out, then use a different test account: the first account’s chat and preference must not appear.
4. **Workout:** Use a short workout with a lift and cardio. Test set logging and its saved receipt, a today-only substitution, a rest timer expiry, final-set feedback and Undo. Reopen History and verify the set, change scope, and feedback. Check that Coach never claims a save if the record is absent.
5. **Return to music:** End Coach and finish the workout. Listening and audio ducking should release. If audio or state is wrong, note the step and export the redacted incident report from BeyondRep.

Pass only on the installed native build. Browser, simulator, and receipt checks do not establish physical-device success.

On a paired Apple Watch, adjust one lift by one rep and one weight step before logging. Check that both changes arrive once and in the unit shown. Repeat with the phone out of range, then reconnect. Change the active set on the phone before a third queued tap arrives: the stale tap should not log a different set. Test the Lock Screen widget without exposing workout metrics.

Release operations: a main merge containing `[testflight-hold]` skips the automatic signed upload while production smoke tests run. Then dispatch the existing workflow with `mode=upload` and that exact `expected_sha`. Keep the signed upload on the approved main build.
