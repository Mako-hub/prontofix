# ProntoFix

🌐 [English](README.md) · [Español](README.es.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · **Italiano**

Applicazione multipiattaforma di assistenza remota desktop con identità crittografica, segnalazione autenticata e streaming **WebRTC P2P** cifrato.

Sviluppata da [makotech.ch](https://makotech.ch)

---

## Schermate

| Connessione remota e deep-link TicketsFix | Rubrica contatti locale |
| --- | --- |
| ![ProntoFix Home](docs/screenshots/home.png) | ![ProntoFix Contatti](docs/screenshots/contacts.png) |

---

## Funzionalità principali

- **Condivisione schermo WebRTC P2P:** streaming schermo/finestra in tempo reale con selezione esplicita della sorgente e approvazione manuale dell'Host (*Accetta e condividi / Rifiuta*) prima di trasmettere.
- **Deep-link nativo con TicketsFix (`prontofix://`):** connessione in 1 clic da **TicketsFix** (`prontofix://connect/<ID>?ticket=<REF>`) con ID remoto precompilato e chip del ticket collegato.
- **Identità crittografica permanente (ECDSA P-256):** ogni dispositivo mantiene il proprio codice permanente a 9 cifre verificato tramite *challenge-response* contro lo spoofing.
  - Su **Electron (desktop):** chiave privata cifrata nello storage sicuro del sistema (`safeStorage` su Windows/macOS/Linux con keyring).
  - Su **browser:** `CryptoKey` non esportabile in IndexedDB.
- **Doppia password opzionale:** PIN temporaneo di sessione + PIN permanente opzionale salvato come hash `scrypt`.
- **Rubrica contatti locale:** schede **Tutti**, **Preferiti**, **Recenti** e **Cestino**, badge automatico del **Sistema Operativo** (**Windows**, **Linux**, **macOS**, **Android**), hostname, note, etichette colorate, stato online, connessione in 1 clic ed **Esporta / Importa JSON** (senza mai memorizzare o esportare password).
- **Chat e trasferimento file P2P reali:** messaggistica di testo e invio file a blocchi (fino a 50 MB) direttamente su **WebRTC DataChannel**.
- **Interfaccia multilingua:** **Italiano**, **English**, **Español** e **Deutsch** (rilevamento automatico + selettore nelle Preferenze).
- **Preferenze persistenti:** lingua, qualità video (`60 / 30 / 15 FPS`), audio di sistema, gestione PIN permanente e rigenerazione ID.

---

## Stato attuale e roadmap

- **Implementato e testato:** segnalazione sicura, identità ECDSA, condivisione schermo WebRTC, approvazione Host, **controllo remoto nativo di mouse e tastiera** (Linux Wayland via `xdg-desktop-portal`, Linux X11 via `XTest`, Windows via `SendInput`), chat e file via DataChannel, rubrica contatti, deep-link `prontofix://` e build desktop (`.AppImage`, `.tar.gz`, Windows).
- **Prossimi passi:** server centrale self-hosted + TURN/Relay per connessioni automatiche via Internet (WAN); firma digitale degli eseguibili e auto-updater.

---

## Sicurezza integrata

- **Server (`server/index.js`):** header HTTP rigorosi (`CSP`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `HSTS` con TLS), restrizione CORS/WebSocket a `localhost`/LAN/`ALLOWED_ORIGINS`, anti-spoofing ID, rate-limiting per IP e stanza + coda `scrypt` limitata, autorizzazione rigorosa tra peer (max 1 viewer attivo) e avvio *fail-closed*.
- **Electron (`electron/main.js`):** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `<webview>` bloccato, navigazione limitata all'origine locale, link esterni consentiti solo verso `makotech.ch`, istanza singola (`requestSingleInstanceLock`).

---

## Installazione e uso

**Requisiti:** **Node.js** 20+, **npm**; su Linux (Wayland/PipeWire) `xdg-desktop-portal` + keyring (`kwallet`/`gnome-keyring`).

```bash
npm install
npm --prefix client install
npm run electron:dev
```

| Comando | Descrizione |
|---|---|
| `npm start` | Avvia il server Express/Socket.io (`client/dist`) |
| `npm run dev` | Server + Vite HMR (`http://localhost:5173`) in parallelo |
| `npm run build:client` | Compila il frontend React in `client/dist` |
| `npm run electron:dev` | Compila il client e avvia l'app desktop Electron |
| `npm run build:win` | Genera installer NSIS ed eseguibile portable in `release/` |
| `npm run build:linux` | Genera pacchetto `.tar.gz` Linux in `release/` |
| `npm test` | Esegue i test automatici di sicurezza server e contatti |

### Variabili d'ambiente (LAN / WAN)

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `HOST` | `127.0.0.1` | Interfaccia di ascolto (`0.0.0.0` per la LAN) |
| `PORT` | `3000` | Porta HTTP/HTTPS |
| `TLS_CERT_PATH` / `TLS_KEY_PATH` | *(vuoto)* | Certificato e chiave privata TLS per HTTPS/WSS |
| `ALLOWED_ORIGINS` | *(vuoto)* | Origini WAN consentite separate da virgola |
| `PRONTOFIX_DATA_DIR` | `~/.prontofix` | Cartella di salvataggio per `identities.json` |

> **Android:** repository dedicato su [**Mako-hub/ProntoFix_android**](https://github.com/Mako-hub/ProntoFix_android) (download diretto APK in [Releases](https://github.com/Mako-hub/ProntoFix_android/releases)).

---

## Autore

[https://makotech.ch](https://makotech.ch)
