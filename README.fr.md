# ProntoFix

🌐 [English](README.md) · [Español](README.es.md) · [Deutsch](README.de.md) · **Français** · [Italiano](README.it.md)

Application d'assistance à distance multiplateforme avec identité cryptographique, signalisation authentifiée et flux **WebRTC P2P** chiffré.

Développée par [makotech.ch](https://makotech.ch)

---

## Captures d'écran

| Connexion distante & deep-link TicketsFix | Carnet de contacts local |
| --- | --- |
| ![ProntoFix Accueil](docs/screenshots/home.png) | ![ProntoFix Contacts](docs/screenshots/contacts.png) |

---

## Fonctionnalités principales

- **Partage d'écran WebRTC P2P :** diffusion écran/fenêtre en temps réel avec sélection explicite de la source et validation manuelle par l'Hôte (*Accepter et partager / Refuser*).
- **Deep-link natif TicketsFix (`prontofix://`) :** connexion en 1 clic depuis **TicketsFix** (`prontofix://connect/<ID>?ticket=<REF>`) avec ID distant pré-rempli et badge du ticket lié.
- **Identité cryptographique permanente (ECDSA P-256) :** chaque appareil conserve son ID à 9 chiffres vérifié par *challenge-response* contre l'usurpation.
  - Sur **Electron (bureau) :** clé privée chiffrée par le coffre du système (`safeStorage` Windows/macOS/Linux).
  - Dans le **navigateur :** `CryptoKey` non exportable dans IndexedDB.
- **Double mot de passe optionnel :** PIN temporaire par session + PIN permanent optionnel haché (`scrypt`).
- **Carnet de contacts local :** onglets **Tous**, **Favoris**, **Récents** et **Corbeille**, détection automatique de l'OS (**Windows**, **Linux**, **macOS**, **Android**), hostname, notes, étiquettes colorées, statut en ligne, connexion en 1 clic et **Export / Import JSON** (sans jamais exporter de mots de passe).
- **Chat et transfert de fichiers P2P réels :** messagerie texte et envoi de fichiers par blocs (jusqu'à 50 Mo) directement via le **WebRTC DataChannel**.
- **Interface multilingue :** **Español**, **English**, **Deutsch** et **Italiano** (détection auto + sélecteur dans Préférences).
- **Préférences persistantes :** langue, qualité vidéo (`60 / 30 / 15 FPS`), audio système, gestion du PIN permanent et régénération d'ID.

---

## État actuel et feuille de route

- **Implémenté et testé :** signalisation sécurisée, identité ECDSA, partage d'écran WebRTC, approbation Hôte, **contrôle natif souris & clavier** (Linux Wayland via `xdg-desktop-portal`, Linux X11 via `XTest`, Windows via `SendInput`), chat & fichiers DataChannel, carnet d'adresses, deep-link `prontofix://` et builds bureau (`.AppImage`, `.tar.gz`, Windows).
- **À venir :** serveur central auto-hébergé + TURN/Relay pour connexions Internet (WAN) automatiques ; signature de code et mise à jour automatique.

---

## Sécurité intégrée

- **Serveur (`server/index.js`) :** en-têtes HTTP stricts (`CSP`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `HSTS` avec TLS), restriction CORS/WebSocket à `localhost`/LAN/`ALLOWED_ORIGINS`, anti-usurpation d'ID, rate-limiting par IP et salon + file `scrypt` bornée, autorisation stricte des pairs (max. 1 viewer actif) et démarrage *fail-closed*.
- **Electron (`electron/main.js`) :** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `<webview>` bloqué, navigation confinée à l'origine locale, liens externes limités à `makotech.ch`, verrou d'instance unique.

---

## Installation et utilisation

**Prérequis :** **Node.js** 20+, **npm** ; sous Linux (Wayland/PipeWire) `xdg-desktop-portal` + trousseau (`kwallet`/`gnome-keyring`).

```bash
npm install
npm --prefix client install
npm run electron:dev
```

| Commande | Description |
|---|---|
| `npm start` | Démarre le serveur Express/Socket.io (`client/dist`) |
| `npm run dev` | Serveur + Vite HMR (`http://localhost:5173`) en parallèle |
| `npm run build:client` | Compile le frontend React dans `client/dist` |
| `npm run electron:dev` | Compile le client et lance l'app Electron |
| `npm run build:win` | Génère l'installeur NSIS et la version portable dans `release/` |
| `npm run build:linux` | Génère l'archive `.tar.gz` Linux dans `release/` |
| `npm test` | Exécute la suite de tests sécurité serveur & contacts |

### Variables d'environnement (LAN / WAN)

| Variable | Par défaut | Description |
|---|---|---|
| `HOST` | `127.0.0.1` | Interface d'écoute (`0.0.0.0` pour le LAN) |
| `PORT` | `3000` | Port HTTP/HTTPS |
| `TLS_CERT_PATH` / `TLS_KEY_PATH` | *(vide)* | Certificat et clé privée TLS pour HTTPS/WSS |
| `ALLOWED_ORIGINS` | *(vide)* | Liste d'origines WAN autorisées (séparées par des virgules) |
| `PRONTOFIX_DATA_DIR` | `~/.prontofix` | Répertoire de stockage de `identities.json` |

> **Android :** dépôt dédié sur [**Mako-hub/ProntoFix_android**](https://github.com/Mako-hub/ProntoFix_android) (APK dans [Releases](https://github.com/Mako-hub/ProntoFix_android/releases)).

---

## Auteur

[https://makotech.ch](https://makotech.ch)
