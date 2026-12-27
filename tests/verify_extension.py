"""
Generates crisp anti-aliased PNG extension icons (16, 32, 48, 128 px)
and runs static + functional verification checks on the Chrome extension.
"""
import json
import math
import os
import re
import struct
import sys
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICONS_DIR = os.path.join(ROOT, "icons")


def encode_png_rgba(width: int, height: int, pixels: bytes) -> bytes:
    """Encode raw RGBA bytes into a valid PNG file using only stdlib zlib/struct."""
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)  # Filter type 0 (None)
        raw.extend(pixels[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), level=9))
        + chunk(b"IEND", b"")
    )


def sample_icon_pixel(nx: float, ny: float):
    """
    Vector shader for the Patreon Quality Controller icon in normalized [0, 1] space:
    - Rounded coral-red gradient squircle
    - Crisp white play triangle + subtle emerald quality-dot accent
    """
    # Rounded rectangle SDF centered at (0.5, 0.5)
    cx, cy = abs(nx - 0.5), abs(ny - 0.5)
    half = 0.44
    radius = 0.14
    qx = max(cx - (half - radius), 0.0)
    qy = max(cy - (half - radius), 0.0)
    dist = math.hypot(qx, qy) - radius
    if dist > 0.0:
        return (0, 0, 0, 0)

    # Smooth coral -> rose gradient background
    t = min(max((nx + ny) * 0.5, 0.0), 1.0)
    r = int(255 * (1 - t) + 225 * t)
    g = int(72 * (1 - t) + 29 * t)
    b = int(82 * (1 - t) + 72 * t)
    a = 255

    # Subtle inner border highlight
    if dist > -0.025:
        r = min(255, r + 18)
        g = min(255, g + 18)
        b = min(255, b + 18)

    # Play triangle centered slightly left of center: vertices (0.37, 0.28), (0.37, 0.72), (0.72, 0.50)
    ax, ay = 0.36, 0.27
    bx, by = 0.36, 0.73
    px, py = 0.72, 0.50

    def sign(x1, y1, x2, y2, x3, y3):
        return (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3)

    d1 = sign(nx, ny, ax, ay, bx, by)
    d2 = sign(nx, ny, bx, by, px, py)
    d3 = sign(nx, ny, px, py, ax, ay)
    has_neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
    has_pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
    if not (has_neg and has_pos):
        return (255, 255, 255, 255)

    # Emerald quality-saver badge dot in bottom-right corner
    dx, dy = nx - 0.74, ny - 0.74
    d_dot = math.hypot(dx, dy)
    if d_dot < 0.145:
        if d_dot > 0.105:
            return (20, 20, 24, 255)  # Dark cutout ring
        return (16, 185, 129, 255)    # Emerald accent

    return (r, g, b, a)


