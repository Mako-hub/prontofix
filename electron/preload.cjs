const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('prontofixDesktop', {
  identity: {
    available: () => ipcRenderer.invoke('identity:available'),
    get: () => ipcRenderer.invoke('identity:get'),
    regenerate: () => ipcRenderer.invoke('identity:regenerate'),
    sign: nonce => ipcRenderer.invoke('identity:sign', nonce)
  },
    app: {
      getVersion: () => ipcRenderer.invoke('app:get-version'),
      getConfig: () => ipcRenderer.invoke('app:get-config'),
      consumeDeepLink: () => ipcRenderer.invoke('app:consume-deep-link'),
      notifyRequest: (title, body) => ipcRenderer.invoke('app:notify-request', { title, body }),
      dismissNotification: () => ipcRenderer.invoke('app:dismiss-notification'),
      chooseCaptureSource: (requestId, sourceId) => ipcRenderer.send('app:capture-source-chosen', { requestId, sourceId }),
      onCaptureSources: callback => {
        if (typeof callback !== 'function') return () => {};
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on('app:capture-sources', listener);
        return () => ipcRenderer.removeListener('app:capture-sources', listener);
      },
      onDeepLink: callback => {
        if (typeof callback !== 'function') return () => {};
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on('app:deep-link', listener);
        return () => ipcRenderer.removeListener('app:deep-link', listener);
      }
    },
  remoteInput: {
    status: () => ipcRenderer.invoke('remote-input:status'),
    enable: () => ipcRenderer.invoke('remote-input:enable'),
    disable: () => ipcRenderer.invoke('remote-input:disable'),
    inject: event => ipcRenderer.send('remote-input:inject', event),
    onStateChange: callback => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('remote-input:state', listener);
      return () => ipcRenderer.removeListener('remote-input:state', listener);
    }
  }
});
