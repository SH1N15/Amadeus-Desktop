'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petInputApi', {
  submit: (text) => ipcRenderer.send('pet-input:submit', String(text || '')),
  vision: (text) => ipcRenderer.send('pet-input:vision', String(text || '')),
  voice: () => ipcRenderer.send('pet-input:voice'),
  close: () => ipcRenderer.send('pet-input:close'),
  onFocus: (cb) => {
    const fn = () => cb();
    ipcRenderer.on('pet-input:focus', fn);
    return () => ipcRenderer.removeListener('pet-input:focus', fn);
  },
});
