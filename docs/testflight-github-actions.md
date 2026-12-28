# BeyondRep TestFlight from Windows and iPhone

The [BeyondRep TestFlight workflow](../.github/workflows/ios-testflight.yml) uses Fastlane and GitHub’s public `xcode-27` runner (Xcode 27, iOS 27 SDK), which is free for standard public-repository jobs. The iOS 27 SDK is what lets the app fill an opened iPhone Duo; a build from the `macos-26` runners (still selectable when running the workflow by hand) shows in a phone-sized window there. Apple requires Xcode 26 or later and the iOS 26 SDK or later. The unsigned **BeyondRep iPhone IPA** workflow stays available for Sideloadly. No cloud build subscription is involved. [GitHub runner reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners#standard-github-hosted-runners-for-public-repositories) · [Apple SDK requirements](https://developer.apple.com/support/upcoming-requirements/requirement-20260428a)

Signing and distribution start disabled. The GitHub environment is **beyondrep-testflight**, restricted to **main**. Use the steps below once Apple has activated the paid membership. The earlier Codemagic materials are inactive alternatives and are unnecessary for this setup.

## 1. Back up the installed app

1. On the iPhone, finish any active workout. In the installed BeyondRep app, open **More → Settings → Your data → Save backup to Files**. Save the JSON outside the BeyondRep app’s own container, such as iCloud Drive or a folder on your PC. Verify the file exists before changing the installation.
2. Open **Progress photos → Photo backup → Export encrypted photos**. Keep that file separately and keep its password. Preserve any separately saved Camera Coach clips or other local media you want to retain. The regular backup covers workouts (with private notes), plans, meals, body measurements, profile, Coach memory and conversation, reminders and settings; it does not cover Camera Coach clips or OS permissions. See [DATA_MIGRATION_RELEASE_GATE.md](DATA_MIGRATION_RELEASE_GATE.md) and run Gate M in the device acceptance record.
3. Keep the Sideloadly app installed until you’ve opened the TestFlight copy and checked its data. Both builds target the same bundle ID and Railway origin, but Sideloadly can change the signing team or installed bundle ID. iOS may give TestFlight a different app container or require removing the old copy. If the new app opens empty, use **Settings → Your data → Restore from Files**, then restore the encrypted photos separately. Reauthorize Apple Health, camera, microphone, location and notifications when prompted. Use your existing sign-in for any connected service. This workflow does not migrate external-account sessions, local-only records outside the supported backups, or permissions automatically.

## 2. Set up your Apple app record

1. On Windows, sign in to [Apple Developer Account](https://developer.apple.com/account/) and accept any pending program agreements as Account Holder. Find your 10-character **Team ID** under Membership details.
2. Go to **Certificates, Identifiers & Profiles → Identifiers**. Create an **App ID → App → Explicit** identifier `com.robert.repwright` or open the existing identifier owned by your team. Enable **HealthKit** and save. The app uses HealthKit to read Apple Watch heart-rate samples from Apple Health. It has no standalone watchOS target. Its current location background mode, location descriptions, camera, microphone, media, speech and local notifications come from the existing Expo configuration. The source does not define remote push or StoreKit products. Add entitlements or companion-target profiles only when those native features are implemented. [Register an App ID](https://developer.apple.com/help/account/identifiers/register-an-app-id) · [HealthKit setup](https://developer.apple.com/documentation/healthkit/setting-up-healthkit)
3. In [App Store Connect](https://appstoreconnect.apple.com/), go to **Apps → + → New App**. Choose **iOS**, the existing explicit ID, app name **BeyondRep** and an internal SKU such as `beyondrep-ios`. Set your primary language. Use an existing matching app record if one is already present. If the identifier is registered to another team or the portal refuses it, stop and resolve ownership before proceeding. A new bundle ID would change the app’s local identity. [Create an app record](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/)

## 3. Create signing material on Windows

Use **PowerShell 7** with Git for Windows installed. The sample puts private files under your local user profile, outside the repo and OneDrive. It prompts for the P12 password.

```powershell
$signingDir = Join-Path $env:LOCALAPPDATA 'BeyondRep-Signing'
New-Item -ItemType Directory -Path $signingDir -Force | Out-Null
Set-Location -LiteralPath $signingDir
$openSsl = Join-Path $env:ProgramFiles 'Git\usr\bin\openssl.exe'
& $openSsl req -new -newkey rsa:2048 -keyout BeyondRep.key -out BeyondRep.csr -subj '/CN=BeyondRep iOS Distribution'
```

1. In the Apple Developer portal, open **Certificates → + → Apple Distribution**. Upload only `BeyondRep.csr`. Download the issued certificate as `distribution.cer` into the signing folder. Keep the encrypted private key `BeyondRep.key` private.
2. Download the Apple Worldwide Developer Relations G3 intermediate from [Apple’s certificate page](https://www.apple.com/certificateauthority/) into the signing folder as `AppleWWDRCAG3.cer`. Convert both certificates and export the matching certificate and key as a password-protected P12.

```powershell
& $openSsl x509 -inform DER -in distribution.cer -out BeyondRep.pem
& $openSsl x509 -inform DER -in AppleWWDRCAG3.cer -out AppleWWDRCAG3.pem
& $openSsl pkcs12 -export -inkey BeyondRep.key -in BeyondRep.pem -certfile AppleWWDRCAG3.pem -out BeyondRep.p12
```

3. Go to **Profiles → + → Distribution → App Store Connect**. Select `com.robert.repwright` and the **Apple Distribution** certificate you just created, then generate the profile. Download it to the same folder as `BeyondRep.mobileprovision`. Regenerate it after changing app capabilities or renewing the certificate. [Apple distribution certificate help](https://developer.apple.com/help/account/certificates/certificates-overview) · [Create an App Store provisioning profile](https://developer.apple.com/help/account/provisioning-profiles/create-an-app-store-provisioning-profile)

## 4. Configure the GitHub environment

1. In **App Store Connect → Users and Access → Integrations → App Store Connect API**, request access as Account Holder if prompted. Create a dedicated **team API key** with **Developer** access for build uploads. Download its `.p8` file once, record the **Key ID** and **Issuer ID**, and put the file in your local signing folder. Team keys can access other apps on the same team according to their role. Revoke this key immediately if it’s exposed. [Apple API key setup](https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-api) · [Fastlane upload permissions](https://docs.fastlane.tools/actions/upload_to_testflight/)
2. On GitHub, open **robertrichards45/repwright → Settings → Environments → beyondrep-testflight**. Verify the deployment branch rule allows **main** only. Set the environment variable `APPLE_TEAM_ID` to your Apple Team ID.
3. Under **Environment secrets**, add `ASC_KEY_ID`, `ASC_ISSUER_ID`, and `IOS_DISTRIBUTION_P12_PASSWORD` using GitHub’s **Add environment secret** form or the `gh` prompts. Add the three binary-file secrets from PowerShell using standard input. Substitute your actual key filename for `AuthKey_REPLACE.p8`.

```powershell
$repoId = 'robertrichards45/repwright'
$environmentName = 'beyondrep-testflight'
$files = @{
  ASC_PRIVATE_KEY_BASE64 = 'AuthKey_REPLACE.p8'
  IOS_DISTRIBUTION_P12_BASE64 = 'BeyondRep.p12'
  IOS_PROVISIONING_PROFILE_BASE64 = 'BeyondRep.mobileprovision'
}
foreach ($name in $files.Keys) {
  $path = Join-Path $signingDir $files[$name]
  [Convert]::ToBase64String([IO.File]::ReadAllBytes($path)) |
    gh secret set $name --repo $repoId --env $environmentName
  if ($LASTEXITCODE -ne 0) { throw "Could not set $name" }
}
```

Do not paste private credentials into chat, code, commit messages, GitHub issues or debug logs. Keep the file originals secured for renewal and recovery.

## 5. First build and internal distribution

1. In GitHub **Settings → Secrets and variables → Actions → Variables**, set repository variable `BEYONDREP_TESTFLIGHT_ENABLED` to `1`. Keep `BEYONDREP_TESTFLIGHT_AUTO` unset for the first manual test. Optional `BEYONDREP_TESTFLIGHT_BUILD_BASE` defaults to `1000`. If the app already has TestFlight builds, use a base greater than the first component of every existing build number in the current version. Keep the base fixed or increase it. Keep the marketing version in `mobile/app.json`. Each CI run gets a unique Apple-compatible build string from the workflow run number and attempt. A new manual dispatch creates a new run number. An older rerun after a newer upload is rejected by the Apple build check.
2. In App Store Connect **Apps → BeyondRep → TestFlight → Internal Testing**, create **BeyondRep Internal**. Enable **automatic distribution** and add yourself as a tester. Fastlane uploads an Internal Only export and Apple’s internal group handles distribution after processing. There is no external review, public link or App Store submission in the workflow. [Apple’s internal tester instructions](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/)
3. In GitHub **Actions → BeyondRep TestFlight → Run workflow**, select **main**, then **upload**. For a credential-free native compile select **verify**. If GitHub cancels an upload before assigning an arm64 macOS runner, dispatch again with the standard **macos-26-intel** runner. Both runner options build and verify an arm64 iPhone app. If the job fails, open the failed step. Do not rerun an older upload after a newer version has succeeded. Use a fresh dispatch.
4. After GitHub reports that upload was accepted, wait for Apple processing. In App Store Connect, check the build’s processing and compliance status. Answer any questions Apple shows using the app’s actual behavior. If the build is eligible but not in your internal group, add it there and confirm automatic distribution is enabled. [Upload and processing help](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/)
5. On your iPhone, install **TestFlight** from the App Store, sign in with the tester Apple Account, open the invitation, then install **BeyondRep**. Verify the version/build and exercise the [device acceptance checklist](testflight-device-acceptance.md). Check your old data before removing the sideloaded copy. Run a second build and update in place to verify history, settings and permissions persist.

## Founding testers get each build automatically

The [TestFlight founding testers workflow](../.github/workflows/testflight-external-group.yml) runs every 4 hours. It adds the newest processed build to the existing external group **BeyondRep – Founding Testers** and submits it to Apple's beta review. It fills in blank test information only and never changes the group's settings or text written in App Store Connect. It needs an API key with **App Manager** access in `ASC_KEY_ID` and `ASC_PRIVATE_KEY_BASE64`; the Developer key in step 4 can upload but can't manage external groups, and a key's access can't be changed after it is created. If the group is renamed, update `TESTFLIGHT_GROUP` in the workflow. `BEYONDREP_TESTFLIGHT_ENABLED=0` pauses this and uploads.

## 6. Enable daily native updates and control costs

When both manual device checks pass, set repository variable `BEYONDREP_TESTFLIGHT_AUTO=1`. Future changes under `mobile/` on `main` trigger testing and an internal upload. Web or backend changes keep shipping through Railway independently. Confirm the first automatic build completes processing and reaches the iPhone. Enable automatic updates for BeyondRep in TestFlight if desired.

Use only the standard runner labels already configured. The iOS jobs refuse private repositories rather than silently consuming a paid allowance. Superseded verification jobs cancel, uploads are serialized, and an upload that already started can finish. The signed workflow publishes a three-day build manifest, without publishing a signed IPA or signing files to public GitHub artifacts. The legacy unsigned IPA is also kept for three days and remains manually runnable after automatic TestFlight is enabled. In GitHub **Billing and licensing → Budgets and alerts**, review any applicable Actions budgets, keep paid runners disabled, and use a spend limit or stop-usage budget where GitHub offers it. [GitHub Actions billing](https://docs.github.com/en/actions/concepts/billing-and-usage)

To pause future uploads, set `BEYONDREP_TESTFLIGHT_ENABLED=0` and cancel queued signed jobs if any. There is no Apple approval, upload, processing, or installation evidence until the owner completes the first live run.
