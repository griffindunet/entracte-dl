'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = ['jobs', 'update'];
contextBridge.exposeInMainWorld('api', {
  call: (name, arg) => ipcRenderer.invoke(name, arg),
  on: (name, fn) => { if (EVENTS.includes(name)) ipcRenderer.on(name, (_e, data) => fn(data)); }
});
