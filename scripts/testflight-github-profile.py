"""Check the signing profile and write a fixed internal-only export policy."""
import datetime as dt
import os
import plistlib
import re
import sys
from pathlib import Path

BUNDLE = "com.robert.repwright"
WIDGET = BUNDLE + ".workout-widget"
APP_GROUP = "group.com.robert.repwright"


def check_widget(widget, team, now):
    """The optional Home Screen widget profile (BEYONDREP_WIDGET=1 builds)."""
    entitlement = widget.get("Entitlements", {})
    uuid = widget.get("UUID", "")
    expiry = widget.get("ExpirationDate")
    if isinstance(expiry, dt.datetime) and expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=dt.timezone.utc)
    if not re.fullmatch(r"[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}", uuid):
        raise ValueError("Invalid widget provisioning profile UUID")
    if not isinstance(expiry, dt.datetime) or expiry <= now:
        raise ValueError("The widget provisioning profile expired")
    if widget.get("ProvisionedDevices") or widget.get("ProvisionsAllDevices") or entitlement.get("get-task-allow", False):
        raise ValueError("Use an App Store Connect distribution profile for the widget")
    if team not in widget.get("TeamIdentifier", []) or entitlement.get("application-identifier") != team + "." + WIDGET:
        raise ValueError("The widget provisioning profile must match the widget and team")
    if APP_GROUP not in entitlement.get("com.apple.security.application-groups", []):
        raise ValueError("Enable the App Group on the widget before creating its profile")
    return uuid


def export_policy(profile, team, now, widget=None):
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
    profiles = {BUNDLE: uuid}
    if widget is not None:
        if APP_GROUP not in entitlement.get("com.apple.security.application-groups", []):
            raise ValueError("Enable the App Group on the app before creating its profile")
        profiles[WIDGET] = check_widget(widget, team, now)
    return {
        "destination": "export",
        "method": "app-store-connect",
        "signingStyle": "manual",
        "teamID": team,
        "signingCertificate": "Apple Distribution",
        "provisioningProfiles": profiles,
        "testFlightInternalTestingOnly": True,
        "manageAppVersionAndBuildNumber": False,
    }


if __name__ == "__main__":
    profile = plistlib.loads(Path(sys.argv[1]).read_bytes())
    widget = plistlib.loads(Path(sys.argv[3]).read_bytes()) if len(sys.argv) > 3 else None
    try:
        options = export_policy(profile, os.environ["APPLE_TEAM_ID"], dt.datetime.now(dt.timezone.utc), widget)
    except ValueError as error:
        raise SystemExit(str(error)) from None
    Path(sys.argv[2]).write_bytes(plistlib.dumps(options))
    print(options["provisioningProfiles"][BUNDLE])
