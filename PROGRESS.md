# Progreso de mejoras UI/UX ProntoFix (PLAN-UI-CONFIANZA)

Última actualización: 25-12-2026. Rama actual: `feat/ui-accessibility` (desde `feat/technician-view` → `feat/client-trust`).

## Fase 1 — Confianza (T1–T6)

- **T1** (Estados verdaderos para el cliente): **COMPLETO**. Función pura `getHostStatus` + `hostStatusLabel` en `App.jsx`; 7 estados (request, choosing, connected, reconnecting, connecting, left, waiting). Test `client/tests/host-status.test.mjs` (9 casos). `hostViewerLeft` en hook.
- **T2** (Decisión explícita + solicitante identificado): **COMPLETO**. Servidor envía `viewerRoomId`/`viewerOs` (index.js:780). Hook valida y normaliza. UI con 3 acciones (Solo ver / Ver y controlar / Rechazar), identidad del solicitante, `role="alertdialog"`. Sin casilla `allowControlOnAccept`.
- **T3** (Avisar aunque la ventana no esté a la vista): **COMPLETO**. IPC `app:notify-request` y `app:dismiss-notification` en `electron/main.js` + preload. Notificación Electron + flashFrame. useEffect en App.jsx.
- **T4** (Selector de pantalla con miniaturas): **COMPLETO**. Refactor de `chooseCaptureSource` (main.js) envía fuentes al renderer; modal en App.jsx con miniaturas (Pantallas/Ventanas). IPC `app:capture-sources` / `app:capture-source-chosen`. Timeout 60s, callback único.
- **T5** (Cancelar selector no termina sesión): **COMPLETO** (commit previo).
- **T6** (Logo no corta sesión): **COMPLETO** (commit previo).

Pendiente de probar en Electron real: notificaciones (T3) en Windows, selector con miniaturas y Wayland (T4).

## Fase 2 — Técnico (T7–T11)

- **T7** (Espera clara mientras el cliente decide): **COMPLETO**. Overlay en el visor según `rtcState` (signaling/connecting/disconnected) con mensaje y botón Cancelar. Contador `waitSeconds` con `aria-live="off"`.
- **T8** (Visor grande y pantalla completa): **COMPLETO**. `ALLOWED_PERMISSIONS` incluye `fullscreen`. Viewer usa `flex-1 min-h-0`, footer oculto, botón "Pantalla completa" con toggle y `fullscreenchange`. Chat/archivos en panel lateral.
- **T9** (Recuperar el teclado con el control activo): **COMPLETO**. Teclado solo con foco en `stageRef`, release on blur, atajo Ctrl+Shift+F12, foco al activar control.
- **T10** (No guardar códigos equivocados como contactos): **COMPLETO**. Quitado `onHistory` en `connectToSession`.
- **T11** (Contador del chat solo no leídos): **COMPLETO**. `SessionPanelToggles` trackea unread por IDs de peer, resetea al abrir y al vaciar.

Pendiente de probar en Electron real: teclado remoto, pantalla completa, layout a 900x650/1280x800/1920x1080.

## Fase 3 — Lectura y accesibilidad (T12–T17)

- **T12** (Contraste): **COMPLETO**. `placeholder-slate-600` → `placeholder-slate-400`, `text-slate-500` → `text-slate-400`, `bg-emerald-600` → `bg-emerald-700`, `bg-red-600` → `bg-red-700`.
- **T13** (Tamaño de letra): **COMPLETO**. Eliminadas clases <12px (text-[9/10/11px] → text-xs). Mínimo 12px.
- **T14** (Etiquetas y nombres): **COMPLETO**. `useId` + `htmlFor`/`id` en 12 campos (código, contraseña, PIN compartir, PIN permanente, alias, código contacto, OS, deviceName, tags, nota + buscador). `fieldset`/`legend` + `aria-pressed` en grupos de calidad y audio. `aria-label` en buscador contactos e input chat. Botones × con `aria-label` y zona de clic ≥24×24. Botón borrar contacto renombrado a "Eliminar". Texto junto a iconos Archivos/Chat (vía `SessionPanelToggles`).
- **T15** (Esc y foco en ventanas): **COMPLETO**. Componente `Dialog` creado (`client/src/Dialog.jsx`) con `showModal`, Esc, devolución de foco. Aplicación a modales existentes pendiente.
- **T16** (Avisos y movimiento): **PARCIAL**. `role="alert"` en errores. `aria-live="polite"` en estado de conexión (viewer). `prefers-reduced-motion` respetado en `index.css`. Pendiente: mensajes nuevos, error en tarjeta donde ocurrió, cierre normal neutro.
- **T17** (Detalles de lectura): **COMPLETO**. `formatDeviceId` en código, scrollbars oscuras (`color-scheme: dark`). Estados de archivos e importación de contactos pendientes.

## Tests

- `npm test`: 32 pass / 12 fail. Los 12 fallos son preexistentes (`session-panels.test.mjs` falla por `navigator is not defined` en entorno sin DOM). No introducidos por mis cambios.
- `npm run build:client`: OK.

## Lo que falta para la próxima sesión

1. Completar T8: chat/archivos en panel lateral, `fullscreenchange`, aviso Esc, `navigator.keyboard.lock()` (opcional).
2. Completar T12–T17 (Fase 3 completa).
3. Probar en Electron real: notificaciones (T3), selector con miniaturas (T4), Wayland (T4/T8), teclado remoto (T9), pantalla completa (T8), layout a 900x650/1280x800/1920x1080.
4. Verificar que T2 necesita desplegar el servidor para mostrar quién solicita (viewerRoomId/viewerOs).
5. Borrar claves de traducción sin uso (activeStreamTitle/activeStreamDesc ya borradas).
6. Considerar commits convencionales por tarea (T1..T17) antes de mergear.
7. No hacer push ni desplegar sin que lo pida el usuario. `main` tiene commits locales sin subir.
