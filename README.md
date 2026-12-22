# Trusted Dark Mode

A private, lightweight Manifest V3 browser extension for **Google Chrome** and **Microsoft Edge** that converts selected websites to a dark theme when a site does not already provide one — zero telemetry, zero external dependencies, and zero global site permissions.

## Security & Zero-Trust Architecture

The extension is intentionally kept small, plain, and easy to audit line by line:

- **Zero global host permissions (`optional_host_permissions`)** — after installation, the extension has access to **zero** websites. Permission for `http://<domain>/*` or `https://<domain>/*` is requested only when you explicitly enable dark mode for that domain, and toggling it off revokes the permission from the browser.
- **Browser-enforced network block via CSP** — `content_security_policy` (`default-src 'self'; connect-src 'none'; object-src 'none';`) blocks extension pages from making any outbound network requests.
- **Zero dependencies, no bundler, no minification** — readable Vanilla JavaScript, HTML, and CSS with no `npm` packages or third-party scripts.
- **Wildcard origin protection** — if broad site access (containing `*`) is granted through browser settings, `background.js` ignores wildcard patterns during dynamic script registration and flags them inside the permissions audit drawer.
- **Local-only storage** — per-domain settings and UI language preference stay strictly in `chrome.storage.local` on your device.
- **No `innerHTML` usage** — all dynamic popup DOM nodes and translations are written safely with `textContent` and `replaceChildren()`.

## Features

- **Native dark theme auto-detection** — inspects root theme attributes (`data-theme`, `data-bs-theme`, `data-color-mode`, etc.), CSS classes, `<meta name="color-scheme">`, and actual computed background/text luminance sampled across the central viewport (skipping top navigation bands `< 80px` so a dark navbar on a white page does not cause a false positive).
- **Force dark theme override** — ignore auto-detection for any domain if a site is misclassified as already dark.
- **Hybrid conversion engine** (selectable per domain):
  - **Smart (DOM/CSS)** *(default)* — remaps light surfaces into layered dark tones while preserving saturated brand accents/buttons, dims light CSS gradients and bright borders, lifts dark text and small dark inline SVG icons, and leaves images/video/canvas untouched.
  - **Fast filter (Invert)** — applies `invert(0.92) hue-rotate(180deg)` with automatic counter-inversion for media (`img`, `video`, `picture`, `canvas`, `iframe`, `embed`, `object`, and inline `background-image: url(...)`).
- **Per-domain image tuning**:
  - Brightness (`70–130%`)
  - Contrast (`70–130%`)
  - Warmth / Sepia (`0–60%`)
  - One-click reset to defaults (`100% / 100% / 0%`)
- **Bilingual UI (`EN | PL`) & `_locales` support** — the popup interface defaults to **English** and includes a persistent `EN | PL` switcher in the header (stored in `chrome.storage.local`). Manifest metadata is localized via `_locales/en/` (default) and `_locales/pl/`.
- **Live permissions audit drawer** — expands to list every real host permission returned by `chrome.permissions.getAll()`, with one-click revocation per domain.

## Cross-Browser Compatibility (Google Chrome & Microsoft Edge)

- Uses standard Manifest V3 keys only (no Chrome-proprietary manifest fields that trigger warnings in Microsoft Edge).
- Properly guards restricted internal pages and stores for both browsers: `chrome://`, `edge://`, `extension://`, `chrome-extension://`, `about:`, `devtools:`, `view-source:`, Chrome Web Store, and Microsoft Edge Add-ons.
- Completes domain activation and live tab injection via `chrome.permissions.onAdded` in `background.js`, handling cases where Chrome or Edge closes the popup while displaying the native permission prompt.

## Local Installation (`Load unpacked`)

### Google Chrome
1. Clone or download this repository:
   ```bash
   git clone https://github.com/damian5191/trusted-dark-mode.git
   ```
2. Open `chrome://extensions`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `trusted-dark-mode` folder (containing `manifest.json`).
5. Pin **Trusted Dark Mode** to the toolbar.

### Microsoft Edge
1. Clone or download this repository:
   ```bash
   git clone https://github.com/damian5191/trusted-dark-mode.git
   ```
2. Open `edge://extensions`.
3. Enable **Developer mode** (left sidebar toggle).
4. Click **Load unpacked** and select the `trusted-dark-mode` folder.
5. Open the Extensions icon on the Edge toolbar and pin **Trusted Dark Mode**.

## Updating

1. Pull the latest changes inside the cloned folder:
   ```bash
   git pull origin main
   ```
2. Open `chrome://extensions` or `edge://extensions` and click the **Reload** icon on the **Trusted Dark Mode** card.

## Code Audit Map

| File | Lines | Purpose |
| --- | --- | --- |
| `manifest.json` | 38 | MV3 manifest, minimal permissions (`storage`, `scripting`, `activeTab`), `optional_host_permissions`, `default_locale: "en"`, strict CSP (`connect-src 'none'`). |
| `_locales/en/messages.json` | 8 | Default English extension name and description. |
| `_locales/pl/messages.json` | 8 | Polish extension name and description. |
| `background.js` | 612 | Service worker: serialized dynamic `content.js` registration, URL/origin validation (strips `:port`, rejects wildcards), `permissions.onAdded`/`onRemoved` lifecycle, toolbar badge (`ON` / `AUTO`). |
| `content.js` | 995 | Native dark theme auto-detection, hybrid Smart DOM/CSS & CSS Invert engine, loop-safe `MutationObserver`, and full DOM teardown on disable. |
| `popup.html` | 135 | English-default popup markup with `data-i18n` hooks and `EN \| PL` switcher. |
| `popup.css` | 552 | Dark popup styling with zero external fonts or assets. |
| `popup.js` | 607 | Bilingual `en`/`pl` translation engine (persisted via `uiLang`), synchronous `chrome.permissions.request()` gesture handling, controls, and `chrome.permissions.getAll()` audit drawer. |
| `icons/` | 4 PNGs | Extension icons (`16`, `32`, `48`, `128` px). |

## License

[MIT](LICENSE)
