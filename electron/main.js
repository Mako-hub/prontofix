const { app, BrowserWindow, session, shell, desktopCapturer, dialog, ipcMain, safeStorage, screen, Notification } = require('electron');
const path = require('path');
const { startServer } = require('../server/index.js');
const { createIdentityStore } = require('./identity-store.js');
const { createRemoteInputController, resolveCaptureTarget } = require('./remote-input.js');

const ALLOWED_PERMISSIONS = new Set(['media', 'display-capture', 'clipboard-sanitized-write', 'fullscreen']);
const ALLOWED_EXTERNAL_HOSTS = new Set(['makotech.ch', 'www.makotech.ch', 'ticketsfix.makotech.ch']);
let mainWindow = null;
let runtime = null;
let appOrigin = '';
let identityStore = null;
let remoteInput = null;
let sharedCapture = null;
let quitting = false;
let pendingDeepLink = null;
let activeNotification = null;
let lastNotificationAt = 0;
const NOTIFICATION_COOLDOWN_MS = 5000;
let pendingCaptureRequest = null;

function parseDeepLink(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.toLowerCase().startsWith('prontofix://')) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'prontofix:') return null;
    // Soporta prontofix://connect/123456789?ticket=TCK-00001 y prontofix://123456789
    const host = (parsed.hostname || '').toLowerCase();
    const segments = parsed.pathname.split('/').filter(Boolean);
    const rawId = host === 'connect' ? (segments[0] || parsed.searchParams.get('id') || '') : host;
    const digits = rawId.replace(/\D/g, '');
    if (digits.length !== 9) return null;
    const rawTicket = (parsed.searchParams.get('ticket') || '').trim();
    const ticket = /^[A-Za-z0-9_-]{1,32}$/.test(rawTicket) ? rawTicket : '';
    return { roomId: digits, ticket };
  } catch {
    return null;
  }
}

function extractDeepLinkFromArgv(argv) {
  if (!Array.isArray(argv)) return null;
  for (const arg of argv) {
    const parsed = parseDeepLink(arg);
    if (parsed) return parsed;
  }
  return null;
}

function dispatchDeepLink(link) {
  if (!link) return;
  pendingDeepLink = link;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    if (!mainWindow.webContents.isLoading()) {
      mainWindow.webContents.send('app:deep-link', link);
    }
  }
}

function isAppOrigin(rawUrl) {
  try {
    return Boolean(appOrigin) && new URL(rawUrl).origin === appOrigin;
  } catch {
    return false;
  }
}

function isTrustedIpc(event) {
  return isAppOrigin(event.senderFrame?.url || event.sender.getURL());
}

function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

function physicalDisplayRect(display) {
  if (process.platform === 'win32') return screen.dipToScreenRect(null, display.bounds);
  const { bounds, scaleFactor, nativeOrigin } = display;
  return {
    x: nativeOrigin?.x ?? Math.round(bounds.x * scaleFactor),
    y: nativeOrigin?.y ?? Math.round(bounds.y * scaleFactor),
    width: Math.round(bounds.width * scaleFactor),
    height: Math.round(bounds.height * scaleFactor)
  };
}

function updateCaptureTarget() {
  if (!sharedCapture || !remoteInput?.usesCaptureTarget()) return;
  const displays = screen.getAllDisplays().map(display => ({ id: display.id, rect: physicalDisplayRect(display) }));
  remoteInput.setCaptureTarget(resolveCaptureTarget({ ...sharedCapture, displays }));
}

// The helper caches the desktop size, so control must be granted again after a layout change.
function handleDisplayLayoutChange() {
  if (!sharedCapture || !remoteInput?.usesCaptureTarget()) return;
  remoteInput.disable('display_changed');
  updateCaptureTarget();
}

