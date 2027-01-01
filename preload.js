'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('disk', {
  read: () => ipcRenderer.invoke('data:read'),
  write: (text) => ipcRenderer.invoke('data:write', text),
  // Usata solo alla chiusura della finestra, quando non c'è tempo per attendere.
  writeNow: (text) => ipcRenderer.sendSync('data:write-sync', text),
  showFolder: () => ipcRenderer.invoke('data:folder')
});

contextBridge.exposeInMainWorld('updates', {
  version: () => ipcRenderer.invoke('update:version'),
  check: () => ipcRenderer.invoke('update:check'),
  install: () => ipcRenderer.invoke('update:install'),
  cancel: () => ipcRenderer.send('update:cancel'),
  openPage: () => ipcRenderer.invoke('update:page'),
  onProgress: (fn) => { ipcRenderer.on('update:progress', (_e, done, total) => fn(done, total)); }
});
