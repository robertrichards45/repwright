# BeyondRep Windows IPA delivery

The receiver uses the signed-in GitHub CLI and PowerShell 7. It reads successful main-branch runs of the existing unsigned iPhone workflow. It requires the workflow's provenance manifest and verifies the bundle, version, build number, source commit, and SHA-256. The delivered IPA still needs Sideloadly. Use the TestFlight procedure when the owner confirms the switch.

Run the receiver from a reviewed checkout. Pass the owner's confirmed destination if the OneDrive Desktop resolves differently. The script preserves existing IPAs and writes pending and delivered records under the current user's local app data.

```powershell
pwsh -NoProfile -File scripts/receive-beyondrep-ipa.ps1 -Destination 'C:\Users\rober\OneDrive\Desktop\App Builds\BeyondRep'
```

A current-user Task Scheduler action can run the same command periodically and after sign-in once a real main-branch artifact has been verified. Keep the stable script on this PC and set Task Scheduler to run only when the user is signed in, retry failed runs, and skip overlapping instances. Do not store GitHub tokens in the script or task arguments. Stop the task when TestFlight replaces routine IPA delivery.

Interrupted downloads keep a pending record for the next run. Local verification stages a file before publishing it under a versioned name. GitHub currently retains unsigned artifacts for three days, so a PC that misses that window may need a new authorized build. The task cannot deliver while the PC is powered off. Scheduled execution and restart recovery on the actual PC are separate from the mocked test.

Run the offline fixture with `pwsh -NoProfile -File test/receive-beyondrep-ipa.test.ps1`.
