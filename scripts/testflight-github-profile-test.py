import datetime as dt
import importlib.util
import pathlib
import sys
import unittest

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("profile_policy", pathlib.Path(__file__).with_name("testflight-github-profile.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class GithubSigningPolicy(unittest.TestCase):
    def setUp(self):
        self.now = dt.datetime(2026, 12, 11, tzinfo=dt.timezone.utc)
        self.team = "ABC123DE45"
        self.profile = {
            "UUID": "87c699c1-66df-4b4e-976a-cf17662766c8",
            "ExpirationDate": dt.datetime(2027, 1, 1),
            "TeamIdentifier": [self.team],
            "Entitlements": {
                "application-identifier": self.team + "." + module.BUNDLE,
                "com.apple.developer.healthkit": True,
            },
        }

    def test_external_compatible_export_with_manual_team_and_profile(self):
        policy = module.export_policy(self.profile, self.team, self.now)
        self.assertEqual(policy["method"], "app-store-connect")
        self.assertFalse(policy["testFlightInternalTestingOnly"])
        self.assertFalse(policy["manageAppVersionAndBuildNumber"])
        self.assertEqual(policy["provisioningProfiles"][module.BUNDLE], self.profile["UUID"])

    def test_refuses_non_distribution_or_nonmatching_profiles(self):
        for changes in [
            {"ProvisionedDevices": ["fake"]}, {"ProvisionsAllDevices": True}, {"UUID": "../other"},
            {"ExpirationDate": self.now}, {"TeamIdentifier": ["OTHER12345"]},
        ]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                module.export_policy({**self.profile, **changes}, self.team, self.now)
        for changes in [
            {"application-identifier": self.team + ".*"},
            {"com.apple.developer.healthkit": False}, {"get-task-allow": True},
        ]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                module.export_policy({**self.profile, "Entitlements": {**self.profile["Entitlements"], **changes}}, self.team, self.now)

    def widget(self, **changes):
        base = {
            "UUID": "1d2c3b4a-0000-4b4e-976a-cf17662766c8", "ExpirationDate": dt.datetime(2027, 1, 1), "TeamIdentifier": [self.team],
            "Entitlements": {"application-identifier": self.team + "." + module.WIDGET,
                             "com.apple.security.application-groups": [module.APP_GROUP]},
        }
        return {**base, **changes}

    def test_widget_profile_is_mapped_when_both_profiles_have_the_app_group(self):
        app = {**self.profile, "Entitlements": {**self.profile["Entitlements"], "com.apple.security.application-groups": [module.APP_GROUP]}}
        policy = module.export_policy(app, self.team, self.now, self.widget())
        self.assertEqual(policy["provisioningProfiles"], {module.BUNDLE: app["UUID"], module.WIDGET: self.widget()["UUID"]})
        self.assertEqual(module.export_policy(self.profile, self.team, self.now)["provisioningProfiles"], {module.BUNDLE: self.profile["UUID"]})

    def test_refuses_mismatched_widget_signing(self):
        app = {**self.profile, "Entitlements": {**self.profile["Entitlements"], "com.apple.security.application-groups": [module.APP_GROUP]}}
        with self.assertRaises(ValueError):
            module.export_policy(self.profile, self.team, self.now, self.widget())  # app lacks the App Group
        for widget in [
            self.widget(Entitlements={"application-identifier": self.team + "." + module.BUNDLE, "com.apple.security.application-groups": [module.APP_GROUP]}),
            self.widget(Entitlements={"application-identifier": self.team + "." + module.WIDGET}),
            self.widget(ProvisionedDevices=["x"]), self.widget(ExpirationDate=self.now), self.widget(UUID="bad"),
        ]:
            with self.subTest(widget=widget), self.assertRaises(ValueError):
                module.export_policy(app, self.team, self.now, widget)

    def watch(self, **changes):
        base = {
            "UUID": "5e6f7a8b-1111-4b4e-976a-cf17662766c8", "ExpirationDate": dt.datetime(2027, 1, 1), "TeamIdentifier": [self.team],
            "Entitlements": {"application-identifier": self.team + "." + module.WATCH},
        }
        return {**base, **changes}

    def test_watch_profile_is_mapped_with_or_without_the_widget(self):
        policy = module.export_policy(self.profile, self.team, self.now, None, self.watch())
        self.assertEqual(policy["provisioningProfiles"], {module.BUNDLE: self.profile["UUID"], module.WATCH: self.watch()["UUID"]})
        app = {**self.profile, "Entitlements": {**self.profile["Entitlements"], "com.apple.security.application-groups": [module.APP_GROUP]}}
        both = module.export_policy(app, self.team, self.now, self.widget(), self.watch())
        self.assertEqual(set(both["provisioningProfiles"]), {module.BUNDLE, module.WIDGET, module.WATCH})

    def test_refuses_mismatched_watch_signing(self):
        for watch in [
            self.watch(Entitlements={"application-identifier": self.team + "." + module.BUNDLE}),
            self.watch(TeamIdentifier=["ZZZ999ZZ99"]), self.watch(ProvisionedDevices=["x"]),
            self.watch(Entitlements={"application-identifier": self.team + "." + module.WATCH, "get-task-allow": True}),
            self.watch(ExpirationDate=self.now), self.watch(UUID="bad"),
        ]:
            with self.subTest(watch=watch), self.assertRaises(ValueError):
                module.export_policy(self.profile, self.team, self.now, None, watch)

    def complication(self, **changes):
        base = {
            "UUID": "9a8b7c6d-2222-4b4e-976a-cf17662766c8", "ExpirationDate": dt.datetime(2027, 1, 1), "TeamIdentifier": [self.team],
            "Entitlements": {"application-identifier": self.team + "." + module.COMPLICATION,
                             "com.apple.security.application-groups": [module.APP_GROUP]},
        }
        return {**base, **changes}

    def test_complication_needs_watch_with_app_group(self):
        watch = self.watch(Entitlements={"application-identifier": self.team + "." + module.WATCH,
                                         "com.apple.security.application-groups": [module.APP_GROUP]})
        policy = module.export_policy(self.profile, self.team, self.now, None, watch, self.complication())
        self.assertEqual(policy["provisioningProfiles"][module.COMPLICATION], self.complication()["UUID"])
        with self.assertRaises(ValueError):
            module.export_policy(self.profile, self.team, self.now, None, None, self.complication())
        with self.assertRaises(ValueError):
            module.export_policy(self.profile, self.team, self.now, None, self.watch(), self.complication())  # watch lacks group
        for bad in [self.complication(Entitlements={"application-identifier": self.team + "." + module.COMPLICATION}),
                    self.complication(Entitlements={"application-identifier": self.team + "." + module.WATCH, "com.apple.security.application-groups": [module.APP_GROUP]}),
                    self.complication(ProvisionedDevices=["x"]), self.complication(UUID="bad"), self.complication(ExpirationDate=self.now)]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                module.export_policy(self.profile, self.team, self.now, None, watch, bad)


if __name__ == "__main__":
    unittest.main()
