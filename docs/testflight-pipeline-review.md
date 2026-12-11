# BeyondRep TestFlight pipeline review (QA lane: bob)

Scope: `.github/workflows/ios-testflight.yml`, `scripts/testflight-github-build.sh`,
`scripts/testflight-native-preflight.cjs`, `scripts/testflight-release-gate.cjs` and
`mobile/app.json`, read at `main` `ed42d67` (Dec 11, 2026). Static review only: no Apple
credentials, no signed build and no device run were performed. Nothing here is claimed as
verified on a physical iPhone.

## What is in place

- Manual `workflow_dispatch` with `verify` (compile only) and `upload` (sign + internal
  TestFlight) modes; `upload` additionally requires `vars.BEYONDREP_TESTFLIGHT_ENABLED == '1'`
  and either a manual dispatch or `vars.BEYONDREP_TESTFLIGHT_AUTO == '1'` on `main`.
- Pull-request path filter keeps the workflow running on changes to the workflow itself,
  `scripts/testflight-github-*` and `mobile/fastlane/**`.
- Preflight job gates on `npm test`, the iOS bridge check, the TestFlight script suites,
  Ruby syntax, `tsc --noEmit` and an Expo introspection check
  (`testflight-native-preflight.cjs`).
- Signing inputs are all `secrets.*` (App Store Connect key, distribution p12, provisioning
  profile) and identity values are `vars.*`; nothing is committed.
- Build numbers come from `scripts/testflight-github-number.cjs` with an owner base offset;
  the signed upload uses a separate concurrency group with `cancel-in-progress: false`, so an
  in-flight upload is never cancelled.
- Only the manifest artifact is retained (3 days); the candidate IPA stays outside the
  published path until verification and the final owner gate pass.

## Findings

1. **Runner image vs. SDK gate.** Both macOS jobs use `runs-on: macos-26`, and
   `testflight-github-build.sh` fails closed unless the default Xcode and iPhone SDK are 26
   or newer and Xcode supports `testFlightInternalTestingOnly`. This is a hard dependency on
   a specific GitHub-hosted image. The unsigned build resolved the image and
   passed the SDK checks on this public repository. [GitHub run
   48740761472](https://github.com/robertrichards45/repwright/actions/runs/48740761472)
   passed preflight and the unsigned native compile; upload was skipped. This
   does not validate signing, TestFlight processing, or an installed build.
2. **Standard public-repository runner compute is free.** This workflow uses
   the standard `macos-26` runner and skips its preflight in private repositories.
   [GitHub's billing policy](https://docs.github.com/en/actions/concepts/billing-and-usage)
   distinguishes standard public runners from private-repository quotas and
   billed larger runners. Keep `BEYONDREP_TESTFLIGHT_AUTO` disabled; this
   correction does not authorize another run, signing, upload, or distribution.
3. **Docs drift.** `docs/testflight-distribution-activation.md` still presents Codemagic as
   the activation path and its `codemagic.yaml` root file as authoritative. The active
   pipeline is the GitHub Actions workflow above. The document should point at the GitHub
   path first; the Codemagic template is now only a fallback.
4. **Sideloadly fallback.** The existing unsigned IPA path (`qa/unsigned-ipa-manifest`,
   `qa/windows-ipa-delivery`, `scripts/receive-beyondrep-ipa.ps1`) is untouched by the
   TestFlight workflow and remains the fallback until a signed build reaches TestFlight.

## Activation still needs the owner

- Apple Developer Program membership, the explicit app ID `com.robert.repwright` with
  HealthKit enabled, and the App Store Connect app record (numeric Apple ID).
- The distribution certificate, provisioning profile and App Store Connect API key as
  repository secrets, plus the `beyondrep-testflight` environment and the identity `vars`.
- Physical-device acceptance from `docs/testflight-device-acceptance.md`; every result there
  starts as NOT RUN and CI cannot fill it in.

Do not report this pipeline as operational until a signed build has been processed by App
Store Connect and installed through TestFlight.
