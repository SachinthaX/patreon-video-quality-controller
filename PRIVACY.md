# Privacy Policy

**Patreon Video Quality Controller** is designed to run 100% locally in your browser.

## Data Collection
- We do **not** collect, store, transmit, or sell any personal data, browsing history, Patreon account details, or viewing analytics.
- The extension makes **zero** network requests to any external server.

## Permissions Explained
- **`*://*.patreon.com/*` (Host permission):** Required solely to detect Patreon native video streams, attach the in-player quality menu, and adjust HLS quality levels while you watch.
- **`storage`:** Stores your quality preferences (such as `Max Cap 480p` or `Hard Lock`) locally via Chrome's built-in `chrome.storage.sync` and ephemeral tab status in `chrome.storage.session`.
- **`activeTab`:** Allows the toolbar popup to display the active Patreon tab's current video resolution and bandwidth savings when you click the extension icon.

## Open Source
All source code is publicly auditable at:
https://github.com/SachinthaX/patreon-video-quality-controller
