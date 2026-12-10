const { app, BrowserWindow, session, shell, desktopCapturer, dialog, ipcMain, safeStorage, screen } = require('electron');
const path = require('path');
const { startServer } = require('../server/index.js');
const { createIdentityStore } = require('./identity-store.js');
const { createRemoteInputController } = require('./remote-input.js');

const ALLOWED_PERMISSIONS = new Set(['media', 'display-capture', 'clipboard-sanitized-write']);
const ALLOWED_EXTERNAL_HOSTS = new Set(['makotech.ch', 'www.makotech.ch']);
let mainWindow = null;
let runtime = null;
let appOrigin = '';
let identityStore = null;
let remoteInput = null;
let quitting = false;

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

async function chooseCaptureSource(request, callback) {
  try {
    if (!isAppOrigin(request.frame?.url)) {
      callback(null);
      return;
    }
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: true
    });
    if (sources.length === 0) {
      callback(null);
      return;
    }
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'ProntoFix',
      message: 'Selecciona la pantalla o ventana que deseas compartir',
      buttons: [...sources.map(source => source.name.slice(0, 80)), 'Cancelar'],
      cancelId: sources.length,
      defaultId: 0,
      noLink: true
    });
    if (response < 0 || response >= sources.length) {
      callback(null);
      return;
    }
    const streams = { video: sources[response] };
    if (request.audioRequested && process.platform !== 'linux') streams.audio = 'loopback';
    callback(streams);
  } catch {
    callback(null);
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
    mainWindow = null;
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

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      identityStore = createIdentityStore(app);
      remoteInput = createRemoteInputController({
        getScreenSize: () => screen.getPrimaryDisplay().bounds,
        onStateChange: state => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('remote-input:state', state);
          }
        }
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
