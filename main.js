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

// Açılış ekranı: sunucu uyanana kadar görünür
function makeSplash() {
  const html = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#0f0c1a;color:#f3efff;font:600 15px system-ui,sans-serif;display:grid;place-items:center;overflow:hidden;-webkit-app-region:drag}
.w{text-align:center}
.l{width:84px;height:84px;margin:0 auto 14px;border-radius:26px;background:linear-gradient(135deg,#ff5c93,#8a5cf5);display:grid;place-items:center;box-shadow:0 10px 40px rgba(255,92,147,.45);animation:pop .7s cubic-bezier(.2,.9,.3,1.3)}
path{fill:none;stroke:#fff;stroke-width:5;stroke-linecap:round;stroke-dasharray:100;stroke-dashoffset:100;animation:d 1.1s .3s ease-out forwards}
h1{margin:0;font-size:34px;letter-spacing:2px}
p{margin:6px 0 0;color:#9a90bd;font-weight:400;font-size:13px}
.b{width:160px;height:4px;border-radius:4px;background:#2b2250;margin:18px auto 0;overflow:hidden}
.b i{display:block;height:100%;width:40%;border-radius:4px;background:#ff5c93;animation:m 1.2s ease-in-out infinite alternate}
@keyframes pop{from{transform:scale(.4);opacity:0}}@keyframes d{to{stroke-dashoffset:0}}@keyframes m{to{margin-left:60%}}
</style><div class=w><div class=l><svg width=52 height=52 viewBox="0 0 52 52"><path pathLength=100 d="M8 36c8-20 12 8 18-12s10 6 18-12"/></svg></div><h1>Chiz</h1><p id=t>Bağlanıyor…</p><div class=b><i></i></div></div>
<script>setTimeout(()=>{document.getElementById("t").textContent="Sunucu uyanıyor, biraz sürebilir…"},8000)</script>`;
  const w = new BrowserWindow({ width: 420, height: 300, frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, backgroundColor: "#0f0c1a" });
  w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  return w;
}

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
  const t0 = Date.now();
  const splash = makeSplash();
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === "media" || perm === "display-capture"));
  // Ekran paylaşımı: ana ekranı paylaşır
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ["screen"] }).then(src => cb({ video: src[0] })).catch(() => cb({}));
  });
  const win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 900, minHeight: 600, show: false,
    backgroundColor: "#0f0c1a", title: "Chiz", autoHideMenuBar: true
  });
  win.setMenuBarVisibility(false);
  let shown = false;
  const showMain = () => { if (shown) return; shown = true; win.show(); if (!splash.isDestroyed()) splash.close(); };
  win.webContents.on("did-finish-load", () => setTimeout(showMain, Math.max(300, 1800 - (Date.now() - t0))));
  setTimeout(showMain, 90000); // 90 sn içinde açılmazsa yine de pencereyi göster
  const load = () => win.loadURL(target);
  // Sunucu uyuyorsa ya da internet yoksa 3 sn sonra tekrar dene
  win.webContents.on("did-fail-load", (_e, code) => { if (code !== -3) setTimeout(load, 3000); });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
  load();
  setupUpdates(win);
});
app.on("window-all-closed", () => app.quit());
