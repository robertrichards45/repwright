# Tester invites (external TestFlight safeguard)

Owner decision: Option A, invite codes. This replaces the shared built-in key as the way installed apps reach AI.

## Why

Every installed iPhone app used to send the same built-in key. Anyone who pulled it out of the app could spend the
owner's AI allowance. Nobody could be cut off alone. Every tester shared one allowance, and one tester deleting their
account could block AI for everyone.

## How it works

1. **Owner Center → Testers:** type the tester's name and tap **Make invite code**. The code (`XXXX-XXXX-XXXX`) is
   shown once. Tap **Send invite** to share the ready-made message, or **Copy message**.
2. **Tester:** installs from the TestFlight invite, then opens **More → Settings → AI features** and enters the code.
   Codes work once and expire after 14 days. Capitals, dashes and spaces don't matter.
3. The server swaps the code for a private token that only that phone keeps. The token is sent where a typed
   passcode would be. Each tester gets their own AI allowance (the global monthly cap still applies to everyone).
4. **Remove a tester:** Owner Center → Testers → **Remove**. Their AI features stop right away, and their phone asks
   for a new code on its next launch. Their workouts stay on their phone.
5. **Retire the shared key:** do this once your own phone has its code, before inviting outside testers.
   - After that, the server refuses the built-in key.
   - Phones that used it drop it and ask for a code.
   - New builds aren't given the key (the TestFlight workflow logs that it has none).
   - You can turn it back on from the same card if you ever need to.

## What's stored

- `tester-access.json` in the private diagnostics folder (`RW_DIAGNOSTICS_DIR`, or `RW_TESTER_DIR` if set). It's
  never under `public/`.
- Only SHA-256 hashes of codes and tokens are stored, with names and dates.
- The Owner Center shows names, dates and status, never codes or tokens.

## Safety

- Redeeming is rate limited per network address (5 a minute), with a ceiling on wrong guesses from everyone (60 an
  hour). Codes are 12 characters from a 31-letter alphabet.
- Tester routes under `/api/owner/testers` need the owner key. They have their own request allowance, and wrong keys
  still count against the shared owner allowance.
- Coach can't change AI access: `aiPass` and `testerLabel` aren't in its settings schema. They're also left out of
  backups.
- The web app's owner passcode (`APP_PASSCODE`) and trusted-device access are unchanged.

Tests: `test/tester-access.test.cjs` (store and HTTP routes) and `test/tester_invites_accept.py` (owner and phone end
to end).