def generate_icon(size: int, out_path: str):
    """Render icon with 4x4 supersampling anti-aliasing."""
    ss = 4 if size <= 48 else 2
    buf = bytearray(size * size * 4)
    idx = 0
    for y in range(size):
        for x in range(size):
            sr = sg = sb = sa = 0
            for sy in range(ss):
                for sx in range(ss):
                    nx = (x + (sx + 0.5) / ss) / size
                    ny = (y + (sy + 0.5) / ss) / size
                    pr, pg, pb, pa = sample_icon_pixel(nx, ny)
                    sr += pr * pa
                    sg += pg * pa
                    sb += pb * pa
                    sa += pa
            samples = ss * ss
            avg_a = sa // samples
            if avg_a > 0:
                buf[idx] = min(255, sr // sa)
                buf[idx + 1] = min(255, sg // sa)
                buf[idx + 2] = min(255, sb // sa)
                buf[idx + 3] = avg_a
            idx += 4

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(encode_png_rgba(size, size, bytes(buf)))


def verify_png(path: str, expected_size: int):
    with open(path, "rb") as f:
        data = f.read()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", f"Invalid PNG header: {path}"
    w, h = struct.unpack(">II", data[16:24])
    assert (w, h) == (expected_size, expected_size), f"Wrong size for {path}: {(w, h)}"


def check_js_delimiters(path: str):
    """Verify balanced (), [], {} across JS files while respecting strings, templates & comments."""
    with open(path, "r", encoding="utf-8") as f:
        src = f.read()

    stack = []
    pairs = {")": "(", "]": "[", "}": "{"}
    i = 0
    n = len(src)
    line = 1
    while i < n:
        ch = src[i]
        nxt = src[i + 1] if i + 1 < n else ""
        if ch == "\n":
            line += 1
            i += 1
            continue
        # Line comment
        if ch == "/" and nxt == "/":
            i += 2
            while i < n and src[i] != "\n":
                i += 1
            continue
        # Block comment
        if ch == "/" and nxt == "*":
            i += 2
            while i + 1 < n and not (src[i] == "*" and src[i + 1] == "/"):
                if src[i] == "\n":
                    line += 1
                i += 1
            i += 2
            continue
        # Single / double quotes
        if ch in ("'", '"'):
            quote = ch
            i += 1
            while i < n:
                if src[i] == "\\":
                    i += 2
                    continue
                if src[i] == quote:
                    i += 1
                    break
                if src[i] == "\n":
                    line += 1
                i += 1
            continue
        # Template literal (handles ${...} expressions cleanly)
        if ch == "`":
            i += 1
            while i < n:
                if src[i] == "\\":
                    i += 2
                    continue
                if src[i] == "`":
                    i += 1
                    break
                if src[i] == "$" and i + 1 < n and src[i + 1] == "{":
                    stack.append(("{", line, "template"))
                    i += 2
                    break
                if src[i] == "\n":
                    line += 1
                i += 1
            continue
        # Regex literal heuristic (after operator / keyword / open delim)
        if ch == "/":
            prev = src[:i].rstrip()
            if prev and prev[-1] in "=(,[!:&|?;{}" or prev.endswith("return"):
                i += 1
                in_class = False
                while i < n:
                    if src[i] == "\\":
                        i += 2
                        continue
                    if src[i] == "[":
                        in_class = True
                    elif src[i] == "]":
                        in_class = False
                    elif src[i] == "/" and not in_class:
                        i += 1
                        break
                    elif src[i] == "\n":
                        break
                    i += 1
                continue

        if ch in "([{":
            stack.append((ch, line, "code"))
        elif ch in ")]}":
            assert stack, f"Unmatched closing '{ch}' at {path}:{line}"
            top_ch, top_line, kind = stack.pop()
            assert top_ch == pairs[ch], f"Mismatched '{top_ch}' (line {top_line}) closed by '{ch}' (line {line}) in {path}"
            if kind == "template":
                # Resume template literal scanning
                i += 1
                while i < n:
                    if src[i] == "\\":
                        i += 2
                        continue
                    if src[i] == "`":
                        i += 1
                        break
                    if src[i] == "$" and i + 1 < n and src[i + 1] == "{":
                        stack.append(("{", line, "template"))
                        i += 2
                        break
                    if src[i] == "\n":
                        line += 1
                    i += 1
                continue
        i += 1

    assert not stack, f"Unclosed delimiters in {path}: {stack}"


def verify_extension():
    print("1. Generating & verifying PNG icons...")
    for size in (16, 32, 48, 128):
        out = os.path.join(ICONS_DIR, f"icon{size}.png")
        generate_icon(size, out)
        verify_png(out, size)
        print(f"   OK: icons/icon{size}.png ({size}x{size})")

    print("2. Validating manifest.json & referenced files...")
    manifest_path = os.path.join(ROOT, "manifest.json")
    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest = json.load(f)

    assert manifest["manifest_version"] == 3, "Must be MV3"
    assert manifest["background"]["service_worker"], "Missing service_worker"
    assert manifest["action"]["default_popup"], "Missing default_popup"

    referenced_files = [
        manifest["background"]["service_worker"],
        manifest["action"]["default_popup"],
        *manifest["icons"].values(),
        *manifest["action"]["default_icon"].values(),
    ]
    for cs in manifest["content_scripts"]:
        referenced_files.extend(cs.get("js", []))
        referenced_files.extend(cs.get("css", []))

    for rel in sorted(set(referenced_files)):
        full = os.path.join(ROOT, rel)
        assert os.path.isfile(full), f"Missing referenced file: {rel}"
    print(f"   OK: all {len(set(referenced_files))} manifest-referenced files exist")

    # Verify MAIN + ISOLATED content script worlds are properly configured
    worlds = {cs.get("world") for cs in manifest["content_scripts"]}
    assert worlds == {"MAIN", "ISOLATED"}, f"Expected MAIN and ISOLATED worlds, got {worlds}"
    for cs in manifest["content_scripts"]:
        assert cs.get("run_at") == "document_start", "Content scripts must run at document_start"
    print("   OK: MAIN + ISOLATED worlds configured at document_start")

    print("3. Checking JS syntax/delimiter balance & popup DOM bindings...")
    js_files = [
        "src/shared/constants.js",
        "src/background/service-worker.js",
        "src/page/bridge.js",
        "src/page/manifest-parser.js",
        "src/page/hls-engine.js",
        "src/page/player-ui.js",
        "src/popup/popup.js",
    ]
    for rel in js_files:
        check_js_delimiters(os.path.join(ROOT, rel))
        print(f"   OK: {rel}")

    # Cross-check every getElementById(...) in popup.js exists in popup.html
    with open(os.path.join(ROOT, "src/popup/popup.html"), "r", encoding="utf-8") as f:
        popup_html = f.read()
    with open(os.path.join(ROOT, "src/popup/popup.js"), "r", encoding="utf-8") as f:
        popup_js = f.read()

    html_ids = set(re.findall(r'id="([^"]+)"', popup_html))
    js_ids = set(re.findall(r"getElementById\('([^']+)'\)", popup_js))
    missing_ids = js_ids - html_ids
    assert not missing_ids, f"popup.js references missing HTML IDs: {missing_ids}"
    print(f"   OK: all {len(js_ids)} popup.js DOM element bindings match popup.html")

    print("\nALL STATIC & ASSET CHECKS PASSED!")


if __name__ == "__main__":
    verify_extension()
