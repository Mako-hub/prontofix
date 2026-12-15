# ProntoFix

🌐 **English** · [Español](README.es.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Italiano](README.it.md)

Cross-platform remote desktop assistance application with cryptographic identity, authenticated signaling, and encrypted **WebRTC P2P** streaming.

Developed by [makotech.ch](https://makotech.ch)

---

## Screenshots

| Remote connection & TicketsFix deep-link | Local Address Book |
| --- | --- |
| ![ProntoFix Home](docs/screenshots/home.png) | ![ProntoFix Contacts](docs/screenshots/contacts.png) |

---

## Key features

- **WebRTC P2P screen sharing:** real-time screen/window streaming with explicit source selection and manual Host approval (*Accept & share / Reject*) before any transmission starts.
- **Native TicketsFix deep-link (`prontofix://`):** supports 1-click remote connection from **TicketsFix** (`prontofix://connect/<ID>?ticket=<REF>`), prefilling the remote ID and showing the linked ticket badge directly in the UI.
- **Permanent cryptographic identity (ECDSA P-256):** every device keeps a permanent 9-digit ID verified via *challenge-response* to prevent ID spoofing.
  - On **Electron (desktop):** private key encrypted via OS secure storage (`safeStorage` on Windows/macOS/Linux with system keyring).
  - In **browser:** non-extractable `CryptoKey` stored in IndexedDB.
- **Optional dual password:** temporary per-session PIN + optional permanent PIN stored as an `scrypt` hash for frequent access.
- **Local Address Book:**
  - **All**, **Favorites**, **Recent**, and **Recycle Bin** tabs (with restore and empty).
  - Automatic **Operating System** badge (**Windows**, **Linux**, **macOS**, **Android**).
  - **Device / Hostname**, **notes**, **color-coded tags**, and multi-tag filtering.
  - Online status indicator and 1-click connect.
  - **JSON Export / Import** (v2 with metadata; never stores or exports passwords).
- **Real P2P chat & file transfer:** text messaging and chunked file transfers (up to 50 MB) directly over the session's **WebRTC DataChannel**.
- **Automatic & manual multilingual UI:** **Español**, **English**, **Deutsch**, and **Italiano** (system auto-detection + persistent selector in Preferences).
- **Persistent preferences:** language, video quality (`60 / 30 / 15 FPS`), system audio, permanent PIN management, and device ID regeneration.

---

## Current status & roadmap

- **Implemented and tested:** authenticated signaling, ECDSA identity, WebRTC screen sharing, Host approval, **native remote mouse & keyboard control** (Linux Wayland via `xdg-desktop-portal`, Linux X11 via `XTest`, Windows via `SendInput`), DataChannel chat and file transfer, full address book, `prontofix://` deep-link handler, and desktop packaging (`.AppImage`, `.tar.gz`, Windows).
- **Upcoming roadmap:**
  - Self-hosted central signaling + TURN/Relay server for zero-config Internet (WAN) connections.
  - Code-signed executables and automatic updater.

---

## Built-in security

- **Server (`server/index.js`):**
  - Strict HTTP headers (`CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `HSTS` with TLS).
  - CORS/WebSocket origin restrictions to `localhost`, private LAN ranges, and `ALLOWED_ORIGINS`.
  - Ephemeral and permanent ID anti-spoofing protection.
  - Independent per-IP and per-room rate limiting + bounded async `scrypt` queue against brute-force and DoS.
  - Strict authorization of `offer`, `answer`, and `ice-candidate` exclusively between peers in the same session (max 1 active viewer).
  - *Fail-closed* startup: refuses to start if the port is already bound rather than attaching to an unknown service.
- **Electron (`electron/main.js`):**
  - `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`.
  - Blocks `<webview>` and any navigation outside the exact local origin.
  - External links restricted to trusted HTTPS domains (`makotech.ch`).
  - Single-instance lock (`requestSingleInstanceLock`).

---

## Requirements

- **Node.js** 20+ and **npm**
- **Linux (Wayland/PipeWire):** `xdg-desktop-portal` installed plus a desktop keyring (`kwallet` / `gnome-keyring`) to store the permanent ID encrypted via `safeStorage`.

---

## Installation & usage

```bash
# 1. Install root and client dependencies
npm install
npm --prefix client install

# 2. Run on desktop (Electron)
npm run electron:dev
```

When the desktop app starts, the local server listens on **`http://localhost:3000`** (loopback only by default). You can open `http://localhost:3000` in a browser on the same machine to test a Host ↔ Viewer session.

### Available commands

| Command | Description |
|---|---|
| `npm start` | Starts the Express/Socket.io server (serves `client/dist`) |
| `npm run dev` | Runs server + Vite HMR (`http://localhost:5173`) in parallel |
| `npm run build:client` | Builds the React frontend into `client/dist` |
| `npm run electron:dev` | Builds the client and launches the Electron desktop app |
| `npm run build:win` | Builds NSIS installer and portable executable in `release/` |
| `npm run build:linux` | Builds Linux `.tar.gz` package in `release/` |
| `npm test` | Runs automated server security and contacts tests |

---

## Environment variables (LAN / WAN)

| Variable | Default | Description |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind interface. Use `0.0.0.0` to accept LAN connections |
| `PORT` | `3000` | Server HTTP/HTTPS port |
| `TLS_CERT_PATH` | *(empty)* | Path to TLS certificate to enable HTTPS/WSS |
| `TLS_KEY_PATH` | *(empty)* | Path to TLS private key (required with `TLS_CERT_PATH`) |
| `ALLOWED_ORIGINS` | *(empty)* | Comma-separated allowed origins for WAN (e.g. `https://prontofix.makotech.ch`) |
| `PRONTOFIX_DATA_DIR` | `~/.prontofix` | Directory where `identities.json` is stored |

### Quick LAN test (Linux / macOS)

```bash
HOST=0.0.0.0 npm start
```

> **Note on LAN/WAN screen capture:** browsers only expose `navigator.mediaDevices.getDisplayMedia()` in secure contexts (`localhost` or `HTTPS`). Sharing a screen across LAN or WAN requires TLS (`TLS_CERT_PATH` & `TLS_KEY_PATH`) or an HTTPS/WSS reverse proxy.

---

## Project structure

```text
ProntoFix/
├── server/
│   └── index.js                 # Express + Socket.io server, ECDSA auth & signaling
├── electron/
│   ├── main.js                  # Electron main process, native capture, deep-link & permissions
│   ├── preload.cjs              # Minimal isolated IPC bridge
│   └── identity-store.js        # Encrypted identity storage via safeStorage
├── client/
│   ├── src/
│   │   ├── App.jsx              # Main UI, Preferences, TicketsFix chip & About
│   │   ├── useRemoteSession.js  # WebRTC lifecycle, ICE, DataChannel (chat & files)
│   │   ├── ContactsModal.jsx    # Contacts, Favorites, Recent & Recycle Bin
│   │   ├── contacts.js          # Local storage, sanitization & JSON import/export
│   │   ├── identity.js          # ECDSA P-256 identity (Electron IPC / IndexedDB)
│   │   └── translations.js      # ES, EN, DE, IT translations
│   └── tests/
│       └── contacts.test.mjs    # Contacts unit tests
└── tests/
    ├── server-security.test.js  # Server security & concurrency tests
    └── electron-identity-smoke.cjs
```

---

## Platform notes

- **Windows:** builds `ProntoFix Setup 1.0.0.exe` (installer) and `ProntoFix 1.0.0.exe` (portable) in `release/`.
- **Linux:** capture loopback audio is automatically disabled on Linux to avoid screen-capture failures; X11 shows the screen/window picker and Wayland uses the system PipeWire portal.
- **Android:** dedicated repository at [**Mako-hub/ProntoFix_android**](https://github.com/Mako-hub/ProntoFix_android) (direct APK download under [Releases](https://github.com/Mako-hub/ProntoFix_android/releases)).

---

## Author

[https://makotech.ch](https://makotech.ch)
