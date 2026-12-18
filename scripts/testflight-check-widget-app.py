"""Verify a generated app embeds the BeyondRep Workout extension, offline.

This is a structural check only. It neither validates a signature nor replaces
the Apple SDK compile, distribution-profile checks or an on-device test.
"""
import argparse
import pathlib
import plistlib
import re
import sys

APP_ID = "com.robert.repwright"
WIDGET_ID = APP_ID + ".workout-widget"
EXTENSION_POINT = "com.apple.widgetkit-extension"


def require(value, message):
    if not value:
        raise ValueError(message)


def read_info(bundle):
    path = bundle / "Info.plist"
    require(path.is_file() and not path.is_symlink(), "Missing bundle Info.plist")
    with path.open("rb") as stream:
        info = plistlib.load(stream)
    require(isinstance(info, dict), "Expected bundle metadata dictionary")
    return info


def verify(app):
    app = pathlib.Path(app)
    require(app.suffix == ".app" and app.is_dir() and not app.is_symlink(), "Expected a built iOS .app")
    host = read_info(app)
    require(host.get("CFBundleIdentifier") == APP_ID, "Unexpected host app identity")
    schemes = host.get("CFBundleURLTypes", [])
    require(isinstance(schemes, list) and any(
        isinstance(entry, dict) and isinstance(entry.get("CFBundleURLSchemes"), list)
        and "repwright" in entry["CFBundleURLSchemes"] for entry in schemes
    ), "Host app does not own the workout URL scheme")
    plugins = app / "PlugIns"
    require(plugins.is_dir() and not plugins.is_symlink(), "Missing embedded PlugIns")
    extensions = sorted(plugins.glob("*.appex"))
    require(extensions, "Missing embedded workout widget")
    require(len(extensions) == 1, "Unexpected or duplicate embedded extension")
    expected = extensions[0]
    require(expected.is_dir() and not expected.is_symlink(), "Invalid embedded widget directory")
    info = read_info(expected)
    require(info.get("CFBundleIdentifier") == WIDGET_ID, "Unexpected widget identity")
    require(info.get("CFBundlePackageType") == "XPC!", "Expected an app extension")
    extension = info.get("NSExtension")
    require(isinstance(extension, dict) and extension.get("NSExtensionPointIdentifier") == EXTENSION_POINT,
            "Unexpected widget extension point")
    for field in ("CFBundleVersion", "CFBundleShortVersionString"):
        val = host.get(field)
        require(isinstance(val, str) and re.fullmatch(r"[0-9]+(?:\.[0-9]+){0,2}", val)
                and info.get(field) == val, "Widget and app must share " + field)
    binary = info.get("CFBundleExecutable")
    require(isinstance(binary, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", binary),
            "Unexpected widget executable")
    executable = expected / binary
    require(executable.is_file() and not executable.is_symlink()
            and executable.stat().st_size > 0, "Missing widget executable")
    for bundle in (app, expected):
        require(not any((bundle / name).exists() or (bundle / name).is_symlink()
                        for name in ("embedded.mobileprovision", "_CodeSignature")),
                "Unexpected distribution material in unsigned build")
    return executable



if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", help="Path to the built .app, not the source tree or IPA")
    parser.add_argument("--print-executable", action="store_true")
    args = parser.parse_args()
    try:
        executable = verify(args.app)
    except (OSError, ValueError, plistlib.InvalidFileException) as exc:
        sys.exit("FAIL: " + str(exc))
    print(executable if args.print_executable else "PASS: embedded workout widget metadata")
