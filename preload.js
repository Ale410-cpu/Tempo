'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('disk', {
  read: () => ipcRenderer.invoke('data:read'),
  write: (text) => ipcRenderer.invoke('data:write', text),
  // Usata solo alla chiusura della finestra, quando non c'è tempo per attendere.
  writeNow: (text) => ipcRenderer.sendSync('data:write-sync', text),
  showFolder: () => ipcRenderer.invoke('data:folder')
});
