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

  // --- SPLASH (YÜKLEME) EKRANI ---
  const splash = new BrowserWindow({
    width: 400, height: 300, frame: false, alwaysOnTop: true,
    transparent: false, backgroundColor: "#0f0c1a", resizable: false,
    webPreferences: { nodeIntegration: false }
  });
  
  const splashHtml = `
    <html>
      <body style="background:#0f0c1a; color:white; display:flex; flex-direction:column; justify-content:center; align-items:center; font-family:sans-serif; height:100vh; margin:0;">
        <h1 style="color:#ff69b4; font-size:40px; margin-bottom:10px;">Chiz</h1>
        <p style="font-size:16px; color:#aaa;">Bağlanıyor...</p>
        <div style="border: 4px solid #333; border-top: 4px solid #ff69b4; border-radius: 50%; width: 30px; height: 30px; animation: spin 1s linear infinite;"></div>
        <style>@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }</style>
      </body>
    </html>
  `;
  splash.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(splashHtml));
  // --- SPLASH SONU ---

  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === "media" || perm === "display-capture"));
  // Ekran paylaşımı: ana ekranı paylaşır
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ["screen"] }).then(src => cb({ video: src[0] })).catch(() => cb({}));
  });
  
  const win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 900, minHeight: 600,
    backgroundColor: "#0f0c1a", title: "Chiz", autoHideMenuBar: true,
    show: false // Ana pencereyi gizli başlat
  });
  win.setMenuBarVisibility(false);

  // Ana pencere yüklendiğinde splash'i kapat ve ana pencereyi göster
  win.webContents.on("did-finish-load", () => {
    splash.destroy();
    win.show();
  });

  const load = () => win.loadURL(target);
  // Sunucu uyuyorsa ya da internet yoksa 3 sn sonra tekrar dene
  win.webContents.on("did-fail-load", (_e, code) => { if (code !== -3) setTimeout(load, 3000); });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
  load();
  setupUpdates(win);
});
app.on("window-all-closed", () => app.quit());