const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('clipApi', {
  getState: (tab, query, options) => ipcRenderer.invoke('state:get', { tab, query, options }),
  getImagePreview: (id) => ipcRenderer.invoke('image:get-preview', id),
  toggleFavorite: (id) => ipcRenderer.invoke('item:favorite', id),
  deleteItem: (id) => ipcRenderer.invoke('item:delete', id),
  clearTab: (tab, options) => ipcRenderer.invoke('tab:clear', { tab, options }),
  createCategory: (name) => ipcRenderer.invoke('category:create', name),
  renameCategory: (id, name) => ipcRenderer.invoke('category:rename', { id, name }),
  deleteCategory: (id) => ipcRenderer.invoke('category:delete', id),
  setItemCategory: (id, categoryId) => ipcRenderer.invoke('item:set-category', { id, categoryId }),
  copyItem: (id) => ipcRenderer.invoke('item:copy', id),
  pasteItem: (id) => ipcRenderer.invoke('item:paste', id),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),
  hide: () => ipcRenderer.invoke('app:hide'),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  onDataChanged: (callback) => ipcRenderer.on('data-changed', () => callback()),
  onWindowShown: (callback) => ipcRenderer.on('window-shown', () => callback())
});
