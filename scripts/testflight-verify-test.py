"""Synthetic fixtures: no real IPA, provisioning profile, or Apple credentials."""
import copy
import datetime as dt
import json
import pathlib
import plistlib
import tempfile
import stat
import unittest
import zipfile
import importlib.util

spec = importlib.util.spec_from_file_location("testflight_verify", pathlib.Path(__file__).with_name("testflight-verify.py"))
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)
CONFIG = {"name": "BeyondRep", "version": "1.5.1", "ios": {"bundleIdentifier": v.BUNDLE, "buildNumber": "1001"}}
INFO = {"CFBundleIdentifier": v.BUNDLE, "CFBundleDisplayName": "BeyondRep", "CFBundleVersion": "1001",
        "CFBundleShortVersionString": "1.5.1", "CFBundleURLTypes": [{"CFBundleURLSchemes": ["repwright"]}],
        "WKAppBoundDomains": [v.DOMAIN], "CFBundleExecutable": "BeyondRep",
        **{key: "Test fixture permission" for key in ("NSMicrophoneUsageDescription", "NSCameraUsageDescription",
            "NSLocationWhenInUseUsageDescription", "NSHealthShareUsageDescription", "NSHealthUpdateUsageDescription",
            "NSSpeechRecognitionUsageDescription", "NSPhotoLibraryUsageDescription")}}
ROOT = "Payload/BeyondRep.app/"
ENT = {"application-identifier": "TESTTEAM01." + v.BUNDLE, "com.apple.developer.team-identifier": "TESTTEAM01",
       "get-task-allow": False, "com.apple.developer.healthkit": True}
NOW = dt.datetime(2026, 12, 9, tzinfo=dt.timezone.utc)
PROFILE = {"ExpirationDate": NOW + dt.timedelta(days=2), "TeamIdentifier": ["TESTTEAM01"], "Entitlements": ENT}
EXPORT = {"testFlightInternalTestingOnly": False, "manageAppVersionAndBuildNumber": False, "method": "app-store-connect"}


