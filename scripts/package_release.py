"""
Packages only runtime extension files (manifest.json, LICENSE, icons/, src/)
into clean release archives inside dist/ ready for GitHub Releases,
Chrome Web Store (--target chrome), or Firefox Add-ons (--target firefox).
"""
import argparse
import copy
import json
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST_DIR = os.path.join(ROOT, "dist")
INCLUDE_DIRS = ("icons", "src")
INCLUDE_FILES = ("LICENSE",)
FIREFOX_ADDON_ID = "patreon-video-quality-controller@sachinthax.github.io"
FIREFOX_MIN_VERSION = "128.0"


def build_target_manifest(base_manifest: dict, target: str) -> dict:
    manifest = copy.deepcopy(base_manifest)
    if target == "firefox":
        manifest.pop("minimum_chrome_version", None)
        manifest["background"] = {
            "scripts": [
                "src/shared/constants.js",
                "src/background/service-worker.js",
            ]
        }
        manifest["browser_specific_settings"] = {
            "gecko": {
                "id": FIREFOX_ADDON_ID,
                "strict_min_version": FIREFOX_MIN_VERSION,
            }
        }
    return manifest


def build_zip(target: str = "chrome") -> str:
    with open(os.path.join(ROOT, "manifest.json"), "r", encoding="utf-8") as f:
        base_manifest = json.load(f)

    version = base_manifest["version"]
    os.makedirs(DIST_DIR, exist_ok=True)
    suffix = "-firefox" if target == "firefox" else ""
    zip_name = f"patreon-video-quality-controller-v{version}{suffix}.zip"
    zip_path = os.path.join(DIST_DIR, zip_name)

    target_manifest = build_target_manifest(base_manifest, target)
    file_count = 0

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        if target == "chrome":
            zf.write(os.path.join(ROOT, "manifest.json"), "manifest.json")
        else:
            zf.writestr("manifest.json", json.dumps(target_manifest, indent=2) + "\n")
        file_count += 1

        for rel in INCLUDE_FILES:
            full = os.path.join(ROOT, rel)
            if os.path.isfile(full):
                zf.write(full, rel)
                file_count += 1

        for folder in INCLUDE_DIRS:
            base = os.path.join(ROOT, folder)
            for dirpath, _, filenames in os.walk(base):
                for fn in sorted(filenames):
                    if fn.startswith(".") or fn in ("Thumbs.db", "desktop.ini"):
                        continue
                    full = os.path.join(dirpath, fn)
                    arcname = os.path.relpath(full, ROOT).replace("\\", "/")
                    zf.write(full, arcname)
                    file_count += 1

    size_kb = os.path.getsize(zip_path) / 1024.0
    print(f"Created {zip_path} ({file_count} files, {size_kb:.1f} KB)")
    return zip_path


def main():
    parser = argparse.ArgumentParser(description="Package extension release archives.")
    parser.add_argument(
        "--target",
        choices=("chrome", "firefox", "all"),
        default="chrome",
        help="Target browser archive to build (default: chrome).",
    )
    args = parser.parse_args()
    targets = ("chrome", "firefox") if args.target == "all" else (args.target,)
    for target in targets:
        build_zip(target)


if __name__ == "__main__":
    main()
