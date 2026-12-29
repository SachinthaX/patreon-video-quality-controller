"""
Generates minimal matte PNG extension icons (16, 32, 48, 128 px)
and runs static, security, hygiene, personal-data-leak, and Chrome MV3 checks.
"""
import json
import math
import os
import re
import struct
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
        raw.append(0)
        raw.extend(pixels[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), level=9))
        + chunk(b"IEND", b"")
    )


def sample_icon_pixel(nx: float, ny: float):
    """Patreon-native monochrome icon: deep charcoal rounded tile with crisp white play mark."""
    cx, cy = abs(nx - 0.5), abs(ny - 0.5)
    half = 0.44
    radius = 0.14
    qx = max(cx - (half - radius), 0.0)
    qy = max(cy - (half - radius), 0.0)
    dist = math.hypot(qx, qy) - radius
    if dist > 0.0:
        return (0, 0, 0, 0)

    if dist > -0.03:
        return (50, 50, 54, 255)
    r, g, b, a = (20, 20, 20, 255)

    ax, ay = 0.37, 0.27
    bx, by = 0.37, 0.73
    px, py = 0.73, 0.50

    def sign(x1, y1, x2, y2, x3, y3):
        return (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3)

    d1 = sign(nx, ny, ax, ay, bx, by)
    d2 = sign(nx, ny, bx, by, px, py)
    d3 = sign(nx, ny, px, py, ax, ay)
    has_neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
    has_pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
    if not (has_neg and has_pos):
        return (255, 255, 255, 255)

    return (r, g, b, a)


def generate_icon(size: int, out_path: str):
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
        if ch == "/" and nxt == "/":
            i += 2
            while i < n and src[i] != "\n":
                i += 1
            continue
        if ch == "/" and nxt == "*":
            i += 2
            while i + 1 < n and not (src[i] == "*" and src[i + 1] == "/"):
                if src[i] == "\n":
                    line += 1
                i += 1
            i += 2
            continue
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


def check_text_hygiene():
    """Verify zero em-dashes, en-dashes, local absolute paths, or JWT tokens in public repo files."""
    text_exts = {".js", ".html", ".css", ".json", ".md", ".py", ".txt", ".yml", ".yaml", ""}
    dash_violations = []
    leak_violations = []
    leak_pattern = re.compile(r"([A-Z]:\\Users\\|/Users/|/home/|eyJhbGciOi)", re.IGNORECASE)

    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in (".git", "__pycache__", "node_modules", "dist")]
        for fn in filenames:
            ext = os.path.splitext(fn)[1].lower()
            if ext not in text_exts:
                continue
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, ROOT)
            try:
                with open(full, "r", encoding="utf-8") as f:
                    for lineno, line in enumerate(f, 1):
                        if "\u2014" in line or "\u2013" in line:
                            dash_violations.append(f"{rel}:{lineno}: {line.strip()[:90]}")
                        if rel != os.path.join("tests", "verify_extension.py") and leak_pattern.search(line):
                            leak_violations.append(f"{rel}:{lineno}: {line.strip()[:90]}")
            except UnicodeDecodeError:
                continue

    assert not dash_violations, "Found em-dash/en-dash characters:\n" + "\n".join(dash_violations)
    assert not leak_violations, "Found local path or token leak:\n" + "\n".join(leak_violations)


def check_security_patterns(js_files):
    for rel in js_files:
        full = os.path.join(ROOT, rel)
        with open(full, "r", encoding="utf-8") as f:
            src = f.read()
        assert ".innerHTML" not in src, f"Security violation: .innerHTML used in {rel}"
        assert ".outerHTML" not in src, f"Security violation: .outerHTML used in {rel}"
        assert "insertAdjacentHTML(" not in src, f"Security violation: insertAdjacentHTML() used in {rel}"
        assert "document.write(" not in src, f"Security violation: document.write() used in {rel}"
        assert "eval(" not in src, f"Security violation: eval() used in {rel}"
        assert "new Function(" not in src, f"Security violation: new Function() used in {rel}"
        if "postMessage(" in src:
            assert ", '*'" not in src and ', "*"' not in src, f"Security violation: wildcard postMessage('*', ...) in {rel}"