class TestIPA(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.file = pathlib.Path(self.temp.name) / "test.ipa"

    def make(self, info=None, remove=None, extra=None):
        files = {ROOT + "Info.plist": plistlib.dumps(INFO if info is None else info),
                 ROOT + "BeyondRep": b"fixture executable", ROOT + "embedded.mobileprovision": b"fixture profile",
                 ROOT + "_CodeSignature/CodeResources": b"fixture signature"}
        if remove:
            del files[ROOT + remove]
        files.update(extra or {})
        with zipfile.ZipFile(self.file, "w") as archive:
            for name, data in files.items():
                entry = zipfile.ZipInfo(name)
                # Keep intentionally malformed fixture paths intact on Windows.
                entry.filename = name
                archive.writestr(entry, data)
        return self.file

    def test_valid_metadata(self):
        self.assertEqual(v.inspect_ipa(self.make(), CONFIG)["CFBundleVersion"], "1001")

    def test_wrong_metadata(self):
        for key, value in (("CFBundleIdentifier", "wrong"), ("CFBundleVersion", "999"),
                           ("CFBundleDisplayName", "Other"), ("CFBundleShortVersionString", "0.0.0"),
                           ("WKAppBoundDomains", []), ("CFBundleURLTypes", []), ("CFBundleExecutable", "../bad"),
                           ("NSMicrophoneUsageDescription", ""), ("NSHealthShareUsageDescription", None),
                           ("NSHealthUpdateUsageDescription", None)):
            with self.subTest(key=key):
                info = copy.deepcopy(INFO)
                if value is None:
                    del info[key]
                else:
                    info[key] = value
                with self.assertRaises(ValueError):
                    v.inspect_ipa(self.make(info=info), CONFIG)

    def test_missing_artifact_parts(self):
        for name in ("BeyondRep", "embedded.mobileprovision", "_CodeSignature/CodeResources"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                v.inspect_ipa(self.make(remove=name), CONFIG)

    def test_sideload_manifest_is_distinct_from_testflight(self):
        with self.assertRaisesRegex(ValueError, "Unexpected distribution profile"):
            v.inspect_ipa(self.make(), CONFIG, require_distribution_signature=False)
        ipa = self.make(remove="embedded.mobileprovision")
        with self.assertRaisesRegex(ValueError, "Missing distribution profile"):
            v.inspect_ipa(ipa, CONFIG)
        info = v.inspect_ipa(ipa, CONFIG, require_distribution_signature=False)
        out = ipa.with_suffix(".json")
        v.write_manifest(ipa, info, "a" * 40, out, distribution="sideloadly-unsigned")
        record = json.loads(out.read_text())
        self.assertEqual(record["distribution"], "sideloadly-unsigned")
        self.assertEqual(record["buildNumber"], "1001")
        self.assertEqual(record["ipaSha256"], v.hashlib.sha256(ipa.read_bytes()).hexdigest())

    def test_unsafe_paths(self):
        for name in ("../evil", "/absolute", "Payload\\bad"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                v.inspect_ipa(self.make(extra={name: b"x"}), CONFIG)

    def test_path_aliases(self):
        for names in (("Extras/Foo", "Extras/foo"), ("Extras/café", "Extras/cafe\u0301"),
                      ("Extras/Foo/bar", "Extras/foo/baz"), ("Extras/a", "Extras/a/b"),
                      ("Extras//bad", "Extras/good"), ("Extras/./bad", "Extras/good")):
            with self.subTest(names=names), self.assertRaises(ValueError):
                v.inspect_ipa(self.make(extra={name: b"x" for name in names}), CONFIG)

    def test_reject_special_archive_files(self):
        for mode in (stat.S_IFLNK, stat.S_IFIFO, stat.S_IFCHR):
            with self.subTest(mode=mode):
                self.make()
                with zipfile.ZipFile(self.file, "a") as archive:
                    entry = zipfile.ZipInfo("Extras/special")
                    entry.create_system = 3
                    entry.external_attr = (mode | 0o644) << 16
                    archive.writestr(entry, b"x")
                with self.assertRaises(ValueError):
                    v.inspect_ipa(self.file, CONFIG)

    def test_reject_extra_domain_and_missing_permissions(self):
        for key, value in (("WKAppBoundDomains", [v.DOMAIN, "other.example"]),
                           ("NSSpeechRecognitionUsageDescription", ""),
                           ("NSPhotoLibraryUsageDescription", "")):
            with self.subTest(key=key), self.assertRaises(ValueError):
                v.inspect_ipa(self.make(info={**INFO, key: value}), CONFIG)

    def test_watch_app_needs_health_purpose_strings(self):
        # ITMS-90683 (build 1000.61.1): the embedded watch app linked HealthKit without its purpose strings.
        watch = ROOT + "Watch/BeyondRepWatch.app/Info.plist"
        good = {"CFBundleIdentifier": v.BUNDLE + ".watchkitapp", "NSHealthShareUsageDescription": "Reads heart rate.",
                "NSHealthUpdateUsageDescription": "Saves workouts."}
        v.inspect_ipa(self.make(extra={watch: plistlib.dumps(good)}), CONFIG)
        for key in ("NSHealthShareUsageDescription", "NSHealthUpdateUsageDescription"):
            for bad in ({k: x for k, x in good.items() if k != key}, {**good, key: "  "}):
                with self.subTest(key=key), self.assertRaises(ValueError):
                    v.inspect_ipa(self.make(extra={watch: plistlib.dumps(bad)}), CONFIG)

    def test_valid_directory_entries(self):
        self.assertEqual(v.inspect_ipa(self.make(extra={"Extras/": b"", "Extras/file": b"x"}), CONFIG)["CFBundleVersion"], "1001")

    def test_reject_insecure_transport(self):
        for ats in ({"NSAllowsArbitraryLoads": True},
                    {"NSAllowsArbitraryLoadsInWebContent": True},
                    {"NSAllowsArbitraryLoadsForMedia": True},
                    {"NSExceptionDomains": {"example.com": {}}},
                    "invalid"):
            with self.subTest(ats=ats), self.assertRaises(ValueError):
                v.inspect_ipa(self.make(info={**INFO, "NSAppTransportSecurity": ats}), CONFIG)

    def test_allow_scoped_local_development_network(self):
        info = {**INFO, "NSAppTransportSecurity": {"NSAllowsArbitraryLoads": False, "NSAllowsLocalNetworking": True}}
        self.assertEqual(v.inspect_ipa(self.make(info=info), CONFIG)["CFBundleVersion"], "1001")

    def test_second_app(self):
        with self.assertRaises(ValueError):
            v.inspect_ipa(self.make(extra={"Payload/Other.app/Info.plist": plistlib.dumps(INFO)}), CONFIG)

    def test_manifest(self):
        import hashlib
        import json
        ipa = self.make()
        out = pathlib.Path(self.temp.name) / "manifest.json"
        v.write_manifest(ipa, v.inspect_ipa(ipa, CONFIG), "a" * 40, out)
        manifest = json.loads(out.read_text())
        self.assertEqual(manifest["ipaSha256"], hashlib.sha256(ipa.read_bytes()).hexdigest())
        self.assertEqual(manifest["sourceCommit"], "a" * 40)
        self.assertEqual(manifest["distribution"], "testflight-external-compatible")
        with self.assertRaises(ValueError):
            v.write_manifest(ipa, v.inspect_ipa(ipa, CONFIG), "invalid", out)


class TestSigning(unittest.TestCase):
    def test_valid_policy(self):
        v.verify_signing(PROFILE, ENT, EXPORT, NOW)

    def test_wrong_profile(self):
        for change in ({"ExpirationDate": NOW}, {"ProvisionedDevices": ["device"]}, {"ProvisionsAllDevices": True},
                       {"TeamIdentifier": ["OTHER"]}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                v.verify_signing({**PROFILE, **change}, ENT, EXPORT, NOW)

    def test_wrong_entitlement(self):
        for key, value in (("get-task-allow", True), ("application-identifier", "wrong"),
                           ("com.apple.developer.healthkit", False)):
            with self.subTest(key=key), self.assertRaises(ValueError):
                v.verify_signing(PROFILE, {**ENT, key: value}, EXPORT, NOW)

    def test_wrong_export(self):
        for key, value in (("testFlightInternalTestingOnly", True),
                           ("manageAppVersionAndBuildNumber", True), ("method", "development")):
            with self.subTest(key=key), self.assertRaises(ValueError):
                v.verify_signing(PROFILE, ENT, {**EXPORT, key: value}, NOW)


if __name__ == "__main__":
    unittest.main()
