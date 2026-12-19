"""Offline IPA metadata and signing-policy checks; no network or credentials."""
import argparse
import datetime as dt
import hashlib
import json
import pathlib
import plistlib
import stat
import unicodedata
import zipfile

BUNDLE = "com.robert.repwright"
DOMAIN = "repwright-production.up.railway.app"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def inspect_ipa(ipa, config, *, require_distribution_signature=True):
    ios = config["ios"]
    require(ios["bundleIdentifier"] == BUNDLE and config["name"] == "BeyondRep", "Unexpected configured identity")
    with zipfile.ZipFile(ipa) as archive:
        names = archive.namelist()
        require(len(names) == len(set(names)), "Duplicate archive paths")
        # macOS may extract on a case-insensitive, Unicode-normalizing volume.
        # Reject aliases and file/directory conflicts before calling unzip.
        entries = {}
        spelling = {}
        for item in archive.infolist():
            name = item.orig_filename
            raw = name[:-1] if name.endswith("/") else name
            parts = raw.split("/")
            require(name == item.filename and parts and all(p not in ("", ".", "..") for p in parts)
                    and "\\" not in name and "\x00" not in name, "Unsafe archive path")
            mode = stat.S_IFMT(item.external_attr >> 16)
            require(mode in (0, stat.S_IFREG, stat.S_IFDIR), "Unexpected archive file type")
            require(not (mode == stat.S_IFDIR and not item.is_dir()) and
                    not (mode == stat.S_IFREG and item.is_dir()), "Archive file type mismatch")
            for i in range(1, len(parts) + 1):
                prefix = "/".join(parts[:i])
                key = unicodedata.normalize("NFD", prefix).casefold()
                require(spelling.get(key, prefix) == prefix, "Archive path alias")
                spelling[key] = prefix
                directory = i < len(parts) or item.is_dir()
                require(entries.get(key, directory) == directory, "Archive file/directory conflict")
                entries[key] = directory
        require(archive.testzip() is None, "Corrupt IPA")
        plists = [n for n in names if n.startswith("Payload/") and n.endswith(".app/Info.plist") and n.count("/") == 2]
        require(len(plists) == 1, "Expected exactly one top-level iPhone app")
        info = plistlib.loads(archive.read(plists[0]))
        root = plists[0].rsplit("/", 1)[0]
        expected = {"CFBundleIdentifier": BUNDLE, "CFBundleDisplayName": "BeyondRep",
                    "CFBundleVersion": ios["buildNumber"], "CFBundleShortVersionString": config["version"]}
        for key, value in expected.items():
            require(info.get(key) == value, "Unexpected " + key)
        require(any("repwright" in u.get("CFBundleURLSchemes", []) for u in info.get("CFBundleURLTypes", [])), "Missing app URL scheme")
        require(info.get("WKAppBoundDomains") == [DOMAIN], "Unexpected trusted app-bound domains")
        ats = info.get("NSAppTransportSecurity", {})
        require(isinstance(ats, dict), "Invalid transport security configuration")
        for key in ("NSAllowsArbitraryLoads", "NSAllowsArbitraryLoadsInWebContent", "NSAllowsArbitraryLoadsForMedia"):
            require(ats.get(key, False) is False, "Unrestricted transport security override: " + key)
        require(not ats.get("NSExceptionDomains"), "Unexpected transport domain exceptions")
        for key in ("NSMicrophoneUsageDescription", "NSCameraUsageDescription", "NSLocationWhenInUseUsageDescription", "NSHealthShareUsageDescription",
                    "NSHealthUpdateUsageDescription", "NSSpeechRecognitionUsageDescription", "NSPhotoLibraryUsageDescription"):
            require(isinstance(info.get(key), str) and bool(info[key].strip()), "Missing " + key)
        # The embedded watch app needs its own Health purpose strings when it links HealthKit (ITMS-90683).
        for watch_plist in [n for n in names if n.startswith(root + "/Watch/") and n.endswith(".app/Info.plist") and n.count("/") == 4]:
            watch_info = plistlib.loads(archive.read(watch_plist))
            for key in ("NSHealthShareUsageDescription", "NSHealthUpdateUsageDescription"):
                require(isinstance(watch_info.get(key), str) and bool(watch_info[key].strip()), "Watch app missing " + key)
        exe = info.get("CFBundleExecutable", "")
        require(isinstance(exe, str) and exe and "/" not in exe and "\\" not in exe and exe not in (".", ".."), "Invalid executable name")
        require(root + "/" + exe in names, "Missing executable")
        if require_distribution_signature:
            require(root + "/embedded.mobileprovision" in names, "Missing distribution profile")
            require(root + "/_CodeSignature/CodeResources" in names, "Missing code signature resources")
        else:
            require(root + "/embedded.mobileprovision" not in names, "Unexpected distribution profile in Sideloadly package")
    return expected


