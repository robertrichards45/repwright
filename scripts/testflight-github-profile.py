"""Check the signing profile and write a fixed internal-only export policy."""
import datetime as dt
import os
import plistlib
import re
import sys
from pathlib import Path

BUNDLE = "com.robert.repwright"


def export_policy(profile, team, now):
    entitlement = profile.get("Entitlements", {})
    uuid = profile.get("UUID", "")
    expiry = profile.get("ExpirationDate")
    if isinstance(expiry, dt.datetime) and expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=dt.timezone.utc)
    if not re.fullmatch(r"[A-Z0-9]{10}", team):
        raise ValueError("Invalid Apple team ID")
    if not re.fullmatch(r"[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}", uuid):
        raise ValueError("Invalid provisioning profile UUID")
    if not isinstance(expiry, dt.datetime) or expiry <= now:
        raise ValueError("The provisioning profile expired")
    if profile.get("ProvisionedDevices") or profile.get("ProvisionsAllDevices") or entitlement.get("get-task-allow", False):
        raise ValueError("Use an App Store Connect distribution profile")
    if team not in profile.get("TeamIdentifier", []) or entitlement.get("application-identifier") != team + "." + BUNDLE:
        raise ValueError("The provisioning profile must match the exact app and team")
    if entitlement.get("com.apple.developer.healthkit") is not True:
        raise ValueError("Enable HealthKit before creating the distribution profile")
    return {
        "destination": "export",
        "method": "app-store-connect",
        "signingStyle": "manual",
        "teamID": team,
        "signingCertificate": "Apple Distribution",
        "provisioningProfiles": {BUNDLE: uuid},
        "testFlightInternalTestingOnly": True,
        "manageAppVersionAndBuildNumber": False,
    }


if __name__ == "__main__":
    profile = plistlib.loads(Path(sys.argv[1]).read_bytes())
    try:
        options = export_policy(profile, os.environ["APPLE_TEAM_ID"], dt.datetime.now(dt.timezone.utc))
    except ValueError as error:
        raise SystemExit(str(error)) from None
    Path(sys.argv[2]).write_bytes(plistlib.dumps(options))
    print(options["provisioningProfiles"][BUNDLE])