async function chooseCaptureSource(request, callback) {
  let called = false;
  const finish = value => {
    if (called) return;
    called = true;
    if (pendingCaptureRequest) {
      clearTimeout(pendingCaptureRequest.timeoutId);
      pendingCaptureRequest = null;
    }
    callback(value);
  };

  try {
    if (!isAppOrigin(request.frame?.url)) {
      finish(null);
      return;
    }
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: true
    });
    if (sources.length === 0) {
      finish(null);
      return;
    }

    const sourceList = sources.map(source => ({
      id: source.id,
      name: source.name.slice(0, 80),
      type: source.id.startsWith('screen:') ? 'screen' : 'window',
      thumbnail: source.thumbnail.toDataURL()
    }));

    // Wayland / fuente única: usar directamente sin selector.
    if (sources.length === 1) {
      const source = sources[0];
      sharedCapture = {
        source: { id: source.id, display_id: source.display_id },
        screenSourceCount: sources.filter(item => item.id.startsWith('screen:')).length
      };
      updateCaptureTarget();
      const streams = { video: source };
      if (request.audioRequested && process.platform !== 'linux') streams.audio = 'loopback';
      finish(streams);
      return;
    }

    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    pendingCaptureRequest = {
      requestId,
      sourceIds: new Set(sources.map(s => s.id)),
      sources,
      callback: finish,
      timeoutId: null
    };

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('app:capture-sources', { requestId, sources: sourceList });
    } else {
      finish(null);
      return;
    }

    pendingCaptureRequest.timeoutId = setTimeout(() => {
      if (pendingCaptureRequest && pendingCaptureRequest.requestId === requestId) {
        pendingCaptureRequest = null;
        finish(null);
      }
    }, 60000);
  } catch {
    finish(null);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 650,
    title: 'ProntoFix',
    icon: path.join(__dirname, '../build/icon.png'),
    backgroundColor: '#030712',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  });

  mainWindow.webContents.on('will-attach-webview', event => event.preventDefault());
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAppOrigin(targetUrl)) event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.on('closed', () => {
    remoteInput?.disable('window_closed');
    if (pendingCaptureRequest) {
      clearTimeout(pendingCaptureRequest.timeoutId);
      const cb = pendingCaptureRequest.callback;
      pendingCaptureRequest = null;
      try { cb(null); } catch {}
    }
    mainWindow = null;
  });
  mainWindow.on('focus', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.flashFrame(false);
  });

  return mainWindow.loadURL(appOrigin).catch(error => {
    dialog.showErrorBox('ProntoFix', `No se pudo cargar la aplicación: ${error.message}`);
    app.quit();
  });
}

function registerIpcHandlers() {
  ipcMain.handle('identity:available', event => isTrustedIpc(event) && identityStore.isAvailable());
  ipcMain.handle('identity:get', event => isTrustedIpc(event) ? identityStore.get() : null);
  ipcMain.handle('identity:regenerate', async event => {
    if (!isTrustedIpc(event)) throw new Error('UNTRUSTED_ORIGIN');
    return identityStore.regenerate();
  });
  ipcMain.handle('identity:sign', async (event, nonce) => {
    if (!isTrustedIpc(event)) throw new Error('UNTRUSTED_ORIGIN');
    return identityStore.sign(nonce);
  });
  ipcMain.handle('app:get-version', event => isTrustedIpc(event) ? app.getVersion() : null);
  ipcMain.handle('app:get-config', event => (
    isTrustedIpc(event) ? { defaultServerUrl: (process.env.PRONTOFIX_SERVER_URL || '').trim() } : null
  ));
  ipcMain.handle('app:notify-request', (event, payload) => {
    if (!isTrustedIpc(event)) return false;
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    const title = typeof payload?.title === 'string' ? payload.title.slice(0, 100) : '';
    const body = typeof payload?.body === 'string' ? payload.body.slice(0, 200) : '';
    if (!title && !body) return false;
    const now = Date.now();
    if (now - lastNotificationAt < NOTIFICATION_COOLDOWN_MS) return false;
    lastNotificationAt = now;
    if (!mainWindow.isFocused()) {
      if (Notification.isSupported()) {
        if (activeNotification) {
          try { activeNotification.close(); } catch {}
        }
        activeNotification = new Notification({ title, body });
        activeNotification.on('click', () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
          }
        });
        activeNotification.show();
      }
      mainWindow.flashFrame(true);
    }
    return true;
  });
  ipcMain.handle('app:dismiss-notification', event => {
    if (!isTrustedIpc(event)) return false;
    if (activeNotification) {
      try { activeNotification.close(); } catch {}
      activeNotification = null;
    }
    return true;
  });
  ipcMain.on('app:capture-source-chosen', (event, payload) => {
    if (!isTrustedIpc(event)) return;
    if (!pendingCaptureRequest || payload?.requestId !== pendingCaptureRequest.requestId) return;
    const req = pendingCaptureRequest;
    pendingCaptureRequest = null;
    clearTimeout(req.timeoutId);
    const sourceId = payload?.sourceId;
    if (sourceId === null) {
      req.callback(null);
      return;
    }
    if (typeof sourceId !== 'string' || !req.sourceIds.has(sourceId)) {
      req.callback(null);
      return;
    }
    const source = req.sources.find(s => s.id === sourceId);
    if (!source) {
      req.callback(null);
      return;
    }
    sharedCapture = {
      source: { id: source.id, display_id: source.display_id },
      screenSourceCount: req.sources.filter(item => item.id.startsWith('screen:')).length
    };
    updateCaptureTarget();
    const streams = { video: source };
    if (request && request.audioRequested && process.platform !== 'linux') streams.audio = 'loopback';
    req.callback(streams);
  });
  ipcMain.handle('app:consume-deep-link', event => {
    if (!isTrustedIpc(event)) return null;
    const link = pendingDeepLink;
    pendingDeepLink = null;
    return link;
  });
  ipcMain.handle('remote-input:status', event => (
    isTrustedIpc(event) && remoteInput ? remoteInput.getStatus() : { available: false, enabled: false, backend: 'unsupported' }
  ));
  ipcMain.handle('remote-input:enable', async event => {
    if (!isTrustedIpc(event)) throw new Error('UNTRUSTED_ORIGIN');
    return remoteInput ? remoteInput.enable() : { ok: false, error: 'UNSUPPORTED' };
  });
  ipcMain.handle('remote-input:disable', event => {
    if (!isTrustedIpc(event)) throw new Error('UNTRUSTED_ORIGIN');
    return remoteInput ? remoteInput.disable('user_disabled') : { ok: true, enabled: false };
  });
  ipcMain.on('remote-input:inject', (event, payload) => {
    if (isTrustedIpc(event) && remoteInput) remoteInput.inject(payload);
  });
}

