const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('workbenchDesktop', {
  chooseDirectory: () => ipcRenderer.invoke('workbench:choose-directory'),
  setAppearance: (dark) => ipcRenderer.invoke('workbench:set-appearance', dark),
  getPanelSizes: () => ipcRenderer.invoke('workbench:get-panel-sizes'),
  savePanelSizes: (sizes) => ipcRenderer.invoke('workbench:save-panel-sizes', sizes),
});
