const { app, BrowserWindow, session, shell, desktopCapturer, dialog } = require("electron");
const { autoUpdater } = require("electron-updater");

// Render adresi app-config.json dosyasından okunur (bir kez yazman yeterli)
let cfg = {};
try { cfg = require("./app-config.json"); } catch {}
const SERVER_URL = process.env.CHIZ_URL || cfg.serverUrl || "";
const LOCAL = process.env.CHIZ_LOCAL === "1"; // geliştirme: yerel sunucuyla aç
if (LOCAL) require("./server.js");
const target = LOCAL ? "http://localhost:" + (process.env.PORT || 3000) : SERVER_URL;

if (!app.requestSingleInstanceLock()) app.quit();

function setupUpdates(win) {
  if (!app.isPackaged) return; // sadece kurulu uygulamada
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true; // "Sonra" seçilse bile kapanırken kurar
  autoUpdater.on("update-downloaded", info => {
    dialog.showMessageBox(win, {
      type: "info", buttons: ["Şimdi yeniden başlat", "Sonra"], defaultId: 0,
      title: "Chiz güncellemesi", message: "Chiz " + info.version + " indirildi.",
      detail: "Yeniden başlatınca yeni sürüm kurulur. \"Sonra\" dersen uygulamayı kapatırken kurulur."
    }).then(r => { if (r.response === 0) autoUpdater.quitAndInstall(true, true); });
  });
  autoUpdater.on("error", e => console.log("Güncelleme hatası:", e && e.message));
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, 4 * 60 * 60 * 1000); // 4 saatte bir tekrar bak
}

app.whenReady().then(() => {
  if (!LOCAL && (!/^https?:\/\//.test(target) || /BURAYA/.test(target))) {
    dialog.showErrorBox("Chiz", "app-config.json dosyasındaki serverUrl alanına Render adresini yazmalısın.");
    return app.quit();
  }
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === "media" || perm === "display-capture"));
  // Ekran paylaşımı: ana ekranı paylaşır
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ["screen"] }).then(src => cb({ video: src[0] })).catch(() => cb({}));
  });
  const win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 900, minHeight: 600,
    backgroundColor: "#0f0c1a", title: "Chiz", autoHideMenuBar: true
  });
  win.setMenuBarVisibility(false);
  const load = () => win.loadURL(target);
  // Sunucu uyuyorsa ya da internet yoksa 3 sn sonra tekrar dene
  win.webContents.on("did-fail-load", (_e, code) => { if (code !== -3) setTimeout(load, 3000); });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
  load();
  setupUpdates(win);
});
app.on("window-all-closed", () => app.quit());