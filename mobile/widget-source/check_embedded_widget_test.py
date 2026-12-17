import pathlib
import plistlib
import tempfile
import unittest

from check_embedded_widget import APP_ID, EXTENSION_POINT, WIDGET_ID, WIDGET_NAME, verify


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
        with self.assertRaisesRegex(ValueError, "Duplicate widget identity"):
            verify(self.app)

    def test_info_plist_template_is_only_a_widget_extension(self):
        template = pathlib.Path(__file__).with_name("Info.plist")
        data = plistlib.loads(template.read_bytes())
        self.assertEqual(data["NSExtension"], {"NSExtensionPointIdentifier": EXTENSION_POINT})
        self.assertEqual(data["CFBundleIdentifier"], "$(PRODUCT_BUNDLE_IDENTIFIER)")
        self.assertEqual(data["CFBundleVersion"], "$(CURRENT_PROJECT_VERSION)")
        self.assertFalse(any(k.endswith("UsageDescription") for k in data))


if __name__ == "__main__":
    unittest.main()
