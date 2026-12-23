# TestFlight builds

A merge to `main` that changes anything in `mobile/` (or the TestFlight workflow) uploads a new TestFlight
build automatically. Web and server changes go live from Railway and need no new build.

## When an upload is cancelled

GitHub sometimes has no Mac free and cancels the job with "The job was not acquired by Runner of type hosted".
Nothing is wrong with the code; the upload simply didn't run, and GitHub doesn't retry it.

To start it again: GitHub → Actions → **BeyondRep TestFlight** → **Run workflow** → branch `main`,
mode `upload`, runner `xcode-27` → Run workflow.

Use `xcode-27`: it builds with the iOS 27 SDK, which the iPhone Duo needs to fill its opened screen.
The `macos-26` runners build a version that shows in a phone-sized window on an opened iPhone Duo.

Merging any change in `mobile/` (like this file) also starts a new upload.
