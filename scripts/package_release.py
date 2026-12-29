"""
Packages only runtime Chrome extension files (manifest.json, icons/, src/)
into a clean release zip inside dist/ ready for GitHub Releases or Chrome Web Store.
"""
import json
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST_DIR = os.path.join(ROOT, "dist")
INCLUDE_DIRS = ("icons", "src")
INCLUDE_FILES = ("manifest.json", "LICENSE")


def build_zip() -> str:
    with open(os.path.join(ROOT, "manifest.json"), "r", encoding="utf-8") as f:
        manifest = json.load(f)

    version = manifest["version"]
    os.makedirs(DIST_DIR, exist_ok=True)
    zip_name = f"patreon-video-quality-controller-v{version}.zip"
    zip_path = os.path.join(DIST_DIR, zip_name)

    file_count = 0
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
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


if __name__ == "__main__":
    build_zip()
