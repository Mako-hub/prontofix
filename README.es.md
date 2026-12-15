# ProntoFix

🌐 [English](README.md) · **Español** · [Deutsch](README.de.md) · [Français](README.fr.md) · [Italiano](README.it.md)

Aplicación de asistencia remota de escritorio multiplataforma con identidad propia, señalización autenticada y transmisión **WebRTC P2P** cifrada.

Desarrollada por [makotech.ch](https://makotech.ch)

---

## Capturas

| Conexión remota y deep-link TicketsFix | Libreta de Contactos local |
| --- | --- |
| ![ProntoFix Inicio](docs/screenshots/home.png) | ![ProntoFix Contactos](docs/screenshots/contacts.png) |

---

## Características principales

- **Compartir pantalla WebRTC P2P:** transmisión de pantalla/ventana en tiempo real con selección explícita de fuente y autorización manual del Host (*Aceptar y compartir / Rechazar*) antes de transmitir.
- **Deep-link nativo con TicketsFix (`prontofix://`):** soporta conexión en 1 clic desde **TicketsFix** (`prontofix://connect/<ID>?ticket=<REF>`), precargando el ID remoto y mostrando el chip del ticket vinculado en pantalla.
- **Identidad permanente criptográfica (ECDSA P-256):** cada equipo conserva su código permanente de 9 dígitos verificado mediante desafío *challenge-response* para evitar suplantación de IDs.
  - En **Electron (escritorio):** la clave privada se cifra con el almacenamiento seguro del sistema operativo (`safeStorage` en Windows/macOS/Linux con keyring).
  - En **navegador:** utiliza `CryptoKey` no exportable en IndexedDB.
- **Doble contraseña opcional:** PIN temporal por sesión + PIN permanente opcional persistido en hash (`scrypt`) para accesos frecuentes.
- **Libreta de Contactos local:**
  - Pestañas **Todos**, **Favoritos**, **Recientes** y **Papelera** (*Recycle Bin* con restauración y vaciado).
  - Detección y etiqueta visual de **Sistema Operativo** (**Windows**, **Linux**, **macOS**, **Android**).
  - Campo de **Equipo / Hostname**, **notas**, **etiquetas con puntos de color** y filtro multi-etiqueta.
  - Indicador de estado en línea y conexión en 1 clic.
  - **Exportar / Importar JSON** (v2 con metadatos; nunca almacena ni exporta contraseñas).
- **Chat y transferencia de archivos P2P reales:** comunicación de texto y envío de archivos por bloques (hasta 50 MB) directamente sobre el **WebRTC DataChannel** de la sesión.
- **Multilingüe automático y manual:** **Español**, **English**, **Deutsch** e **Italiano** (detección automática del sistema y selector persistente en Preferencias).
- **Preferencias persistentes:** idioma, calidad de imagen (`60 / 30 / 15 FPS`), audio del sistema, gestión de PIN permanente y regeneración de ID del equipo.

---

## Estado actual y hoja de ruta

- **Implementado y probado:** señalización segura, identidad ECDSA, compartir pantalla WebRTC, aprobación del Host, **control remoto nativo de mouse y teclado** (Linux Wayland vía `xdg-desktop-portal`, Linux X11 vía `XTest` y Windows vía `SendInput`), chat y archivos por DataChannel, libreta de contactos completa, deep-link `prontofix://` y compilación de escritorio (`.AppImage`, `.tar.gz`, Windows).
- **Hoja de ruta pendiente:**
  - Servidor central autoalojado + TURN/Relay para conexiones automáticas por Internet (WAN) sin configuración manual.
  - Firma digital de ejecutables y actualizador automático.

---

## Seguridad integrada

- **Servidor (`server/index.js`):**
  - Cabeceras HTTP estrictas (`CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` y `HSTS` con TLS).
  - Restricción de orígenes CORS/WebSocket a `localhost`, redes LAN privadas y lista `ALLOWED_ORIGINS`.
  - Protección contra suplantación de IDs efímeros y permanentes.
  - Rate-limiting independiente por IP y por sala + cola limitada de `scrypt` asíncrono contra ataques de fuerza bruta y DoS.
  - Autorización estricta de `offer`, `answer` e `ice-candidate` únicamente entre pares pertenecientes a la misma sesión (máximo 1 viewer activo).
  - Arranque *fail-closed*: si el puerto está ocupado, rechaza el inicio en lugar de conectarse a un servicio ajeno.
- **Electron (`electron/main.js`):**
  - `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`.
  - Bloqueo de `<webview>` y navegaciones fuera del origen local exacto.
  - Apertura externa permitida solo para enlaces HTTPS de confianza (`makotech.ch`).
  - Instancia única (`requestSingleInstanceLock`).

---

## Requisitos

- **Node.js** 20+ y **npm**
- **Linux (Wayland/PipeWire):** `xdg-desktop-portal` instalado y un keyring del entorno (`kwallet` / `gnome-keyring`) si se desea almacenar el ID permanente cifrado con `safeStorage`.

---

## Instalación y uso

```bash
# 1. Instalar dependencias raíz y del cliente
npm install
npm --prefix client install

# 2. Probar en escritorio (Electron)
npm run electron:dev
```

Al iniciar la aplicación de escritorio, el servidor local queda escuchando en **`http://localhost:3000`** (solo loopback por defecto). Puedes abrir `http://localhost:3000` en un navegador en la misma PC para probar una sesión Host ↔ Viewer.

### Otros comandos disponibles

| Comando | Descripción |
|---|---|
| `npm start` | Inicia el servidor Express/Socket.io (sirve `client/dist`) |
| `npm run dev` | Ejecuta servidor + Vite HMR (`http://localhost:5173`) en paralelo |
| `npm run build:client` | Compila el frontend React en `client/dist` |
| `npm run electron:dev` | Compila el cliente y abre la app de escritorio Electron |
| `npm run build:win` | Genera instalador NSIS y ejecutable portable en `release/` |
| `npm run build:linux` | Genera paquete `.tar.gz` de Linux en `release/` |
| `npm test` | Ejecuta la suite automatizada de seguridad del servidor y contactos |

---

## Configuración por variables de entorno (LAN / WAN)

| Variable | Por defecto | Descripción |
|---|---|---|
| `HOST` | `127.0.0.1` | Interfaz de escucha. Usa `0.0.0.0` para aceptar conexiones en LAN |
| `PORT` | `3000` | Puerto HTTP/HTTPS del servidor |
| `TLS_CERT_PATH` | *(vacío)* | Ruta al certificado TLS para habilitar HTTPS/WSS |
| `TLS_KEY_PATH` | *(vacío)* | Ruta a la clave privada TLS (requerida junto a `TLS_CERT_PATH`) |
| `ALLOWED_ORIGINS` | *(vacío)* | Lista separada por comas de orígenes permitidos en WAN (ej. `https://prontofix.makotech.ch`) |
| `PRONTOFIX_DATA_DIR` | `~/.prontofix` | Directorio donde se persiste `identities.json` |

### Ejemplo rápido para pruebas en LAN (Linux / macOS)

```bash
HOST=0.0.0.0 npm start
```

> **Nota sobre captura de pantalla en LAN/WAN:** los navegadores solo permiten `navigator.mediaDevices.getDisplayMedia()` en contextos seguros (`localhost` o `HTTPS`). Para compartir pantalla desde otro equipo remoto a través de LAN o WAN se requiere habilitar TLS (`TLS_CERT_PATH` y `TLS_KEY_PATH`) o exponer el servidor detrás de un proxy inverso HTTPS/WSS.

---

## Estructura del proyecto

```text
ProntoFix/
├── server/
│   └── index.js                 # Servidor Express + Socket.io, autenticación ECDSA y señalización
├── electron/
│   ├── main.js                  # Proceso principal Electron, captura nativa, deep-link y permisos
│   ├── preload.cjs              # Puente IPC mínimo y aislado
│   └── identity-store.js        # Almacenamiento cifrado de identidad con safeStorage
├── client/
│   ├── src/
│   │   ├── App.jsx              # Interfaz principal, Preferencias, chip TicketsFix y Acerca de
│   │   ├── useRemoteSession.js  # Ciclo de vida WebRTC, ICE, DataChannel (chat y archivos)
│   │   ├── ContactsModal.jsx    # Panel de Contactos, Favoritos, Recientes y Papelera
│   │   ├── contacts.js          # Persistencia local, saneamiento e import/export JSON
│   │   ├── identity.js          # Identidad ECDSA P-256 (Electron IPC / IndexedDB)
│   │   └── translations.js      # Traducciones ES, EN, DE, IT
│   └── tests/
│       └── contacts.test.mjs    # Pruebas unitarias de contactos
└── tests/
    ├── server-security.test.js  # Pruebas de seguridad y concurrencia del servidor
    └── electron-identity-smoke.cjs
```

---

## Notas sobre plataformas

- **Windows:** genera `ProntoFix Setup 1.0.0.exe` (instalador) y `ProntoFix 1.0.0.exe` (portable) dentro de `release/`.
- **Linux:** el audio `loopback` de captura se desactiva automáticamente en Linux para evitar fallos de captura de pantalla; en X11 muestra el selector de pantallas/ventanas y en Wayland usa el portal PipeWire del sistema.
- **Android:** disponible como repositorio dedicado en [**Mako-hub/ProntoFix_android**](https://github.com/Mako-hub/ProntoFix_android) (descarga directa del APK en [Releases](https://github.com/Mako-hub/ProntoFix_android/releases)).

---

## Autor

[https://makotech.ch](https://makotech.ch)
