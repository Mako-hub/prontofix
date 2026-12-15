# ProntoFix

🌐 [English](README.md) · [Español](README.es.md) · **Deutsch** · [Français](README.fr.md) · [Italiano](README.it.md)

Plattformübergreifende Fernwartungs-App mit kryptografischer Identität, authentifizierter Signalisierung und verschlüsselter **WebRTC-P2P**-Übertragung.

Entwickelt von [makotech.ch](https://makotech.ch)

---

## Screenshots

| Fernverbindung & TicketsFix-Deep-Link | Lokales Adressbuch |
| --- | --- |
| ![ProntoFix Start](docs/screenshots/home.png) | ![ProntoFix Kontakte](docs/screenshots/contacts.png) |

---

## Hauptfunktionen

- **WebRTC-P2P-Bildschirmfreigabe:** Echtzeit-Übertragung von Bildschirm/Fenster mit expliziter Quellenauswahl und manueller Host-Freigabe (*Akzeptieren & teilen / Ablehnen*) vor dem Start.
- **Nativer TicketsFix-Deep-Link (`prontofix://`):** 1-Klick-Verbindung direkt aus **TicketsFix** (`prontofix://connect/<ID>?ticket=<REF>`) mit vorausgefüllter Remote-ID und Ticket-Chip in der Oberfläche.
- **Permanente kryptografische Identität (ECDSA P-256):** jedes Gerät behält seine 9-stellige ID, abgesichert per *Challenge-Response* gegen ID-Spoofing.
  - Unter **Electron (Desktop):** privater Schlüssel verschlüsselt über den OS-Schlüsselspeicher (`safeStorage` unter Windows/macOS/Linux mit Keyring).
  - Im **Browser:** nicht exportierbarer `CryptoKey` in IndexedDB.
- **Optionales Doppel-Passwort:** temporäre Sitzungs-PIN + optionale permanente PIN (`scrypt`-Hash) für wiederkehrende Zugriffe.
- **Lokales Adressbuch:**
  - Tabs **Alle**, **Favoriten**, **Zuletzt** und **Papierkorb** (inkl. Wiederherstellen und Leeren).
  - Automatische **Betriebssystem**-Erkennung (**Windows**, **Linux**, **macOS**, **Android**).
  - **Gerät / Hostname**, **Notizen**, **farbcodierte Tags** und Multi-Tag-Filter.
  - Online-Statusanzeige und 1-Klick-Verbindung.
  - **JSON-Export / -Import** (v2 mit Metadaten; speichert und exportiert niemals Passwörter).
- **Echter P2P-Chat & Dateitransfer:** Textnachrichten und Dateiversand in Blöcken (bis 50 MB) direkt über den **WebRTC DataChannel**.
- **Mehrsprachig (automatisch & manuell):** **Deutsch**, **English**, **Español** und **Italiano**.
- **Persistente Einstellungen:** Sprache, Bildqualität (`60 / 30 / 15 FPS`), Systemaudio, permanente PIN und ID-Neuerzeugung.

---

## Aktueller Stand & Roadmap

- **Implementiert & getestet:** sichere Signalisierung, ECDSA-Identität, WebRTC-Screen-Sharing, Host-Bestätigung, **native Maus- und Tastatursteuerung** (Linux Wayland via `xdg-desktop-portal`, Linux X11 via `XTest`, Windows via `SendInput`), Chat & Dateien via DataChannel, Adressbuch, `prontofix://`-Deep-Link und Desktop-Builds (`.AppImage`, `.tar.gz`, Windows).
- **Geplant:**
  - Selbst gehosteter zentraler Signalisierungs- + TURN/Relay-Server für automatische Internet-(WAN)-Verbindungen.
  - Code-signierte Installer und Auto-Updater.

---

## Integrierte Sicherheit

- **Server (`server/index.js`):** strikte HTTP-Header (`CSP`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `HSTS` bei TLS), CORS/WebSocket-Beschränkung auf `localhost`/LAN/`ALLOWED_ORIGINS`, Anti-Spoofing, Rate-Limiting pro IP und Raum, begrenzte asynchrone `scrypt`-Queue, strikte Peer-Autorisierung (max. 1 aktiver Viewer) und *Fail-Closed*-Start bei belegtem Port.
- **Electron (`electron/main.js`):** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `<webview>` blockiert, Navigation auf lokalen Ursprung begrenzt, externe Links nur für vertrauenswürdige HTTPS-Domains (`makotech.ch`), Single-Instance-Lock.

---

## Installation & Nutzung

**Voraussetzungen:** **Node.js** 20+, **npm**; unter Linux (Wayland/PipeWire) `xdg-desktop-portal` + Keyring (`kwallet`/`gnome-keyring`).

```bash
npm install
npm --prefix client install
npm run electron:dev
```

| Befehl | Beschreibung |
|---|---|
| `npm start` | Startet den Express/Socket.io-Server (`client/dist`) |
| `npm run dev` | Server + Vite HMR (`http://localhost:5173`) parallel |
| `npm run build:client` | Baut das React-Frontend in `client/dist` |
| `npm run electron:dev` | Baut den Client und startet die Electron-App |
| `npm run build:win` | Erzeugt Windows-Installer (NSIS) und Portable in `release/` |
| `npm run build:linux` | Erzeugt Linux-`.tar.gz` in `release/` |
| `npm test` | Führt die automatisierte Sicherheits- und Kontakt-Testsuite aus |

### Umgebungsvariablen (LAN / WAN)

| Variable | Standard | Beschreibung |
|---|---|---|
| `HOST` | `127.0.0.1` | Listen-Interface (`0.0.0.0` für LAN) |
| `PORT` | `3000` | HTTP/HTTPS-Port |
| `TLS_CERT_PATH` / `TLS_KEY_PATH` | *(leer)* | TLS-Zertifikat und privater Schlüssel für HTTPS/WSS |
| `ALLOWED_ORIGINS` | *(leer)* | Kommagetrennte erlaubte WAN-Origins |
| `PRONTOFIX_DATA_DIR` | `~/.prontofix` | Speicherort für `identities.json` |

> **Android:** eigenes Repository unter [**Mako-hub/ProntoFix_android**](https://github.com/Mako-hub/ProntoFix_android) (APK-Download unter [Releases](https://github.com/Mako-hub/ProntoFix_android/releases)).

---

## Autor

[https://makotech.ch](https://makotech.ch)