def check_dom_bindings(html_rel, js_rel):
    with open(os.path.join(ROOT, html_rel), "r", encoding="utf-8") as f:
        html = f.read()
    with open(os.path.join(ROOT, js_rel), "r", encoding="utf-8") as f:
        js = f.read()

    html_ids = set(re.findall(r'id="([^"]+)"', html))
    js_ids = set(re.findall(r"getElementById\('([^']+)'\)", js))
    missing = js_ids - html_ids
    assert not missing, f"{js_rel} references missing IDs in {html_rel}: {missing}"
    return len(js_ids)


def verify_extension():
    print("1. Generating & verifying monochrome Patreon-style PNG icons...")
    for size in (16, 32, 48, 128):
        out = os.path.join(ICONS_DIR, f"icon{size}.png")
        generate_icon(size, out)
        verify_png(out, size)
        print(f"   OK: icons/icon{size}.png ({size}x{size})")

    print("2. Validating manifest.json, CSP, options_ui & public repo docs...")
    manifest_path = os.path.join(ROOT, "manifest.json")
    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest = json.load(f)

    assert manifest["manifest_version"] == 3, "Must be MV3"
    assert int(manifest.get("minimum_chrome_version", "0")) >= 111, "minimum_chrome_version must be >= 111"
    assert manifest.get("content_security_policy", {}).get("extension_pages"), "Missing strict MV3 CSP"
    assert manifest.get("options_ui", {}).get("page") == "src/options/options.html", "Missing options_ui page"
    assert manifest.get("options_ui", {}).get("open_in_tab") is True, "options_ui.open_in_tab must be true"

    referenced_files = [
        manifest["background"]["service_worker"],
        manifest["action"]["default_popup"],
        manifest["options_ui"]["page"],
        *manifest["icons"].values(),
        *manifest["action"]["default_icon"].values(),
        "LICENSE",
        "PRIVACY.md",
        "CONTRIBUTING.md",
        "README.md",
    ]
    for cs in manifest["content_scripts"]:
        referenced_files.extend(cs.get("js", []))
        referenced_files.extend(cs.get("css", []))

    for rel in sorted(set(referenced_files)):
        full = os.path.join(ROOT, rel)
        assert os.path.isfile(full), f"Missing required file: {rel}"
    print(f"   OK: all {len(set(referenced_files))} manifest & public repo files exist")

    worlds = {cs.get("world") for cs in manifest["content_scripts"]}
    assert worlds == {"MAIN", "ISOLATED"}, f"Expected MAIN and ISOLATED worlds, got {worlds}"
    seen_cs_files = set()
    for cs in manifest["content_scripts"]:
        assert cs.get("run_at") == "document_start", "Content scripts must run at document_start"
        for js_path in cs.get("js", []):
            assert js_path not in seen_cs_files, f"Duplicate content_script file across worlds (Chrome deduplicates): {js_path}"
            seen_cs_files.add(js_path)
    print("   OK: MAIN + ISOLATED worlds configured at document_start (zero duplicated script paths)")

    print("3. Checking JS delimiter balance, security patterns & DOM bindings...")
    js_files = [
        "src/shared/constants.js",
        "src/background/service-worker.js",
        "src/page/bridge.js",
        "src/page/manifest-parser.js",
        "src/page/hls-capture.js",
        "src/page/hls-engine.js",
        "src/page/player-ui.js",
        "src/popup/popup.js",
        "src/options/options.js",
        "tests/unit_tests.js",
    ]
    for rel in js_files:
        check_js_delimiters(os.path.join(ROOT, rel))
        print(f"   OK: {rel}")

    check_security_patterns(js_files)
    print("   OK: zero innerHTML, zero eval(), zero wildcard postMessage('*')")

    popup_count = check_dom_bindings("src/popup/popup.html", "src/popup/popup.js")
    options_count = check_dom_bindings("src/options/options.html", "src/options/options.js")
    print(f"   OK: popup ({popup_count} IDs) & options ({options_count} IDs) DOM bindings verified")

    print("4. Checking zero em-dashes, en-dashes, and zero personal path/token leaks...")
    check_text_hygiene()
    print("   OK: clean public repository hygiene verified")

    print("\nALL STATIC, SECURITY, PUBLIC-RELEASE & HYGIENE CHECKS PASSED!")


if __name__ == "__main__":
    verify_extension()
