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

    def test_only_internal_export_with_manual_team_and_profile(self):
        policy = module.export_policy(self.profile, self.team, self.now)
        self.assertEqual(policy["method"], "app-store-connect")
        self.assertTrue(policy["testFlightInternalTestingOnly"])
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


if __name__ == "__main__":
    unittest.main()
