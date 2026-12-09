const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('prontofixDesktop', {
  identity: {
    available: () => ipcRenderer.invoke('identity:available'),
    get: () => ipcRenderer.invoke('identity:get'),
    regenerate: () => ipcRenderer.invoke('identity:regenerate'),
    sign: nonce => ipcRenderer.invoke('identity:sign', nonce)
  },
  app: {
    getVersion: () => ipcRenderer.invoke('app:get-version')
  }
});
