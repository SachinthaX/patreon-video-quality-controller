# Contributing

Contributions, bug reports, and suggestions are welcome.

## Local Development

1. Clone the repository:

   ```bash
   git clone https://github.com/SachinthaX/patreon-video-quality-controller.git
   ```

2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the cloned folder.
3. After editing any file, click **Reload** on the extension card in `chrome://extensions` and refresh your Patreon tab.

## Verification & Packaging

Before opening a pull request, run the verification and unit test suites:

```bash
python tests/verify_extension.py
node tests/unit_tests.js
```

To build a clean release `.zip` (runtime files only):

```bash
python scripts/package_release.py
```

## Coding Standards

- Manifest V3 with zero build step (plain modern JavaScript, CSS, and HTML).
- Zero `.innerHTML`, `eval()`, or wildcard `postMessage(..., '*')` usage.
- Keep permissions minimal (`storage`, `activeTab`, `patreon.com` only).
- Use `-` instead of em-dashes in code, docs, and UI text.
