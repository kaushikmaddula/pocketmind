"""Apply TestFlight-only options to the temporary Gymfile created by EAS."""
import plistlib
import re
from pathlib import Path


def configure(directory):
    gymfile = directory / "Gymfile"
    contents = gymfile.read_text()
    bundle = "com.kaushikmaddula.pocketmind"
    expected = {bundle, bundle + ".share", bundle + ".widgets"}
    identifiers = set(re.findall(r'^\s*"([^"]+)"\s*=>', contents, re.MULTILINE))
    if ('scheme("PocketMind")' not in contents or identifiers != expected
            or contents.count("export_options({") != 1):
        raise ValueError("Expected the generated PocketMind Gymfile with three profiles")
    if any(key in contents for key in ("testFlightInternalTestingOnly", "manageAppVersionAndBuildNumber")) or re.search(r"^\s*xcargs\b", contents, re.MULTILINE):
        raise ValueError("Review existing custom export settings before running this helper")

    # EAS writes all three plist files. Generated extension plists instead take
    # their build number from CURRENT_PROJECT_VERSION in modern Xcode.
    paths = ["PocketMind/Info.plist", "../targets/share/Info.plist", "../targets/widgets/Info.plist"]
    versions = {plistlib.loads((directory / p).read_bytes())["CFBundleVersion"] for p in paths}
    if len(versions) != 1 or not re.fullmatch(r"[1-9][0-9]*", str(next(iter(versions)))):
        raise ValueError("Expected one matching EAS build number across all targets")
    version = versions.pop()
    options = (
        f'xcargs("-jobs 2 COMPILER_INDEX_STORE_ENABLE=NO CURRENT_PROJECT_VERSION={version}")\n'
        "export_options({\n"
        "  testFlightInternalTestingOnly: true,\n"
        "  manageAppVersionAndBuildNumber: false,"
    )
    gymfile.write_text(contents.replace("export_options({", options))
    print(f"PocketMind internal TestFlight export configured for build {version}")


if __name__ == "__main__":
    configure(Path.cwd())