def verify_signing(profile, signed, export_options, now=None):
    now = now or dt.datetime.now(dt.timezone.utc)
    expiry = profile.get("ExpirationDate")
    if isinstance(expiry, dt.datetime) and expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=dt.timezone.utc)
    require(isinstance(expiry, dt.datetime) and expiry > now, "Expired or missing profile")
    require(not profile.get("ProvisionedDevices") and not profile.get("ProvisionsAllDevices"), "Not an App Store distribution profile")
    require(export_options.get("testFlightInternalTestingOnly") is False, "External-compatible export policy missing")
    require(export_options.get("manageAppVersionAndBuildNumber") is False, "Xcode build-number override enabled")
    require(export_options.get("method") in ("app-store", "app-store-connect"), "Unexpected export method")
    permitted = profile.get("Entitlements", {})
    team = signed.get("com.apple.developer.team-identifier")
    require(isinstance(team, str) and team and team in profile.get("TeamIdentifier", []), "Signing team mismatch")
    for entitlements in (permitted, signed):
        require(entitlements.get("application-identifier") == team + "." + BUNDLE, "App identifier mismatch")
        require(entitlements.get("get-task-allow", False) is False, "Debug signing is not allowed")
        require(entitlements.get("com.apple.developer.healthkit") is True, "Missing HealthKit entitlement")


def write_manifest(ipa, info, commit, output, *, distribution="testflight-external-compatible"):
    require(len(commit) == 40 and all(c in "0123456789abcdef" for c in commit), "Invalid commit SHA")
    digest = hashlib.sha256()
    with open(ipa, "rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    pathlib.Path(output).write_text(json.dumps({
        "sourceCommit": commit, "bundleIdentifier": info["CFBundleIdentifier"],
        "marketingVersion": info["CFBundleShortVersionString"], "buildNumber": info["CFBundleVersion"],
        "ipaSha256": digest.hexdigest(), "distribution": distribution
    }, indent=2) + "\n")


def load_plist(path):
    with open(path, "rb") as source:
        return plistlib.load(source)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("ipa", "signing", "manifest", "sideload-manifest"))
    parser.add_argument("paths", nargs="+")
    args = parser.parse_args()
    if args.mode == "ipa":
        ipa, config = args.paths
        inspect_ipa(ipa, json.loads(pathlib.Path(config).read_text())["expo"])
    elif args.mode == "signing":
        profile, signed, export = args.paths
        verify_signing(load_plist(profile), load_plist(signed), load_plist(export))
    else:
        ipa, config, commit, output = args.paths
        signed = args.mode == "manifest"
        info = inspect_ipa(ipa, json.loads(pathlib.Path(config).read_text())["expo"], require_distribution_signature=signed)
        distribution = "testflight-external-compatible" if signed else "sideloadly-unsigned"
        write_manifest(ipa, info, commit, output, distribution=distribution)
    print("PASS: " + args.mode)


if __name__ == "__main__":
    main()
