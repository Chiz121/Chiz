// Ana pencere ile masaüstü arasındaki güvenli köprü (Node erişimi vermeden)
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("chizDesktop", {
  min: () => ipcRenderer.send("chiz-win-min"),
  max: () => ipcRenderer.send("chiz-win-max"),
  close: () => ipcRenderer.send("chiz-win-close"),
  setFullscreen: enabled => ipcRenderer.invoke("chiz-fullscreen", enabled === true),
  positionSharePreview: rect => ipcRenderer.invoke("chiz-share-preview-position", rect),
  onFullscreenChanged: cb => {
    ipcRenderer.removeAllListeners("chiz-fullscreen-changed");
    ipcRenderer.on("chiz-fullscreen-changed", (_e, enabled) => cb(enabled === true));
  },
  fixMic: () => ipcRenderer.invoke("fix-mic"),
  openScripts: () => ipcRenderer.send("open-script"),
  getAutostart: () => ipcRenderer.invoke("chiz-get-autostart"),
  setAutostart: v => ipcRenderer.invoke("chiz-set-autostart", v),
  checkForUpdates: () => ipcRenderer.invoke("chiz-check-updates"),
  onUpdateStatus: cb => { ipcRenderer.removeAllListeners("chiz-update-status"); ipcRenderer.on("chiz-update-status", (_e, status) => cb(status)); },
  pttAvailable: () => ipcRenderer.invoke("chiz-ptt-available"),
  pttCapture: () => ipcRenderer.invoke("chiz-ptt-capture"),
  pttSetKey: code => ipcRenderer.send("chiz-ptt-key", code),
  onPtt: cb => { ipcRenderer.removeAllListeners("chiz-ptt"); ipcRenderer.on("chiz-ptt", (_e, down) => cb(!!down)); }
});