const initialDeepLink = extractDeepLinkFromArgv(process.argv);
if (initialDeepLink) pendingDeepLink = initialDeepLink;

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const incoming = extractDeepLinkFromArgv(argv);
    if (incoming) {
      dispatchDeepLink(incoming);
      return;
    }
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    const incoming = parseDeepLink(url);
    if (incoming) dispatchDeepLink(incoming);
  });

  app.whenReady().then(async () => {
    try {
      if (app.isPackaged) {
        app.setAsDefaultProtocolClient('prontofix');
      }
      identityStore = createIdentityStore(app);
      remoteInput = createRemoteInputController({
        getScreenSize: () => screen.getPrimaryDisplay().bounds,
        onStateChange: state => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('remote-input:state', state);
          }
        }
      });
      screen.on('display-added', handleDisplayLayoutChange);
      screen.on('display-removed', handleDisplayLayoutChange);
      screen.on('display-metrics-changed', (_event, _display, changedMetrics) => {
        if (changedMetrics.some(metric => metric !== 'workArea')) handleDisplayLayoutChange();
      });
      const bindHost = process.env.HOST || '127.0.0.1';
      runtime = await startServer({
        host: bindHost,
        port: Number(process.env.PORT) || 3000
      });
      const protocol = runtime.origin.startsWith('https://') ? 'https' : 'http';
      const localHost = bindHost === '0.0.0.0' || bindHost === '::' ? '127.0.0.1' : bindHost;
      appOrigin = `${protocol}://${localHost}:${runtime.port}`;

      session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        callback(isAppOrigin(webContents.getURL()) && ALLOWED_PERMISSIONS.has(permission));
      });
      session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
        const origin = requestingOrigin || (webContents ? webContents.getURL() : '');
        return isAppOrigin(origin) && ALLOWED_PERMISSIONS.has(permission);
      });
      session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
        chooseCaptureSource(request, callback);
      });

      if (process.platform === 'win32') app.setAppUserModelId('com.prontofix.app');
      registerIpcHandlers();
      await createWindow();

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
      });
    } catch (error) {
      dialog.showErrorBox('ProntoFix', `No se pudo iniciar el servidor local seguro: ${error.message}`);
      app.quit();
    }
  });

  app.on('before-quit', async event => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    try {
      remoteInput?.disable('app_quit');
      if (runtime) await runtime.close();
    } finally {
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
