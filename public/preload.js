// Ana pencere ile masaüstü arasındaki güvenli köprü (Node erişimi vermeden)
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("chizDesktop", {
  min: () => ipcRenderer.send("chiz-win-min"),
  max: () => ipcRenderer.send("chiz-win-max"),
  close: () => ipcRenderer.send("chiz-win-close"),
  fixMic: () => ipcRenderer.invoke("fix-mic"),
  openScripts: () => ipcRenderer.send("open-script"),
  getAutostart: () => ipcRenderer.invoke("chiz-get-autostart"),
  setAutostart: v => ipcRenderer.invoke("chiz-set-autostart", v)
});
