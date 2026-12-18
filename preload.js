const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getData: () => ipcRenderer.invoke('get-data'),
  refresh: () => ipcRenderer.invoke('refresh'),
  unitDetail: (key) => ipcRenderer.invoke('unit-detail', key),
  compDetail: (id) => ipcRenderer.invoke('comp-detail', id),
  unitItemTiers: (key) => ipcRenderer.invoke('unit-item-tiers', key),
  setMini: (on, h, w) => ipcRenderer.send('mini', on, h, w),
  onExpand: (fn) => ipcRenderer.on('expand', () => fn()),
  onToggleMini: (fn) => ipcRenderer.on('toggle-mini', () => fn()),
  quit: () => ipcRenderer.send('quit'),
  glassSource: () => ipcRenderer.invoke('glass-source'),
  onPlace: (fn) => ipcRenderer.on('place', (_e, p) => fn(p)),
  copy: (text) => ipcRenderer.invoke('copy', text),
  setOpacity: (v) => ipcRenderer.send('opacity', v),
  onData: (fn) => ipcRenderer.on('data', (_e, p) => fn(p)),
  onStatus: (fn) => ipcRenderer.on('status', (_e, p) => fn(p)),
  onFocusSearch: (fn) => ipcRenderer.on('focus-search', () => fn()),
});
