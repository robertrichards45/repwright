"""Check the signing profile and write a external-compatible TestFlight export policy."""
import datetime as dt
import os
import plistlib
import re
import sys
from pathlib import Path

BUNDLE = "com.robert.repwright"
WIDGET = BUNDLE + ".workout-widget"
WATCH = BUNDLE + ".watchkitapp"
COMPLICATION = WATCH + ".widget"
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


def check_watch(watch, team, now):
    """The optional Apple Watch app profile (BEYONDREP_WATCH=1 builds)."""
    entitlement = watch.get("Entitlements", {})
    uuid = watch.get("UUID", "")
    expiry = watch.get("ExpirationDate")
    if isinstance(expiry, dt.datetime) and expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=dt.timezone.utc)
    if not re.fullmatch(r"[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}", uuid):
        raise ValueError("Invalid watch provisioning profile UUID")
    if not isinstance(expiry, dt.datetime) or expiry <= now:
        raise ValueError("The watch provisioning profile expired")
    if watch.get("ProvisionedDevices") or watch.get("ProvisionsAllDevices") or entitlement.get("get-task-allow", False):
        raise ValueError("Use an App Store Connect distribution profile for the watch app")
    if team not in watch.get("TeamIdentifier", []) or entitlement.get("application-identifier") != team + "." + WATCH:
        raise ValueError("The watch provisioning profile must match the watch app and team")
    if os.environ.get("BEYONDREP_WATCH_HEALTH") == "1" and entitlement.get("com.apple.developer.healthkit") is not True:
        raise ValueError("Watch workout sessions need HealthKit in the watch provisioning profile")
    return uuid


def check_complication(complication, team, now):
    """The optional watch face complication profile (BEYONDREP_COMPLICATION=1 builds)."""
    entitlement = complication.get("Entitlements", {})
    uuid = complication.get("UUID", "")
    expiry = complication.get("ExpirationDate")
    if isinstance(expiry, dt.datetime) and expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=dt.timezone.utc)
    if not re.fullmatch(r"[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}", uuid):
        raise ValueError("Invalid complication provisioning profile UUID")
    if not isinstance(expiry, dt.datetime) or expiry <= now:
        raise ValueError("The complication provisioning profile expired")
    if complication.get("ProvisionedDevices") or complication.get("ProvisionsAllDevices") or entitlement.get("get-task-allow", False):
        raise ValueError("Use an App Store Connect distribution profile for the complication")
    if team not in complication.get("TeamIdentifier", []) or entitlement.get("application-identifier") != team + "." + COMPLICATION:
        raise ValueError("The complication provisioning profile must match the complication and team")
    if APP_GROUP not in entitlement.get("com.apple.security.application-groups", []):
        raise ValueError("Enable the App Group on the complication before creating its profile")
    return uuid


def export_policy(profile, team, now, widget=None, watch=None, complication=None):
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
    if watch is not None:
        profiles[WATCH] = check_watch(watch, team, now)
    if complication is not None:
        if watch is None:
            raise ValueError("The complication is part of the watch app; add the watch profile too")
        if APP_GROUP not in watch.get("Entitlements", {}).get("com.apple.security.application-groups", []):
            raise ValueError("Enable the App Group on the watch app before creating its profile")
        profiles[COMPLICATION] = check_complication(complication, team, now)
    return {
        "destination": "export",
        "method": "app-store-connect",
        "signingStyle": "manual",
        "teamID": team,
        "signingCertificate": "Apple Distribution",
        "provisioningProfiles": profiles,
        "testFlightInternalTestingOnly": False,
        "manageAppVersionAndBuildNumber": False,
    }


if __name__ == "__main__":
    profile = plistlib.loads(Path(sys.argv[1]).read_bytes())
    # Optional extra profiles: argv[3] widget, argv[4] watch, argv[5] complication; "-" means not part of this build.
    extra = lambda i: plistlib.loads(Path(sys.argv[i]).read_bytes()) if len(sys.argv) > i and sys.argv[i] != "-" else None
    widget, watch, complication = extra(3), extra(4), extra(5)
    try:
        options = export_policy(profile, os.environ["APPLE_TEAM_ID"], dt.datetime.now(dt.timezone.utc), widget, watch, complication)
    except ValueError as error:
        raise SystemExit(str(error)) from None
    Path(sys.argv[2]).write_bytes(plistlib.dumps(options))
    print(options["provisioningProfiles"][BUNDLE])
