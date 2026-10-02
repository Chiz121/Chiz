const { app, BrowserWindow, session, shell, desktopCapturer, dialog, Tray, Menu, nativeImage, ipcMain } = require("electron");
const path = require("path");
const { autoUpdater } = require("electron-updater");

// Pencere gizliyken/oyun önündeyken zamanlayıcılar ve ses işleme yavaşlatılmasın
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

// Render adresi app-config.json dosyasından okunur (bir kez yazman yeterli)
let cfg = {};
try { cfg = require("./app-config.json"); } catch {}
const SERVER_URL = process.env.CHIZ_URL || cfg.serverUrl || "";
const LOCAL = process.env.CHIZ_LOCAL === "1"; // geliştirme: yerel sunucuyla aç
if (LOCAL) require("./server.js");
const START_HIDDEN = process.argv.includes("--hidden"); // Windows açılışında tepside sessiz başla
const AUTOSTART_ARGS = ["--hidden"];
// preload.js hem public/ içinde hem ana klasörde aranır
const PRELOAD = [path.join(__dirname, "public", "preload.js"), path.join(__dirname, "preload.js")].find(p => require("fs").existsSync(p));
const target = LOCAL ? "http://localhost:" + (process.env.PORT || 3000) : SERVER_URL;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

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
<script>setTimeout(()=>{document.getElementById("t").textContent="Sunucu uyanıyor, biraz sürebilir…"},8000);setTimeout(()=>{document.getElementById("t").textContent="Bağlantı sorunlu olabilir, denemeye devam ediyoruz…"},25000);setTimeout(()=>{document.getElementById("t").textContent="Pencere birazdan açılacak…"},50000)</script>`;
  const w = new BrowserWindow({ width: 420, height: 300, frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, backgroundColor: "#0f0c1a" });
  w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  return w;
}

function setupUpdates(win) {
  const report = (state, info = {}) => {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send("chiz-update-status", { state, ...info });
  };
  ipcMain.handle("chiz-check-updates", async () => {
    if (!app.isPackaged) return { state: "unavailable" };
    const result = await autoUpdater.checkForUpdates();
    return { state: result && result.isUpdateAvailable ? "available" : "checking", version: result && result.updateInfo && result.updateInfo.version };
  });
  autoUpdater.on("checking-for-update", () => report("checking"));
  autoUpdater.on("update-available", info => report("available", { version: info.version }));
  autoUpdater.on("update-not-available", info => report("current", { version: info.version }));
  autoUpdater.on("download-progress", info => report("downloading", { percent: Math.round(info.percent) }));
  if (!app.isPackaged) return; // sadece kurulu uygulamada
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true; // "Sonra" seçilse bile kapanırken kurar
  autoUpdater.on("update-downloaded", info => {
    dialog.showMessageBox(win, {
      type: "info", buttons: ["Şimdi yeniden başlat", "Sonra"], defaultId: 0,
      title: "Chiz güncellemesi", message: "Chiz " + info.version + " indirildi.",
      detail: "Yeniden başlatınca yeni sürüm kurulur. \"Sonra\" dersen uygulamayı kapatırken kurulur."
    }).then(r => { if (r.response === 0) autoUpdater.quitAndInstall(true, true); });
    report("downloaded", { version: info.version });
  });
  autoUpdater.on("error", e => { console.log("Güncelleme hatası:", e && e.message); report("error", { message: e && e.message }); });
  const check = () => autoUpdater.checkForUpdates().catch(e => console.warn("Güncelleme denetlenemedi:", e && e.message));
  check();
  setInterval(check, 4 * 60 * 60 * 1000); // 4 saatte bir tekrar bak
}

app.whenReady().then(() => {
  if (!gotLock) return; // ikinci kopya açılmasın
  Menu.setApplicationMenu(null); // beyaz menü çubuğunu tamamen kaldır
  try { app.setAppUserModelId("com.chiz.app"); } catch {} // Windows masaüstü bildirimleri için gerekli
  if (!LOCAL && (!/^https?:\/\//.test(target) || /BURAYA/.test(target))) {
    dialog.showErrorBox("Chiz", "app-config.json dosyasındaki serverUrl alanına Render adresini yazmalısın.");
    return app.quit();
  }
  const t0 = Date.now();
  const splash = START_HIDDEN ? null : makeSplash();
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === "media" || perm === "display-capture" || perm === "notifications"));
  // ===== Ekran paylaşımı: kaynak seçimi + sistem sesi =====
  // Paylaş'a basınca seçim penceresi açılır (ekran/pencere); onaylanan kaynak
  // isteğe bağlı olarak sistem sesiyle (loopback) birlikte verilir.
  let displayCb = null, pickSources = [], pickerWin = null;
  const denyDisplay = () => { if (displayCb) { try { displayCb({}); } catch {} displayCb = null; } };
  const closePicker = () => {
    if (pickerWin && !pickerWin.isDestroyed()) {
      pickerWin.removeAllListeners("closed"); // eski pencerenin kapanması yeni isteği iptal etmesin
      pickerWin.destroy();
    }
    pickerWin = null;
  };
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, cb) => {
    denyDisplay();
    displayCb = cb;
    console.log("[Chiz] Ekran paylaşımı isteği alındı");
    // Timeout: 8 sn içinde cb çağrılmazsa otomatik ilk ekranı ver
    const timeout = setTimeout(() => {
      if (!displayCb) return;
      console.log("[Chiz] Ekran paylaşımı timeout → otomatik ilk ekran");
      desktopCapturer.getSources({ types: ["screen"] }).then(s => {
        if (displayCb) { try { displayCb(s.length ? { video: s[0] } : {}); } catch {} displayCb = null; }
      }).catch(() => { if (displayCb) { try { displayCb({}); } catch {} displayCb = null; } });
    }, 8000);
    try {
      const sources = await desktopCapturer.getSources({
        types: ["screen", "window"], fetchWindowIcons: true, thumbnailSize: { width: 320, height: 180 }
      });
      clearTimeout(timeout);
      if (!displayCb) return;
      const own = [win.getMediaSourceId()]; if (pickerWin && !pickerWin.isDestroyed()) own.push(pickerWin.getMediaSourceId());
      pickSources = sources.filter(s => !own.includes(s.id)); // sadece kendi pencerelerimiz listelenmesin
      console.log("[Chiz] Kaynaklar: " + pickSources.length + " adet");
      if (!pickSources.length) { if (displayCb) { try { displayCb({}); } catch {} displayCb = null; } return; }
      openPicker();
    } catch (err) {
      clearTimeout(timeout);
      console.log("[Chiz] Display capture hatası:", err && err.message);
      if (displayCb) {
        desktopCapturer.getSources({ types: ["screen"] }).then(s => {
          if (displayCb) { try { displayCb(s.length ? { video: s[0] } : {}); } catch {} displayCb = null; }
        }).catch(() => { if (displayCb) { try { displayCb({}); } catch {} displayCb = null; } });
      }
    }
  });
  function openPicker() {
    closePicker();
    pickerWin = new BrowserWindow({
      width: 780, height: 560, resizable: false, minimizable: false, maximizable: false,
      title: "Paylaşılacak kaynak", autoHideMenuBar: true, backgroundColor: "#0f0c1a",
      parent: win, modal: true, show: false,
      webPreferences: { nodeIntegration: true, contextIsolation: false }
    });
    pickerWin.setMenuBarVisibility(false);
    pickerWin.webContents.on("will-navigate", e => e.preventDefault()); // sadece yerel sayfa
    pickerWin.on("closed", () => { pickerWin = null; denyDisplay(); }); // X ile kapatma = iptal
    pickerWin.webContents.on("did-fail-load", () => {
      // picker.html yüklenemezse fallback: ilk ekranı ver
      closePicker();
      if (displayCb) { const cb2 = displayCb; displayCb = null; desktopCapturer.getSources({ types: ["screen"] }).then(s => { try { cb2(s.length ? { video: s[0] } : {}); } catch {} }).catch(() => { try { cb2({}); } catch {} }); }
    });
    pickerWin.webContents.on("did-finish-load", () => pickerWin.show());
    pickerWin.loadFile(path.join(__dirname, "public", "picker.html"));
  }
  const senderIsPicker = e => pickerWin && !pickerWin.isDestroyed() && e.sender === pickerWin.webContents;
  ipcMain.on("chiz-pick-ready", e => {
    if (!senderIsPicker(e)) return;
    e.sender.send("chiz-pick-sources", pickSources.map(s => ({
      id: s.id, name: s.name, screen: s.id.startsWith("screen:"),
      img: s.thumbnail.toDataURL("image/png"),
      icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL("image/png") : ""
    })));
  });
  ipcMain.on("chiz-pick", (e, id, withAudio) => {
    if (!senderIsPicker(e)) return;
    const src = pickSources.find(s => s.id === id);
    const cb = displayCb; displayCb = null;
    closePicker();
    if (!cb) return;
    if (!src) { try { cb({}); } catch {} return; }
    const grant = { video: src };
    if (withAudio) grant.audio = "loopback"; // sistem sesi (oyun sesi, müzik...)
    try { cb(grant); } catch {}
  });
  ipcMain.on("chiz-pick-cancel", e => {
    if (!senderIsPicker(e)) return;
    denyDisplay(); closePicker();
  });
  const win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 900, minHeight: 600, show: false,
    backgroundColor: "#0f0c1a", title: "Chiz", frame: false, autoHideMenuBar: true,
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false }
  });
  win.setMenuBarVisibility(false);
  let shown = false;
  win.webContents.on("preload-error", (_e, p, err) => console.log("[Chiz] preload hatası:", p, err && err.message));
  // Tepsideyken kısayola tekrar tıklanırsa mevcut pencereyi göster
  app.on("second-instance", () => { if (win.isMinimized()) win.restore(); win.show(); win.focus(); });
  const showMain = force => { if (shown) return; if (START_HIDDEN && !force) return; shown = true; win.show(); if (splash && !splash.isDestroyed()) splash.close(); };
  win.webContents.on("did-finish-load", () => setTimeout(showMain, Math.max(300, 1800 - (Date.now() - t0))));
  setTimeout(showMain, 60000); // 60 sn içinde açılmazsa yine de pencereyi göster (splash'te takılmasın)
  const load = () => win.loadURL(target);
  // Sunucu uyuyorsa ya da internet yoksa 3 sn sonra tekrar dene
  win.webContents.on("did-fail-load", (_e, code) => { if (code !== -3) setTimeout(load, 3000); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: "deny" }; });
  load();
  setupUpdates(win);

  // ===== Pencere kontrolleri (çerçevesiz) =====
  ipcMain.on("chiz-win-min", () => win.minimize());
  ipcMain.on("chiz-win-max", () => { win.isMaximized() ? win.unmaximize() : win.maximize(); });
  ipcMain.on("chiz-win-close", () => { if (!quitting && tray) win.hide(); else app.quit(); }); // tepsi yoksa gizlenip kaybolmasın

  // ===== Genel (global) bas-konuş: oyun açıkken de çalışır =====
  // uiohook-napi yüklü değilse özellik sessizce kapalı kalır (sadece pencere odaktayken tuş çalışır).
  let uio = null, UK = null;
  try { const m = require("uiohook-napi"); uio = m.uIOhook; UK = m.UiohookKey; }
  catch (e) { console.log("[Chiz] uiohook-napi yok, genel bas-konuş kapalı:", e && e.message); }
  let pttCode = null, pttDown = false, pttCapture = null;
  const keyLabel = code => {
    if (typeof code === "string" && code[0] === "m") return "Fare " + code.slice(1);
    const n = UK && Object.keys(UK).find(k => UK[k] === code);
    return n || "Tuş " + code;
  };
  const fromMain = e => !win.isDestroyed() && e.sender === win.webContents;
  function pttEvent(code, down) {
    if (pttCapture) { // tuş seçme kipi: basılan ilk tuşu yakala (Esc = iptal)
      if (!down) return;
      const done = pttCapture; pttCapture = null;
      done(UK && code === UK.Escape ? null : { code, label: keyLabel(code) });
      return;
    }
    if (code !== null && code === pttCode && down !== pttDown) {
      pttDown = down;
      if (!win.isDestroyed()) win.webContents.send("chiz-ptt", down);
    }
  }
  if (uio) {
    try {
      uio.on("keydown", e => pttEvent(e.keycode, true));
      uio.on("keyup", e => pttEvent(e.keycode, false));
      uio.on("mousedown", e => { if (e.button >= 3) pttEvent("m" + e.button, true); }); // orta + yan tuşlar
      uio.on("mouseup", e => { if (e.button >= 3) pttEvent("m" + e.button, false); });
      uio.start();
      app.on("before-quit", () => { try { uio.stop(); } catch {} });
    } catch (e) { console.log("[Chiz] uiohook başlatılamadı:", e && e.message); uio = null; }
  }
  ipcMain.handle("chiz-ptt-available", e => fromMain(e) && !!uio);
  ipcMain.handle("chiz-ptt-capture", e => new Promise(res => {
    if (!fromMain(e) || !uio) return res(null);
    if (pttCapture) pttCapture(null);
    pttCapture = res;
    setTimeout(() => { if (pttCapture === res) { pttCapture = null; res(null); } }, 10000);
  }));
  ipcMain.on("chiz-ptt-key", (e, code) => {
    if (!fromMain(e)) return;
    pttCode = (typeof code === "number" || (typeof code === "string" && /^m\d$/.test(code))) ? code : null;
    pttDown = false;
  });

  // ===== Windows açılışında başlat =====
  ipcMain.handle("chiz-get-autostart", () => {
    try { return !!app.getLoginItemSettings({ args: AUTOSTART_ARGS }).openAtLogin; } catch { return false; }
  });
  ipcMain.handle("chiz-set-autostart", (_e, on) => {
    if (!app.isPackaged) return false; // yalnızca kurulu (Setup) sürümde yazılır
    try {
      app.setLoginItemSettings({ openAtLogin: !!on, path: process.execPath, args: AUTOSTART_ARGS });
      return !!app.getLoginItemSettings({ args: AUTOSTART_ARGS }).openAtLogin;
    } catch { return false; }
  });

  // ===== Windows mikrofon düzeltici scripti =====
  ipcMain.handle("fix-mic", async () => {
    const { execFile } = require("child_process");
    const scriptPath = path.join(__dirname, "scripts", "fix-mic.ps1");
    return new Promise(resolve => {
      const ps = execFile("powershell.exe", ["-ExecutionPolicy", "Bypass", "-File", scriptPath], (err, stdout, stderr) => {
        resolve({
          success: !err,
          output: stdout || stderr || (err ? err.message : ""),
          url: scriptPath
        });
      });
    });
  });
  ipcMain.on("open-script", () => {
    shell.openPath(path.join(__dirname, "scripts"));
  });

  // ===== Sistem tepsisi =====
  // Pencere kapatılınca uygulama kapanmaz, tepside arka planda durur.
  function makeTrayPng() {
    const zlib = require("zlib");
    const w = 32, h = 32;
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) {
      const row = y * (w * 4 + 1);
      raw[row] = 0;
      for (let x = 0; x < w; x++) {
        const dx = x - 15.5, dy = y - 15.5, i = row + 1 + x * 4;
        const inside = Math.sqrt(dx * dx + dy * dy) <= 14;
        raw[i] = 255; raw[i + 1] = 92; raw[i + 2] = 147; raw[i + 3] = inside ? 255 : 0; // RGBA pembe
      }
    }
    const tbl = [];
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; tbl[n] = c >>> 0; }
    const crc32 = b => { let c = 0xffffffff; for (const x of b) c = tbl[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
      const td = Buffer.concat([Buffer.from(type), data]);
      const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
      return Buffer.concat([len, td, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))
    ]);
  }
  let tray = null, quitting = false;
  // Güncelleme kurulumu / Windows kapanışı tepsiye gizlenmeye takılmasın
  app.on("before-quit", () => { quitting = true; });
  win.on("session-end", () => { quitting = true; });
  try {
    const img = nativeImage.createFromBuffer(makeTrayPng());
    if (!img.isEmpty()) {
      tray = new Tray(img);
      tray.setToolTip("Chiz — sesli sohbet");
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: "Chiz'i göster", click: () => { win.show(); win.focus(); } },
        { type: "separator" },
        { label: "Çıkış yap", click: () => { quitting = true; app.quit(); } }
      ]));
      tray.on("double-click", () => { win.show(); win.focus(); });
    }
  } catch {}
  if (tray) win.on("close", e => { if (!quitting) { e.preventDefault(); win.hide(); } });
});
app.on("window-all-closed", () => app.quit());
