import pathlib
import plistlib
import tempfile
import unittest

from runpy import run_path

checker = run_path(str(pathlib.Path(__file__).with_name("testflight-check-widget-app.py")))
APP_ID, EXTENSION_POINT, WIDGET_ID, verify = (
    checker[key] for key in ("APP_ID", "EXTENSION_POINT", "WIDGET_ID", "verify")
)
WIDGET_NAME = "BeyondRepWidget"


class WidgetBundleTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app = pathlib.Path(tmp.name) / "BeyondRep.app"
        self.widget = self.app / "PlugIns" / (WIDGET_NAME + ".appex")
        self.widget.mkdir(parents=True)
        versions = {"CFBundleVersion": "201", "CFBundleShortVersionString": "1.5.1"}
        self.host = dict(versions, CFBundleIdentifier=APP_ID,
                         CFBundleURLTypes=[{"CFBundleURLSchemes": ["repwright"]}])
        self.info = dict(versions, CFBundleIdentifier=WIDGET_ID, CFBundlePackageType="XPC!",
                         CFBundleExecutable=WIDGET_NAME,
                         NSExtension={"NSExtensionPointIdentifier": EXTENSION_POINT})
        self.save()
        (self.widget / WIDGET_NAME).write_bytes(b"structural fixture, not an iOS binary")

    def save(self):
        (self.app / "Info.plist").write_bytes(plistlib.dumps(self.host))
        (self.widget / "Info.plist").write_bytes(plistlib.dumps(self.info))

    def test_accepts_expected_embedding(self):
        verify(self.app)

    def test_refuses_missing_widget(self):
        self.widget.rename(self.app / self.widget.name)
        with self.assertRaisesRegex(ValueError, "Missing embedded workout widget"):
            verify(self.app)

    def test_requires_workout_link(self):
        self.host["CFBundleURLTypes"] = [{"CFBundleURLSchemes": ["other"]}]
        self.save()
        with self.assertRaisesRegex(ValueError, "URL scheme"):
            verify(self.app)

    def test_rejects_wrong_extension_identity_type_or_version(self):
        for field, invalid, message in [
            ("CFBundleIdentifier", APP_ID, "identity"),
            ("CFBundlePackageType", "APPL", "app extension"),
            ("CFBundleVersion", "200", "CFBundleVersion"),
            ("CFBundleShortVersionString", "1.5.0", "CFBundleShortVersionString"),
            ("NSExtension", {"NSExtensionPointIdentifier": "com.apple.share-services"}, "extension point"),
            ("CFBundleExecutable", "../BeyondRep", "executable"),
        ]:
            with self.subTest(field=field):
                old = self.info[field]
                self.info[field] = invalid
                self.save()
                with self.assertRaisesRegex(ValueError, message):
                    verify(self.app)
                self.info[field] = old

    def test_rejects_symlinked_executable(self):
        binary = self.widget / WIDGET_NAME
        binary.rename(self.app / "Main")
        binary.symlink_to(self.app / "Main")
        with self.assertRaisesRegex(ValueError, "Missing widget executable"):
            verify(self.app)

    def test_rejects_duplicate_widget(self):
        duplicate = self.widget.parent / "Unexpected.appex"
        duplicate.mkdir()
        (duplicate / "Info.plist").write_bytes(plistlib.dumps(self.info))
        with self.assertRaisesRegex(ValueError, "duplicate embedded extension"):
            verify(self.app)

    def test_refuses_signing_material_in_unsigned_host_or_extension(self):
        for parent in (self.app, self.widget):
            for name in ("embedded.mobileprovision", "_CodeSignature"):
                with self.subTest(bundle=parent.name, name=name):
                    path = parent / name
                    path.touch()
                    with self.assertRaisesRegex(ValueError, "distribution material"):
                        verify(self.app)
                    path.unlink()

    def test_returns_binary_from_existing_expo_target(self):
        self.assertEqual(verify(self.app), self.widget / WIDGET_NAME)


if __name__ == "__main__":
    unittest.main()
