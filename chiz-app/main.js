const { app, BrowserWindow, session } = require("electron");
if (!process.env.CHIZ_URL) require("./server.js"); // uzak sunucu yoksa yerel sunucuyu başlat
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === "media"));
  const win = new BrowserWindow({ width: 1280, height: 800, backgroundColor: "#0f0c1a", title: "Chiz" });
  win.setMenuBarVisibility(false);
  win.loadURL(process.env.CHIZ_URL || "http://localhost:" + (process.env.PORT || 3000));
});
app.on("window-all-closed", () => app.quit());
