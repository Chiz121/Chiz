const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const nodemailer = require("nodemailer");
const { WebSocketServer } = require("ws");
const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, "public");
const DATA_DIR = process.env.CHIZ_DATA_DIR || __dirname;
fs.mkdirSync(DATA_DIR, { recursive: true });
const APP_VERSION = require("./package.json").version;
const RELEASE_INFO = require("./public/releases.json");
const ROOMS = ["Genel sohbet", "Oyun sesi", "Sessiz çalışma", "Film gecesi"];
let ICE_SERVERS = null; // Render'da ICE_SERVERS ortam değişkeni (JSON) ile TURN eklenir
try { if (process.env.ICE_SERVERS) ICE_SERVERS = JSON.parse(process.env.ICE_SERVERS); } catch { console.log("ICE_SERVERS geçerli bir JSON değil"); }
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".wasm": "application/wasm", ".json": "application/json", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };

const ACCOUNT_FILE = path.join(DATA_DIR, "chiz-accounts.json");
const FILE_DIR = path.join(DATA_DIR, "chiz-files");
const SESSION_MS = 30 * 864e5;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const FILE_RETENTION_MS = 30 * 864e5;
const MAX_STORED_FILES = 1000;
const MAX_FILES_PER_ACCOUNT = 200;
const scrypt = require("util").promisify(crypto.scrypt);
let accounts = { users: {}, sessions: {} };
try {
  const saved = JSON.parse(fs.readFileSync(ACCOUNT_FILE, "utf8"));
  if (saved && saved.users && saved.sessions) accounts = saved;
} catch (error) {
  if (error.code !== "ENOENT") console.error("Hesap verileri okunamadı:", error.message);
}
const accountByCode = code => Object.values(accounts.users).find(user => user.code === code) || null;
function persistAccounts() {
  const temp = ACCOUNT_FILE + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify(accounts), { mode: 0o600 });
    fs.renameSync(temp, ACCOUNT_FILE);
    return true;
  } catch (error) {
    console.error("Hesap verileri yazılamadı:", error.message);
    try { fs.unlinkSync(temp); } catch {}
    return false;
  }
}
function pruneFiles() {
  if (!fs.existsSync(FILE_DIR)) return [];
  const entries = fs.readdirSync(FILE_DIR).filter(file => /^[a-f0-9]{32}\.json$/.test(file)).map(file => {
    try { return { file, meta: JSON.parse(fs.readFileSync(path.join(FILE_DIR, file), "utf8")) }; } catch { return null; }
  }).filter(Boolean).sort((a, b) => a.meta.createdAt - b.meta.createdAt);
  const counts = new Map();
  for (const entry of entries) counts.set(entry.meta.owner, (counts.get(entry.meta.owner) || 0) + 1);
  const excess = Math.max(0, entries.length - MAX_STORED_FILES);
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index], expired = Date.now() - entry.meta.createdAt > FILE_RETENTION_MS;
    const overTotal = index < excess;
    const overUser = (counts.get(entry.meta.owner) || 0) > MAX_FILES_PER_ACCOUNT;
    if (!expired && !overTotal && !overUser) continue;
    const id = entry.file.slice(0, 32);
    try { fs.unlinkSync(path.join(FILE_DIR, id)); fs.unlinkSync(path.join(FILE_DIR, entry.file)); } catch {}
    counts.set(entry.meta.owner, Math.max(0, (counts.get(entry.meta.owner) || 1) - 1));
  }
  return fs.readdirSync(FILE_DIR).filter(file => /^[a-f0-9]{32}\.json$/.test(file));
}
function validFileContent(type, data) {
  if (type === "image/png") {
    if (data.length < 45 || !data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false;
    let offset = 8, first = true;
    while (offset + 12 <= data.length) {
      const length = data.readUInt32BE(offset);
      if (length > data.length - offset - 12) return false;
      const kind = data.toString("ascii", offset + 4, offset + 8);
      if (first && (kind !== "IHDR" || length !== 13)) return false;
      if (kind === "IEND") return !first && length === 0 && offset + 12 === data.length;
      first = false;
      offset += length + 12;
    }
    return false;
  }
  if (type === "image/jpeg")
    return data.length >= 12 && data[0] === 255 && data[1] === 216 && data[2] === 255 &&
      data[data.length - 2] === 255 && data[data.length - 1] === 217;
  if (type === "image/webp")
    return data.length >= 20 && data.toString("ascii", 0, 4) === "RIFF" &&
      data.readUInt32LE(4) === data.length - 8 && data.toString("ascii", 8, 12) === "WEBP";
  if (type === "application/pdf")
    return data.length >= 16 && data.subarray(0, 5).toString("ascii") === "%PDF-" &&
      /%%EOF\s*$/.test(data.toString("latin1"));
  if (type === "text/plain") {
    if (data.includes(0)) return false;
    try { new TextDecoder("utf-8", { fatal: true }).decode(data); return true; } catch { return false; }
  }
  return false;
}
pruneFiles();
const filePruneTimer = setInterval(pruneFiles, 3600e3);
filePruneTimer.unref();
const cookieValue = (req, name) => {
  const part = String(req.headers.cookie || "").split(";").map(x => x.trim()).find(x => x.startsWith(name + "="));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : "";
};
function getAccount(req) {
  const token = cookieValue(req, "chiz_session");
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const digest = crypto.createHash("sha256").update(token).digest("hex");
  const session = accounts.sessions[digest];
  if (!session || session.expiresAt <= Date.now()) {
    if (session) { delete accounts.sessions[digest]; persistAccounts(); }
    return null;
  }
  const user = accounts.users[session.userId];
  if (!user) return null;
  Object.defineProperty(user, "sessionDigest", { value: digest, writable: true, configurable: true, enumerable: false });
  return user;
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin || !req.headers.host) return false;
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  const expectedProtocol = req.socket.encrypted || forwardedProto === "https" ? "https:" : "http:";
  try {
    const parsed = new URL(origin);
    return parsed.protocol === expectedProtocol && parsed.host.toLowerCase() === String(req.headers.host).toLowerCase();
  }
  catch { return false; }
}
function apiReply(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers });
  res.end(JSON.stringify(body));
}
function publicAccount(user) {
  return {
    id: user.id, code: user.code, username: user.username, name: user.name,
    profile: user.profile || {}, settings: user.settings || {},
    email: user.email || "", emailVerified: !!user.emailVerified,
    publicKey: user.publicKey || "", keyBackup: user.keyBackup || null
  };
}
const SMTP_HOST = String(process.env.CHIZ_SMTP_HOST || "").trim();
const SMTP_PORT = Number(process.env.CHIZ_SMTP_PORT || 587);
const SMTP_USER = String(process.env.CHIZ_SMTP_USER || "").trim();
const SMTP_PASS = String(process.env.CHIZ_SMTP_PASS || "");
const SMTP_FROM = String(process.env.CHIZ_SMTP_FROM || SMTP_USER).trim();
const SMTP_SECURE = String(process.env.CHIZ_SMTP_SECURE || "").toLowerCase() === "true";
const PUBLIC_URL = String(process.env.CHIZ_PUBLIC_URL || "").replace(/\/+$/, "");
const emailConfigured = !!(SMTP_HOST && SMTP_FROM && PUBLIC_URL);
let mailer = null;
function getMailer() {
  if (!emailConfigured) return null;
  if (!mailer) mailer = nodemailer.createTransport({
    host: SMTP_HOST, port: SMTP_PORT, secure: SMTP_SECURE,
    auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined
  });
  return mailer;
}
function normalizedEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? email.slice(0, 254) : "";
}
function tokenDigest(token) { return crypto.createHash("sha256").update(String(token)).digest("hex"); }
async function sendAccountEmail(user, purpose, token) {
  const transport = getMailer();
  if (!transport) return { ok: false, reason: "not-configured" };
  const pathName = purpose === "verify" ? "/api/account/verify-email" : "/api/auth/reset/confirm";
  const link = PUBLIC_URL + pathName + "?token=" + encodeURIComponent(token);
  const subject = purpose === "verify" ? "Chiz e-posta adresini doğrula" : "Chiz parola sıfırlama";
  const text = purpose === "verify"
    ? "Chiz hesabındaki e-posta adresini doğrulamak için şu bağlantıyı açın:\n" + link + "\n\nBağlantı 30 dakika geçerlidir."
    : "Chiz parolanı sıfırlamak için şu bağlantıyı açın:\n" + link + "\n\nBağlantı 30 dakika geçerlidir.";
  await transport.sendMail({ from: SMTP_FROM, to: user.email, subject, text });
  return { ok: true };
}
function createSession(user, req, res) {
  for (const [digest, session] of Object.entries(accounts.sessions))
    if (!session || session.expiresAt <= Date.now()) delete accounts.sessions[digest];
  const token = crypto.randomBytes(32).toString("hex");
  const digest = crypto.createHash("sha256").update(token).digest("hex");
  accounts.sessions[digest] = {
    userId: user.id,
    expiresAt: Date.now() + SESSION_MS,
    createdAt: Date.now(),
    label: String(req.headers["user-agent"] || "").slice(0, 120),
    ip: String(req.socket.remoteAddress || "").slice(0, 80)
  };
  if (!persistAccounts()) { delete accounts.sessions[digest]; return false; }
  const secure = req.socket.encrypted || String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase() === "https";
  res.setHeader("Set-Cookie", "chiz_session=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + Math.floor(SESSION_MS / 1000) + (secure ? "; Secure" : ""));
  return true;
}
const authAttempts = new Map();
const fileUploadTimes = new Map();
const dummyAuthSalt = Buffer.alloc(16, 0x5a);
function registerAttempt(req) {
  const now = Date.now(), key = req.socket.remoteAddress || "unknown";
  const recent = (authAttempts.get(key) || []).filter(ts => now - ts < 15 * 60e3);
  if (recent.length >= 20) return false;
  recent.push(now); authAttempts.set(key, recent); return true;
}
function readJson(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let data = "", size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > limit) { reject(Object.assign(new Error("İstek çok büyük."), { status: 413 })); req.destroy(); return; }
      data += chunk.toString("utf8");
    });
    req.on("end", () => {
      try { resolve(JSON.parse(data || "{}")); }
      catch { reject(Object.assign(new Error("Geçersiz JSON."), { status: 400 })); }
    });
    req.on("error", reject);
  });
}
async function handleApi(req, res, url) {
  if (req.method === "GET" && url === "/api/auth/me") {
    const user = getAccount(req);
    return apiReply(res, user ? 200 : 401, user ? { user: publicAccount(user) } : { error: "Oturum açılmamış." });
  }
  if (req.method === "GET" && url.startsWith("/api/account/verify-email")) {
    const token = new URL(url + (req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : ""), "http://localhost").searchParams.get("token") || "";
    if (!/^[a-f0-9]{64}$/.test(token)) {
      res.writeHead(400, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end("<h1>Doğrulama bağlantısı geçersiz</h1>");
    }
    const digest = tokenDigest(token);
    const user = Object.values(accounts.users).find(item => item.emailVerifyDigest === digest);
    if (!user || !user.emailVerifyExpiresAt || user.emailVerifyExpiresAt <= Date.now()) {
      res.writeHead(410, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end("<h1>Doğrulama bağlantısı süresi dolmuş</h1>");
    }
    user.emailVerified = true;
    delete user.emailVerifyDigest;
    delete user.emailVerifyExpiresAt;
    persistAccounts();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end("<h1>E-posta adresin doğrulandı</h1><p>Bu pencereyi kapatıp Chiz'e dönebilirsin.</p>");
  }
  if (req.method === "GET" && url.startsWith("/api/auth/reset/confirm")) {
    const token = new URL(req.url, "http://localhost").searchParams.get("token") || "";
    const escaped = token.replace(/[^a-f0-9]/gi, "").slice(0, 64);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    return res.end(`<!doctype html><meta charset="utf-8"><title>Chiz parola sıfırlama</title><style>body{font-family:sans-serif;max-width:420px;margin:10vh auto;padding:24px}input,button{display:block;width:100%;box-sizing:border-box;margin:10px 0;padding:10px}#status{min-height:24px}</style><h1>Yeni parola belirle</h1><input id="password" type="password" minlength="12" autocomplete="new-password"><button id="submit">Parolayı güncelle</button><p id="status"></p><script>submit.onclick=async()=>{const r=await fetch("/api/auth/reset/confirm",{method:"POST",headers:{"Content-Type":"application/json","X-Chiz-Request":"1"},body:JSON.stringify({token:${JSON.stringify(escaped)},password:password.value})});const d=await r.json();status.textContent=d.error||"Parolan güncellendi.";if(r.ok){password.disabled=true;submit.disabled=true}}</script>`);
  }
  if (req.method === "GET" && url.startsWith("/api/files/")) {
    const user = getAccount(req);
    if (!user) return apiReply(res, 401, { error: "Dosya için oturum aç." });
    const id = url.slice("/api/files/".length);
    if (!/^[a-f0-9]{32}$/.test(id)) return apiReply(res, 404, { error: "Dosya bulunamadı." });
    const file = path.join(FILE_DIR, id);
    try {
      const meta = JSON.parse(fs.readFileSync(file + ".json", "utf8"));
      if (!meta.public || !meta.room) return apiReply(res, 403, { error: "Dosyaya erişim yok." });
      if (![...clients.values()].some(client => client.account && client.account.id === user.id && client.room === meta.room))
        return apiReply(res, 403, { error: "Dosya yalnızca ilgili odaya katılmışken indirilebilir." });
      if (Date.now() - meta.createdAt > FILE_RETENTION_MS) return apiReply(res, 404, { error: "Dosyanın saklama süresi doldu." });
      const data = fs.readFileSync(file);
      res.writeHead(200, {
        "Content-Type": meta.type, "Content-Length": data.length,
        "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(meta.name),
        "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
        "Content-Security-Policy": "default-src 'none'; sandbox"
      });
      return res.end(data);
    } catch (error) {
      if (error.code !== "ENOENT") console.error("Dosya okunamadı:", error.message);
      return apiReply(res, 404, { error: "Dosya bulunamadı." });
    }
  }
  if (!url.startsWith("/api/auth/") && !url.startsWith("/api/account/") && url !== "/api/files") return false;
  if (req.method !== "POST" && req.method !== "PUT" && req.method !== "DELETE" && req.method !== "GET") {
    res.writeHead(405, { Allow: "POST, PUT, DELETE, GET" }); return res.end();
  }
  if (!sameOrigin(req) || (req.method !== "GET" && req.headers["x-chiz-request"] !== "1"))
    return apiReply(res, 403, { error: "İstek kaynağı doğrulanamadı." });
  let body;
  try { body = await readJson(req); }
  catch (error) { return apiReply(res, error.status || 400, { error: error.message }); }

  if (url === "/api/auth/register" && req.method === "POST") {
    if (!registerAttempt(req)) return apiReply(res, 429, { error: "Çok fazla deneme. Daha sonra tekrar dene." });
    const username = String(body.username || "").trim();
    const password = typeof body.password === "string" ? body.password : "";
    const name = String(body.name || username).trim().slice(0, 20);
    const email = normalizedEmail(body.email);
    if (body.email !== undefined && body.email !== "" && !email)
      return apiReply(res, 400, { error: "E-posta adresi geçersiz." });
    if (email && Object.values(accounts.users).some(user => user.email === email))
      return apiReply(res, 409, { error: "Bu e-posta adresi başka bir hesaba bağlı." });
    const requestedCode = normCode(body.code);
    if (!/^[A-Za-z0-9_]{3,24}$/.test(username) || password.length < 12 || password.length > 128 || !name)
      return apiReply(res, 400, { error: "Kullanıcı adı 3–24 karakter, parola 12–128 karakter olmalı." });
    if (Object.values(accounts.users).some(user => user.username.toLowerCase() === username.toLowerCase()))
      return apiReply(res, 409, { error: "Bu kullanıcı adı kullanılıyor." });
    if (!isCode(requestedCode) || accountByCode(requestedCode))
      return apiReply(res, 409, { error: "Chiz kodu geçersiz veya başka bir hesaba bağlı." });
    const salt = crypto.randomBytes(16);
    const hash = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    const user = {
      id: crypto.randomBytes(16).toString("hex"), code: requestedCode,
      username, name, passwordHash: "scrypt$32768$" + salt.toString("hex") + "$" + hash.toString("hex"),
      email: email || "", emailVerified: false,
      profile: {}, settings: {}, createdAt: Date.now()
    };
    accounts.users[user.id] = user;
    if (!persistAccounts()) { delete accounts.users[user.id]; return apiReply(res, 500, { error: "Hesap kaydedilemedi." }); }
    if (!createSession(user, req, res)) return apiReply(res, 500, { error: "Oturum kaydedilemedi." });
    return apiReply(res, 201, { user: publicAccount(user) });
  }
  if (url === "/api/auth/login" && req.method === "POST") {
    if (!registerAttempt(req)) return apiReply(res, 429, { error: "Çok fazla deneme. Daha sonra tekrar dene." });
    const username = String(body.username || "");
    const password = typeof body.password === "string" ? body.password : "";
    const user = Object.values(accounts.users).find(item => item.username.toLowerCase() === username.toLowerCase());
    if (!user || password.length > 128) {
      if (password.length <= 128) await scrypt(password, dummyAuthSalt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
      return apiReply(res, 401, { error: "Kullanıcı adı veya parola hatalı." });
    }
    const [, cost, saltHex, hashHex] = user.passwordHash.split("$");
    if (cost !== "32768" || !/^[a-f0-9]{32}$/.test(saltHex) || !/^[a-f0-9]{128}$/.test(hashHex))
      return apiReply(res, 500, { error: "Hesap kimlik bilgileri geçersiz." });
    const actual = await scrypt(password, Buffer.from(saltHex, "hex"), 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    if (!crypto.timingSafeEqual(actual, Buffer.from(hashHex, "hex"))) return apiReply(res, 401, { error: "Kullanıcı adı veya parola hatalı." });
    if (!createSession(user, req, res)) return apiReply(res, 500, { error: "Oturum açılamadı." });
    return apiReply(res, 200, { user: publicAccount(user) });
  }
  if (url === "/api/auth/logout" && req.method === "POST") {
    const user = getAccount(req);
    if (user) delete accounts.sessions[user.sessionDigest];
    if (!persistAccounts()) return apiReply(res, 500, { error: "Oturum kapatılamadı." });
    return apiReply(res, 200, { ok: true }, { "Set-Cookie": "chiz_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" });
  }
  if (url === "/api/auth/reset/request" && req.method === "POST") {
    if (!registerAttempt(req)) return apiReply(res, 429, { error: "Çok fazla deneme. Daha sonra tekrar dene." });
    const email = normalizedEmail(body.email);
    if (!emailConfigured) return apiReply(res, 503, { error: "SMTP e-posta servisi yapılandırılmamış.", configured: false });
    const user = email ? Object.values(accounts.users).find(item => item.email === email) : null;
    if (user) {
      const token = crypto.randomBytes(32).toString("hex");
      user.resetDigest = tokenDigest(token);
      user.resetExpiresAt = Date.now() + 30 * 60e3;
      persistAccounts();
      try { await sendAccountEmail(user, "reset", token); }
      catch (error) { console.error("Parola sıfırlama e-postası gönderilemedi:", error.message); return apiReply(res, 502, { error: "E-posta gönderilemedi. SMTP sağlayıcısı yapılandırmasını kontrol et." }); }
    }
    return apiReply(res, 200, { ok: true });
  }
  if (url === "/api/auth/reset/confirm" && req.method === "POST") {
    const token = String(body.token || "");
    const password = typeof body.password === "string" ? body.password : "";
    if (!/^[a-f0-9]{64}$/.test(token) || password.length < 12 || password.length > 128)
      return apiReply(res, 400, { error: "Sıfırlama bağlantısı veya parola geçersiz." });
    const digest = tokenDigest(token);
    const user = Object.values(accounts.users).find(item => item.resetDigest === digest);
    if (!user || !user.resetExpiresAt || user.resetExpiresAt <= Date.now())
      return apiReply(res, 410, { error: "Sıfırlama bağlantısı geçersiz veya süresi dolmuş." });
    const salt = crypto.randomBytes(16);
    const hash = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    user.passwordHash = "scrypt$32768$" + salt.toString("hex") + "$" + hash.toString("hex");
    delete user.resetDigest; delete user.resetExpiresAt;
    for (const [sessionDigest, session] of Object.entries(accounts.sessions))
      if (session.userId === user.id) delete accounts.sessions[sessionDigest];
    persistAccounts();
    return apiReply(res, 200, { ok: true });
  }
  const user = getAccount(req);
  if (!user) return apiReply(res, 401, { error: "Bu işlem için oturum aç." });
  if (url === "/api/account/profile" && req.method === "PUT") {
    if (body.settings !== undefined &&
        (!body.settings || typeof body.settings !== "object" || Array.isArray(body.settings) ||
         Buffer.byteLength(JSON.stringify(body.settings)) > 300 * 1024))
      return apiReply(res, 413, { error: "Eşitlenen ayarlar 300 KB sınırını aşıyor." });
    const profile = body.profile && typeof body.profile === "object" ? body.profile : {};
    user.name = typeof profile.name === "string" ? profile.name.trim().slice(0, 20) || user.name : user.name;
    user.profile = {
      status: ["online", "busy", "away"].includes(profile.status) ? profile.status : "online",
      color: typeof profile.color === "string" && (/^#[0-9a-fA-F]{6}$/.test(profile.color) || !profile.color) ? profile.color : "",
      avatar: typeof profile.avatar === "string" && profile.avatar.length <= 20000 && (!profile.avatar || IMG.test(profile.avatar)) ? profile.avatar : "",
      title: typeof profile.title === "string" ? profile.title.slice(0, 40) : "",
      statusMsg: typeof profile.statusMsg === "string" ? profile.statusMsg.slice(0, 60) : "",
      banner: typeof profile.banner === "string" && profile.banner.length <= 20000 && (!profile.banner || IMG.test(profile.banner)) ? profile.banner : ""
    };
    if (body.settings !== undefined) user.settings = body.settings;
    if (!persistAccounts()) return apiReply(res, 500, { error: "Profil kaydedilemedi." });
    DB.names[user.code] = user.name; DB.prof[user.code] = user.profile; saveDB();
    return apiReply(res, 200, { user: publicAccount(user) });
  }
  if (url === "/api/account/email" && req.method === "PUT") {
    const email = normalizedEmail(body.email);
    if (!email) return apiReply(res, 400, { error: "E-posta adresi geçersiz." });
    if (Object.values(accounts.users).some(item => item.id !== user.id && item.email === email))
      return apiReply(res, 409, { error: "Bu e-posta adresi başka bir hesaba bağlı." });
    user.email = email;
    user.emailVerified = false;
    delete user.emailVerifyDigest;
    delete user.emailVerifyExpiresAt;
    if (!persistAccounts()) return apiReply(res, 500, { error: "E-posta kaydedilemedi." });
    return apiReply(res, 200, { user: publicAccount(user), configured: emailConfigured });
  }
  if (url === "/api/account/email/verify/request" && req.method === "POST") {
    if (!user.email) return apiReply(res, 400, { error: "Önce bir e-posta adresi ekle." });
    if (!emailConfigured) return apiReply(res, 503, { error: "SMTP e-posta servisi yapılandırılmamış.", configured: false });
    const token = crypto.randomBytes(32).toString("hex");
    user.emailVerifyDigest = tokenDigest(token);
    user.emailVerifyExpiresAt = Date.now() + 30 * 60e3;
    persistAccounts();
    try { await sendAccountEmail(user, "verify", token); }
    catch (error) { console.error("Doğrulama e-postası gönderilemedi:", error.message); return apiReply(res, 502, { error: "E-posta gönderilemedi. SMTP sağlayıcısı yapılandırmasını kontrol et." }); }
    return apiReply(res, 200, { ok: true });
  }
  if (url === "/api/account/sessions" && req.method === "GET") {
    const now = Date.now();
    const sessions = Object.entries(accounts.sessions)
      .filter(([, session]) => session && session.userId === user.id && session.expiresAt > now)
      .map(([digest, session]) => ({
        id: digest.slice(0, 16),
        current: digest === user.sessionDigest,
        createdAt: session.createdAt || 0,
        expiresAt: session.expiresAt,
        label: session.label || "Bilinmeyen cihaz",
        ip: session.ip || ""
      }));
    return apiReply(res, 200, { sessions });
  }
  if (url === "/api/account/sessions/revoke" && req.method === "POST") {
    const id = String(body.id || "");
    if (!/^[a-f0-9]{16}$/.test(id) && id !== "all")
      return apiReply(res, 400, { error: "Oturum seçimi geçersiz." });
    let revoked = 0;
    for (const [digest, session] of Object.entries(accounts.sessions)) {
      if (session.userId === user.id && (id === "all" ? digest !== user.sessionDigest : digest.startsWith(id))) {
        delete accounts.sessions[digest]; revoked++;
      }
    }
    if (!persistAccounts()) return apiReply(res, 500, { error: "Oturumlar kapatılamadı." });
    return apiReply(res, 200, { ok: true, revoked });
  }
  if (url === "/api/account/export" && req.method === "GET") {
    const userFiles = fs.existsSync(FILE_DIR) ? fs.readdirSync(FILE_DIR).filter(file => /^[a-f0-9]{32}\.json$/.test(file)).flatMap(file => {
      try { const meta = JSON.parse(fs.readFileSync(path.join(FILE_DIR, file), "utf8")); return meta.owner === user.id ? [{ id: file.slice(0, 32), name: meta.name, type: meta.type, size: meta.size, createdAt: meta.createdAt }] : []; }
      catch { return []; }
    }) : [];
    const exportData = {
      exportedAt: new Date().toISOString(),
      account: { id: user.id, code: user.code, username: user.username, name: user.name, email: user.email || "", emailVerified: !!user.emailVerified, profile: user.profile || {}, settings: user.settings || {}, createdAt: user.createdAt },
      friends: DB.friends[user.code] || [],
      files: userFiles
    };
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": "attachment; filename*=UTF-8''chiz-account-export.json",
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"
    });
    return res.end(JSON.stringify(exportData, null, 2));
  }
  if (url === "/api/account/delete" && req.method === "POST") {
    const password = typeof body.password === "string" ? body.password : "";
    const [, cost, saltHex, hashHex] = String(user.passwordHash || "").split("$");
    if (cost !== "32768" || !/^[a-f0-9]{32}$/.test(saltHex) || !/^[a-f0-9]{128}$/.test(hashHex))
      return apiReply(res, 500, { error: "Hesap kimlik bilgileri geçersiz." });
    const actual = await scrypt(password, Buffer.from(saltHex, "hex"), 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    if (!crypto.timingSafeEqual(actual, Buffer.from(hashHex, "hex")))
      return apiReply(res, 401, { error: "Parola doğrulanmadı." });
    for (const [digest, session] of Object.entries(accounts.sessions))
      if (session.userId === user.id) delete accounts.sessions[digest];
    delete accounts.users[user.id];
    for (const [friendCode, friends] of Object.entries(DB.friends || {}))
      DB.friends[friendCode] = friends.filter(code => code !== user.code);
    delete (DB.friends || {})[user.code];
    delete (DB.requests || {})[user.code];
    for (const [code, requests] of Object.entries(DB.requests || {}))
      DB.requests[code] = requests.filter(request => request.from !== user.code);
    delete DB.names[user.code]; delete DB.prof[user.code];
    for (const role of Object.values(DB.roles || {})) {
      if (role.ownerId === user.id) role.ownerId = "";
      role.moderators = (role.moderators || []).filter(id => id !== user.id);
    }
    if (fs.existsSync(FILE_DIR)) {
      for (const file of fs.readdirSync(FILE_DIR)) {
        if (!/^[a-f0-9]{32}(?:\.json)?$/.test(file)) continue;
        try {
          if (file.endsWith(".json")) {
            const meta = JSON.parse(fs.readFileSync(path.join(FILE_DIR, file), "utf8"));
            if (meta.owner === user.id) fs.unlinkSync(path.join(FILE_DIR, file.slice(0, 32)));
          }
        } catch {}
        try { if (file.endsWith(".json")) fs.unlinkSync(path.join(FILE_DIR, file)); } catch {}
      }
    }
    for (const [key, messages] of dmHist)
      dmHist.set(key, messages.filter(message => message.ownerId !== user.id));
    for (const [room, messages] of hist)
      hist.set(room, messages.filter(message => message.authorId !== user.id));
    persistChat();
    saveDB();
    persistAccounts();
    reports = reports.filter(report => report.reporterCode !== user.code);
    persistReports();
    return apiReply(res, 200, { ok: true }, { "Set-Cookie": "chiz_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" });
  }
  if (url === "/api/account/keys" && req.method === "PUT") {
    const key = String(body.publicKey || "");
    const backup = body.keyBackup;
    if (key.length < 200 || key.length > 2000 || !/^[A-Za-z0-9+/=]+$/.test(key) ||
        !backup || backup.version !== 1 || !["salt", "iv", "ciphertext"].every(k => typeof backup[k] === "string" && backup[k].length <= 12000))
      return apiReply(res, 400, { error: "Şifreli anahtar yedeği geçersiz." });
    user.publicKey = key; user.keyBackup = backup;
    if (!persistAccounts()) return apiReply(res, 500, { error: "Şifreleme anahtarı kaydedilemedi." });
    if (DB.prof[user.code]) DB.prof[user.code].publicKey = key;
    saveDB();
    return apiReply(res, 200, { ok: true });
  }
  if (url === "/api/files" && req.method === "POST") {
    const now = Date.now();
    const attempts = (fileUploadTimes.get(user.id) || []).filter(ts => now - ts < 60_000);
    if (attempts.length >= 10) return apiReply(res, 429, { error: "Dosya yükleme sınırı: dakikada en fazla 10 dosya." });
    const room = String(body.room || "");
    const name = path.basename(String(body.name || "").replace(/\\/g, "/")).replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 120);
    const type = String(body.type || "");
    const allowed = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf", "text/plain"]);
    const encoded = String(body.data || "");
    if (!ROOMS.includes(room) || ![...clients.values()].some(client => client.account && client.account.id === user.id && client.room === room && client.roomKind === "public") ||
        !name || !allowed.has(type) || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length > Math.ceil(MAX_FILE_BYTES * 4 / 3) + 4)
      return apiReply(res, 400, { error: "Dosya türü, oda veya boyutu geçersiz." });
    const data = Buffer.from(encoded, "base64");
    if (!data.length || data.length > MAX_FILE_BYTES || data.toString("base64").replace(/=+$/, "") !== encoded.replace(/=+$/, ""))
      return apiReply(res, 400, { error: "Dosya boyutu veya kodlaması geçersiz." });
    if (!validFileContent(type, data)) return apiReply(res, 415, { error: "Dosyanın içeriği beyan edilen türle uyuşmuyor." });
    fs.mkdirSync(FILE_DIR, { recursive: true });
    let stored = pruneFiles();
    const ownedCount = stored.reduce((count, file) => {
      try { return count + (JSON.parse(fs.readFileSync(path.join(FILE_DIR, file), "utf8")).owner === user.id ? 1 : 0); } catch { return count; }
    }, 0);
    if (stored.length >= MAX_STORED_FILES || ownedCount >= MAX_FILES_PER_ACCOUNT)
      return apiReply(res, 507, { error: "Dosya saklama sınırına ulaşıldı." });
    const id = crypto.randomBytes(16).toString("hex");
    const filePath = path.join(FILE_DIR, id);
    try {
      fs.writeFileSync(filePath, data, { mode: 0o600, flag: "wx" });
      fs.writeFileSync(filePath + ".json", JSON.stringify({ owner: user.id, room, name, type, size: data.length, createdAt: Date.now(), public: true }), { mode: 0o600, flag: "wx" });
      attempts.push(now); fileUploadTimes.set(user.id, attempts);
    } catch (error) {
      try { fs.unlinkSync(filePath); fs.unlinkSync(filePath + ".json"); } catch {}
      throw error;
    }
    return apiReply(res, 201, { id, name, type, size: data.length, url: "/api/files/" + id });
  }
  return apiReply(res, 404, { error: "API bulunamadı." });
}

const server = http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(req.url.split("?")[0]); } catch { res.writeHead(400); return res.end(); }
  if (url.startsWith("/api/auth/") || url.startsWith("/api/account/") || url === "/api/files" || url.startsWith("/api/files/")) {
    return handleApi(req, res, url).then(result => {
      if (result === false) { res.writeHead(404); res.end(); }
    }).catch(error => {
      console.error("API isteği başarısız:", error.message);
      if (!res.headersSent) apiReply(res, 500, { error: "İstek tamamlanamadı." });
      else res.destroy();
    });
  }
  if (url === "/health") { res.writeHead(200, { "Content-Type": "text/plain" }); return res.end("ok"); }
  if (url === "/api/app-info") {
    if (req.method !== "GET") { res.writeHead(405, { Allow: "GET" }); return res.end(); }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ version: APP_VERSION, title: RELEASE_INFO.title, highlights: RELEASE_INFO.highlights }));
  }
  if (url === "/") url = "/index.html";
  const file = path.join(PUB, url);
  if (!file.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Bulunamadı"); }
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(file)] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-cache"
    });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, maxPayload: 64 * 1024 });
// Ölü bağlantıları temizle: 30 sn'de bir ping, cevap vermeyen kapatılır
setInterval(() => {
  wss.clients.forEach(ws => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false; try { ws.ping(); } catch {}
  });
}, 30000);
const clients = new Map(); // ws -> {id, name, room, ws}
const roomOwners = new Map();
const GROUP_FILE = path.join(DATA_DIR, "chiz-groups.json");
const groupCalls = new Map();
try {
  const stored = JSON.parse(fs.readFileSync(GROUP_FILE, "utf8"));
  if (Array.isArray(stored)) {
    stored.filter(call => call && /^[a-f0-9]{48}$/.test(call.token) && typeof call.room === "string" && typeof call.name === "string" && Number.isFinite(call.expiresAt) && call.expiresAt > Date.now())
      .slice(-100).forEach(call => groupCalls.set(call.token, call));
  }
} catch (error) {
  if (error.code !== "ENOENT") console.error("Grup davetleri okunamadı:", error.message);
}
function persistGroups() {
  const temp = GROUP_FILE + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify([...groupCalls.values()]), { mode: 0o600 });
    fs.renameSync(temp, GROUP_FILE);
    return true;
  } catch (error) {
    console.error("Grup davetleri yazılamadı:", error.message);
    try { fs.unlinkSync(temp); } catch {}
    return false;
  }
}
if (fs.existsSync(GROUP_FILE)) persistGroups();
const groupExpiryTimer = setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const [token, call] of groupCalls) {
    if (call.expiresAt <= now) { groupCalls.delete(token); changed = true; }
  }
  if (changed) persistGroups();
}, 60_000);
groupExpiryTimer.unref();
let nextId = 1;
const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
const members = r => [...clients.values()].filter(c => c.room === r);
const pub = c => ({ id: c.id, code: c.code || "", name: c.name, status: c.status, color: c.color, avatar: c.avatar, title: c.title || "", statusMsg: c.statusMsg || "", banner: c.banner || "", publicKey: c.account && c.account.publicKey || "", role: c.room ? roomRole(c, c.room) : "member" });
const roomRole = (c, room) => {
  const saved = DB.roles[room];
  if (saved && c.account) {
    if (saved.ownerId === c.account.id) return "owner";
    if ((saved.moderators || []).includes(c.account.id)) return "moderator";
  }
  if (roomOwners.get(room) === c.id) return "owner";
  return "member";
};
const canModerate = (c, room) => ["owner", "moderator"].includes(roomRole(c, room));
const messageOwner = c => c.account ? c.account.id : "";
function canEditMessage(c, message, windowMs) {
  if (!message || (c.account ? message.authorId !== c.account.id : message.uid !== c.id)) return false;
  return Date.now() - message.ts <= windowMs;
}
const broadcastRooms = () => {
  const publicRooms = Object.fromEntries(ROOMS.map(r => [r, members(r).map(pub)]));
  const online = [...clients.values()].filter(c => c.ready).map(pub);
  clients.forEach(c => {
    const rooms = { ...publicRooms };
    if (c.roomKind === "group" && c.room) rooms[c.room] = members(c.room).map(pub);
    send(c.ws, { t: "rooms", rooms, online });
  });
};
const STATUSES = ["online", "busy", "away"];
const IMG = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/;
function applyProfile(c, m) {
  if (typeof m.name === "string" && m.name.trim()) c.name = m.name.trim().slice(0, 20);
  if (STATUSES.includes(m.status)) c.status = m.status;
  if (typeof m.color === "string" && (m.color === "" || /^#[0-9a-fA-F]{6}$/.test(m.color))) c.color = m.color;
  if (typeof m.avatar === "string" && (m.avatar === "" || (m.avatar.length <= 20000 && IMG.test(m.avatar)))) c.avatar = m.avatar;
  if (typeof m.title === "string") c.title = m.title.trim().slice(0, 40);
  if (typeof m.statusMsg === "string") c.statusMsg = m.statusMsg.trim().slice(0, 60);
  if (typeof m.banner === "string" && (m.banner === "" || (m.banner.length <= 20000 && IMG.test(m.banner)))) c.banner = m.banner;
}
function leaveRoom(c) {
  flushTalk(c);
  if (!c.room) return;
  const r = c.room; c.room = null;
  const kind = c.roomKind; c.roomKind = null;
  members(r).forEach(m => send(m.ws, { t: "peer-leave", id: c.id }));
  if (roomOwners.get(r) === c.id) {
    const successor = members(r)[0];
    if (successor) {
      roomOwners.set(r, successor.id);
      if (DB.roles[r] && DB.roles[r].ownerId === (c.account && c.account.id)) {
        DB.roles[r].ownerId = successor.account ? successor.account.id : "";
        saveDB();
      }
      send(successor.ws, { t: "room-owner", room: r });
    }
    else roomOwners.delete(r);
  }
  if (kind === "group" && !members(r).length) hist.delete(r);
}
function enterRoom(c, name, kind) {
  leaveRoom(c);
  const others = members(name);
  if (kind === "group" && !others.length && !roomOwners.has(name)) roomOwners.set(name, c.id);
  c.room = name; c.roomKind = kind;
  send(c.ws, { t: "joined", room: name, owner: roomRole(c, name) === "owner", role: roomRole(c, name), peers: others.map(o => ({ id: o.id, name: o.name, talking: !!o.talkOn })) });
  send(c.ws, { t: "chat-hist", room: name, msgs: kind === "public" ? (hist.get(name) || []).slice(-50) : [], pins: kind === "public" ? DB.pinned[name] || [] : [] });
  others.forEach(o => send(o.ws, { t: "peer-join", id: c.id, name: c.name }));
  broadcastRooms();
  notifyPresence(c.code);
}

// ===== Arkadaş sistemi (chiz-friends.json dosyasında saklanır) =====
const DBF = path.join(DATA_DIR, "chiz-friends.json");
let DB = { friends: {}, requests: {}, names: {}, prof: {} };
DB.pinned = DB.pinned || {};
try { DB = Object.assign(DB, JSON.parse(fs.readFileSync(DBF, "utf8"))); } catch {}
DB.roles = DB.roles || {};
// Bayat istekleri temizle (14 günden eskiler)
{
  const old = Date.now() - 14 * 864e5;
  Object.keys(DB.requests || {}).forEach(k => { DB.requests[k] = DB.requests[k].filter(r => r.ts > old); });
}
const saveDB = () => {
  const temp = DBF + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify(DB), { mode: 0o600 });
    fs.renameSync(temp, DBF);
    return true;
  } catch (error) {
    console.error("Arkadaş/rol verileri yazılamadı:", error.message);
    try { fs.unlinkSync(temp); } catch {}
    return false;
  }
};
const byCode = new Map(); // kod -> bağlı istemciler
const normCode = c => { let s = String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); if (s.length === 8) s = s.slice(0, 4) + "-" + s.slice(4); return s.slice(0, 9); };
const isCode = c => /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(c);
const addFriend = (a, b) => { const l = DB.friends[a] = DB.friends[a] || []; if (!l.includes(b)) l.push(b); };
const dropFriend = (a, b) => { DB.friends[a] = (DB.friends[a] || []).filter(x => x !== b); };
const reqOf = (to, from) => (DB.requests[to] || []).find(r => r.from === from);
function friendsPayload(code) {
  return {
    t: "friends",
    code: code || "",
    list: (DB.friends[code] || []).map(fc => {
      const set = byCode.get(fc), oc = set && set.size ? [...set][0] : null;
      const pr = (oc ? { color: oc.color, avatar: oc.avatar, title: oc.title || "", statusMsg: oc.statusMsg || "", banner: oc.banner || "", publicKey: oc.account && oc.account.publicKey || "" } : DB.prof[fc]) || {};
      return { code: fc, name: (oc && oc.name) || DB.names[fc] || "Bilinmeyen", online: !!oc, room: (oc && oc.roomKind !== "group" && oc.room) || null, status: oc ? oc.status : "", color: pr.color || "", avatar: pr.avatar || "", title: pr.title || "", statusMsg: pr.statusMsg || "", banner: pr.banner || "", publicKey: pr.publicKey || "" };
    }),
    requests: (DB.requests[code] || []).map(r => ({ code: r.from, name: r.name, ts: r.ts }))
  };
}
const pushFriends = code => { const set = byCode.get(code); if (set) set.forEach(x => send(x.ws, friendsPayload(code))); };
const notifyPresence = code => { if (code) (DB.friends[code] || []).forEach(pushFriends); };

// ===== Oda sohbeti geçmişi ve konuşma istatistikleri =====
const CHAT_FILE = path.join(DATA_DIR, "chiz-chat.json");
const CHAT_RETENTION_MS = 30 * 864e5;
const CHAT_LIMIT_PER_ROOM = 100;
const hist = new Map(); // Public oda başına son 100 mesaj, en fazla 30 gün
try {
  const saved = JSON.parse(fs.readFileSync(CHAT_FILE, "utf8"));
  if (Array.isArray(saved.rooms)) {
    saved.rooms.filter(r => typeof r === "string" && r.trim() && r.length <= 24).forEach(r => {
      if (!ROOMS.includes(r) && ROOMS.length < 12) ROOMS.push(r);
    });
  }
  const savedHistory = saved.history && typeof saved.history === "object" ? saved.history : saved;
  for (const [room, messages] of Object.entries(savedHistory)) {
    if (!ROOMS.includes(room) || !Array.isArray(messages)) continue;
    const now = Date.now();
    const retained = messages.filter(m => m && typeof m.text === "string" && Number.isFinite(m.ts) && m.ts <= now && now - m.ts <= CHAT_RETENTION_MS).slice(-CHAT_LIMIT_PER_ROOM);
    if (retained.length) hist.set(room, retained);
  }
} catch (error) {
  if (error.code !== "ENOENT") console.error("Sohbet geçmişi okunamadı:", error.message);
}
function persistChat() {
  const saved = { rooms: ROOMS.slice(4), history: Object.fromEntries([...hist].filter(([room]) => ROOMS.includes(room))) };
  const temp = CHAT_FILE + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify(saved), { mode: 0o600 });
    fs.renameSync(temp, CHAT_FILE);
    return true;
  } catch (error) {
    console.error("Sohbet geçmişi yazılamadı:", error.message);
    try { fs.unlinkSync(temp); } catch {}
    return false;
  }
}
if (fs.existsSync(CHAT_FILE)) persistChat();
const REPORT_FILE = path.join(DATA_DIR, "chiz-reports.json");
const REPORT_RETENTION_MS = 30 * 864e5;
const MAX_REPORTS = 1000;
let reports = [];
try {
  const stored = JSON.parse(fs.readFileSync(REPORT_FILE, "utf8"));
  if (Array.isArray(stored)) reports = stored.filter(r => r && Number.isFinite(r.ts) && Date.now() - r.ts <= REPORT_RETENTION_MS).slice(-MAX_REPORTS);
} catch (error) {
  if (error.code !== "ENOENT") console.error("Raporlar okunamadı:", error.message);
}
function persistReports() {
  const temp = REPORT_FILE + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify(reports), { mode: 0o600 });
    fs.renameSync(temp, REPORT_FILE);
    return true;
  } catch (error) {
    console.error("Raporlar yazılamadı:", error.message);
    try { fs.unlinkSync(temp); } catch {}
    return false;
  }
}
if (fs.existsSync(REPORT_FILE)) persistReports();
const REPORT_REASONS = new Set(["spam", "harassment", "inappropriate", "other"]);
// DM geçmişi: "codeA|codeB" (alfabetik) -> son 50 mesaj
const dmHist = new Map();
const dmKey = (a, b) => [a, b].sort().join("|");
// DM yazıyor takibi: code -> son typing zamanı
const nowTyping = new Map();
DB.stats = DB.stats || {}; // { oda: { anahtar: saniye } }
const statKey = c => c.code || c.name;
function flushTalk(c) {
  if (!c.talkOn || !c.talkTs || !c.room) return;
  if (c.roomKind === "group") { c.talkOn = false; c.talkTs = Date.now(); return; }
  const sec = Math.min(30, (Date.now() - c.talkTs) / 1000);
  const st = DB.stats[c.room] = DB.stats[c.room] || {};
  const k = statKey(c);
  st[k] = Math.round(((st[k] || 0) + sec) * 10) / 10;
  c.talkOn = false; c.talkTs = Date.now();
  saveDB();
}

wss.on("connection", (ws, req) => {
  if (!sameOrigin(req)) { ws.close(1008, "Invalid origin"); return; }
  const account = getAccount(req);
  const c = { id: String(nextId++), name: account ? account.name : "Misafir", room: null, ws, status: "online", color: "", avatar: "", ready: false, account: account || null };
  clients.set(ws, c);
  ws.isAlive = true;
  ws.on("pong", () => { ws.isAlive = true; });
  ws.on("error", () => {});
  let chatTimes = []; // sohbet hız sınırı: 5 sn'de en fazla 6 mesaj
  let lastTyping = 0; // "yazıyor" bildirimi en fazla 1,5 sn'de bir
  let addTimes = []; // arkadaş isteği hız sınırı: 1 dk'da en fazla 5
  let reportTimes = [];
  ws.on("message", raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== "object") return;
    ws.isAlive = true;
    if (m.t === "ping") { send(ws, { t: "pong", ts: m.ts }); return; }
    if (!c.ready && m.t !== "hello") return;
    if (m.t === "hello") {
      applyProfile(c, m); c.ready = true;
      if (c.account) {
        c.name = c.account.name;
        const profile = c.account.profile || {};
        c.status = profile.status || c.status; c.color = profile.color || ""; c.avatar = profile.avatar || "";
        c.title = profile.title || ""; c.statusMsg = profile.statusMsg || ""; c.banner = profile.banner || "";
      }
      if (typeof m.sid === "string") c.sid = m.sid.slice(0, 40);
      if (c.account) {
        const cd = c.account.code;
        c.code = cd;
        if (!byCode.has(cd)) byCode.set(cd, new Set());
        byCode.get(cd).add(c);
        DB.names[cd] = c.name; DB.prof[cd] = { ...DB.prof[cd], color: c.color, avatar: c.avatar, title: c.title || "", statusMsg: c.statusMsg || "", banner: c.banner || "", publicKey: c.account.publicKey || "" }; saveDB();
        send(ws, friendsPayload(cd));
        notifyPresence(cd);
      } else if (typeof m.code === "string") {
        const cd = normCode(m.code);
        if (isCode(cd) && accountByCode(cd)) {
          send(ws, { t: "toast", text: "Bu Chiz kodu bir hesaba bağlı; giriş yapmadan kullanılamaz." });
        } else if (isCode(cd)) {
          c.code = cd;
          if (!byCode.has(cd)) byCode.set(cd, new Set());
          byCode.get(cd).add(c);
          DB.names[cd] = c.name; DB.prof[cd] = { color: c.color, avatar: c.avatar, title: c.title || "", statusMsg: c.statusMsg || "", banner: c.banner || "" }; saveDB();
          send(ws, friendsPayload(cd));
          notifyPresence(cd);
        }
      }
      send(ws, { t: "welcome", id: c.id, rooms: ROOMS, ice: ICE_SERVERS });
      broadcastRooms();
    } else if (m.t === "profile") {
      if (c.account) {
        const profile = c.account.profile || {};
        applyProfile(c, { ...profile, name: c.account.name });
        c.account.name = c.name;
        c.account.profile = { status: c.status, color: c.color, avatar: c.avatar, title: c.title || "", statusMsg: c.statusMsg || "", banner: c.banner || "" };
        persistAccounts();
      } else applyProfile(c, m);
      if (c.code) { DB.names[c.code] = c.name; DB.prof[c.code] = { color: c.color, avatar: c.avatar, title: c.title || "", statusMsg: c.statusMsg || "", banner: c.banner || "" }; saveDB(); pushFriends(c.code); notifyPresence(c.code); }
      broadcastRooms();
    } else if (m.t === "join" && ROOMS.includes(m.room)) {
      enterRoom(c, m.room, "public");
    } else if (m.t === "group-create") {
      for (const [token, call] of groupCalls) if (call.expiresAt <= Date.now()) groupCalls.delete(token);
      if (groupCalls.size >= 100) return send(ws, { t: "toast", text: "Şu anda yeni grup araması oluşturulamıyor." });
      const token = crypto.randomBytes(24).toString("hex");
      const name = "Grup araması · " + token.slice(0, 12).toUpperCase();
      const groupRoom = name;
      groupCalls.set(token, { token, room: groupRoom, name, expiresAt: Date.now() + 24 * 3600e3 });
      if (!persistGroups()) { groupCalls.delete(token); return send(ws, { t: "toast", text: "Grup davet bağlantısı güvenli biçimde kaydedilemedi." }); }
      roomOwners.set(groupRoom, c.id);
      hist.set(groupRoom, []);
      send(ws, { t: "group-created", token, room: groupRoom, name });
    } else if (m.t === "group-join" && typeof m.token === "string" && /^[a-f0-9]{48}$/.test(m.token)) {
      const call = groupCalls.get(m.token);
      if (!call || call.expiresAt <= Date.now()) {
        if (call) { groupCalls.delete(m.token); persistGroups(); }
        return send(ws, { t: "toast", text: "Bu grup daveti geçersiz veya süresi dolmuş." });
      }
      if (members(call.room).length >= 8) return send(ws, { t: "toast", text: "Grup araması 8 kişilik sınıra ulaştı." });
      if (!members(call.room).length) roomOwners.set(call.room, c.id);
      enterRoom(c, call.room, "group");
      c.groupToken = m.token;
      c.groupName = call.name;
    } else if (m.t === "room-kick" && c.room && canModerate(c, c.room) && typeof m.id === "string") {
      const target = members(c.room).find(x => x.id === m.id && x !== c);
      if (target) {
        const targetRoom = target.room;
        leaveRoom(target);
        send(target.ws, { t: "room-kicked", room: targetRoom });
        broadcastRooms();
      }
    } else if (m.t === "room-role" && c.room && roomRole(c, c.room) === "owner" && typeof m.id === "string" && ["moderator", "member"].includes(m.role)) {
      const target = members(c.room).find(x => x.id === m.id && x !== c && x.account);
      if (target && c.account) {
        const hadRoleRecord = !!DB.roles[c.room];
        const saved = DB.roles[c.room] = DB.roles[c.room] || { ownerId: c.account.id, moderators: [] };
        const previousModerators = (saved.moderators || []).slice();
        saved.moderators = (saved.moderators || []).filter(id => id !== target.account.id);
        if (m.role === "moderator") saved.moderators.push(target.account.id);
        if (!saveDB()) {
          saved.moderators = previousModerators;
          if (!hadRoleRecord) delete DB.roles[c.room];
          return send(ws, { t: "toast", text: "Rol değişikliği kaydedilemedi." });
        }
        send(target.ws, { t: "room-role", room: c.room, role: m.role });
        broadcastRooms();
      } else send(ws, { t: "toast", text: "Rol değişikliği için hedefin hesapla giriş yapmış olması gerekir." });
    } else if (m.t === "leave") {
      leaveRoom(c); broadcastRooms(); notifyPresence(c.code);
    } else if (m.t === "signal" && c.room) {
      const target = members(c.room).find(x => x.id === m.to);
      if (target) send(target.ws, { t: "signal", from: c.id, data: m.data });
    } else if (m.t === "share" && c.room) {
      members(c.room).filter(o => o !== c).forEach(o => send(o.ws, { t: "share", id: c.id, on: !!m.on, kind: m.kind === "cam" ? "cam" : "screen" }));
    } else if (m.t === "chat-file" && c.account && c.roomKind === "public" && typeof m.id === "string" && /^[a-f0-9]{32}$/.test(m.id)) {
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(FILE_DIR, m.id + ".json"), "utf8"));
        if (meta.owner !== c.account.id || meta.room !== c.room || Date.now() - meta.createdAt > 30 * 864e5)
          return send(ws, { t: "toast", text: "Bu dosya bu oda için geçerli değil." });
        const time = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
        const msg = { t: "chat", mid: crypto.randomBytes(12).toString("hex"), uid: c.id, authorId: c.account.id, sid: c.sid || "", code: c.code || "", name: c.name, text: meta.name, file: { id: m.id, name: meta.name, type: meta.type, size: meta.size }, time, ts: Date.now() };
        const h = hist.get(c.room) || [];
        const dropped = h.length >= CHAT_LIMIT_PER_ROOM ? h.shift() : null;
        h.push(msg);
        hist.set(c.room, h);
        if (!persistChat()) {
          h.pop(); if (dropped) h.unshift(dropped);
          return send(ws, { t: "toast", text: "Dosya oda geçmişine kaydedilemedi." });
        }
        members(c.room).forEach(o => send(o.ws, msg));
      } catch (error) {
        if (error.code !== "ENOENT") console.error("Oda dosyası okunamadı:", error.message);
        send(ws, { t: "toast", text: "Dosya bulunamadı." });
      }
    } else if (m.t === "chat" && c.room && typeof m.text === "string" && m.text.trim()) {
      const now = Date.now();
      chatTimes = chatTimes.filter(t => now - t < 5000);
      if (chatTimes.length >= 6) return;
      chatTimes.push(now);
      const time = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
      const mid = crypto.randomBytes(12).toString("hex");
      const reply = (m.reply && typeof m.reply === "object" && typeof m.reply.text === "string" && m.reply.text.trim())
        ? { name: String(m.reply.name || "Bilinmeyen").slice(0, 20), text: String(m.reply.text).slice(0, 120), uid: String(m.reply.uid || "").slice(0, 12), sid: String(m.reply.sid || "").slice(0, 40) }
        : null;
      const msg = { t: "chat", mid, uid: c.id, authorId: messageOwner(c), sid: c.sid || "", code: c.code || "", name: c.name, text: String(m.text).slice(0, 500), time, ts: Date.now() };
      if (reply) msg.reply = reply;
      const h = hist.get(c.room) || [];
      const dropped = h.length >= CHAT_LIMIT_PER_ROOM ? h.shift() : null;
      h.push(msg);
      hist.set(c.room, h);
      if (c.roomKind === "public" && !persistChat()) {
        h.pop(); if (dropped) h.unshift(dropped);
        return send(ws, { t: "toast", text: "Mesaj oda geçmişine kaydedilemedi." });
      }
      members(c.room).forEach(o => send(o.ws, msg));
    } else if (m.t === "chat-edit" && c.room && typeof m.mid === "string" && typeof m.text === "string" && m.text.trim()) {
      const h = hist.get(c.room) || [];
      const msg = h.find(x => x.mid === m.mid);
      if (msg && canEditMessage(c, msg, 15 * 60e3)) {
        const previousText = msg.text, previousEditedAt = msg.editedAt;
        msg.text = String(m.text).trim().slice(0, 500); msg.editedAt = Date.now();
        if (c.roomKind === "public" && !persistChat()) {
          msg.text = previousText; msg.editedAt = previousEditedAt;
          return send(ws, { t: "toast", text: "Düzenleme kaydedilemedi." });
        }
        members(c.room).forEach(o => send(o.ws, { ...msg }));
      } else send(ws, { t: "toast", text: "Bu mesajı düzenleme yetkin yok veya süre doldu." });
    } else if (m.t === "chat-del" && c.room) {
      const h = hist.get(c.room) || [];
      const i = h.findIndex(x => x.mid === m.mid && (canModerate(c, c.room) || canEditMessage(c, x, 60 * 60e3)));
      if (i >= 0) {
        const [removed] = h.splice(i, 1);
        const previousPins = DB.pinned[c.room] || [];
        DB.pinned[c.room] = previousPins.filter(mid => mid !== m.mid);
        if ((c.roomKind === "public" && !persistChat()) || !saveDB()) {
          h.splice(i, 0, removed); DB.pinned[c.room] = previousPins;
          if (c.roomKind === "public") persistChat();
          saveDB();
          return send(ws, { t: "toast", text: "Mesaj silme işlemi kaydedilemedi." });
        }
        members(c.room).forEach(o => send(o.ws, { t: "chat-del", mid: m.mid }));
      }
      else send(ws, { t: "toast", text: "Bu mesajı silme yetkin yok veya süre doldu." });
    } else if (m.t === "chat-pin" && c.roomKind === "public" && typeof m.mid === "string") {
      const msg = (hist.get(c.room) || []).find(x => x.mid === m.mid);
      if (msg && (canModerate(c, c.room) || canEditMessage(c, msg, Number.MAX_SAFE_INTEGER))) {
        const previousPins = DB.pinned[c.room] || [];
        const pins = DB.pinned[c.room] = previousPins.slice();
        if (!pins.includes(m.mid)) pins.push(m.mid);
        if (!saveDB()) { DB.pinned[c.room] = previousPins; return send(ws, { t: "toast", text: "Sabitleme kaydedilemedi." }); }
        members(c.room).forEach(o => send(o.ws, { t: "chat-pin", mid: m.mid, pinned: true }));
      } else send(ws, { t: "toast", text: "Yalnızca mesaj sahibi veya oda moderatörü sabitleyebilir." });
    } else if (m.t === "chat-unpin" && c.roomKind === "public" && typeof m.mid === "string") {
      const msg = (hist.get(c.room) || []).find(x => x.mid === m.mid);
      if (msg && (canModerate(c, c.room) || canEditMessage(c, msg, Number.MAX_SAFE_INTEGER))) {
        const previousPins = DB.pinned[c.room] || [];
        DB.pinned[c.room] = previousPins.filter(mid => mid !== m.mid);
        if (!saveDB()) { DB.pinned[c.room] = previousPins; return send(ws, { t: "toast", text: "Sabitleme kaldırılamadı." }); }
        members(c.room).forEach(o => send(o.ws, { t: "chat-pin", mid: m.mid, pinned: false }));
      } else send(ws, { t: "toast", text: "Yalnızca mesaj sahibi veya oda moderatörü kaldırabilir." });
    } else if (m.t === "talking" && c.room) {
      const on = !!m.on;
      if (c.talkOn !== on) {
        flushTalk(c);
        c.talkOn = on;
        c.talkTs = Date.now();
        members(c.room).filter(o => o !== c).forEach(o => send(o.ws, { t: "talking", id: c.id, on }));
      }
    } else if (m.t === "room-stats" && c.room) {
      const st = DB.stats[c.room] || {};
      const rows = Object.entries(st).map(([k, sec]) => ({ name: DB.names[k] || k, sec }))
        .sort((a, b) => b.sec - a.sec).slice(0, 8);
      send(ws, { t: "room-stats", room: c.room, rows });
    } else if (m.t === "typing" && c.room) {
      const n = Date.now();
      if (n - lastTyping >= 1500) {
        lastTyping = n;
        members(c.room).filter(o => o !== c).forEach(o => send(o.ws, { t: "typing", id: c.id }));
      }
    } else if (m.t === "report" && c.room && typeof m.targetId === "string" && REPORT_REASONS.has(m.reason)) {
      const now = Date.now();
      reportTimes = reportTimes.filter(t => now - t < 3600e3);
      if (reportTimes.length >= 5) return send(ws, { t: "toast", text: "Saatlik rapor sınırına ulaştın." });
      const target = members(c.room).find(x => x.id === m.targetId && x !== c);
      if (!target) return send(ws, { t: "toast", text: "Raporlanacak kullanıcı artık bu odada değil." });
      const message = typeof m.mid === "string" ? (hist.get(c.room) || []).find(x => x.mid === m.mid && x.uid === target.id) : null;
      if (m.mid && !message) return send(ws, { t: "toast", text: "Raporlanan mesaj bu odada bulunamadı." });
      reportTimes.push(now);
      reports.push({
        id: crypto.randomBytes(12).toString("hex"),
        ts: now,
        room: c.roomKind === "group" ? "private group call" : c.room,
        reporterCode: c.code || "",
        targetCode: target.code || "",
        targetName: target.name,
        reason: m.reason,
        message: message ? String(message.text).slice(0, 500) : ""
      });
      reports = reports.filter(r => now - r.ts <= REPORT_RETENTION_MS).slice(-MAX_REPORTS);
      if (persistReports()) send(ws, { t: "toast", text: "Raporun sunucuya iletildi." });
      else send(ws, { t: "toast", text: "Rapor şu anda sunucuya kaydedilemedi." });
    } else if (m.t === "create-room" && typeof m.name === "string") {
      const nm = m.name.trim().replace(/\s+/g, " ").slice(0, 24);
      if (nm && ROOMS.length < 12 && !ROOMS.includes(nm)) {
        ROOMS.push(nm); roomOwners.set(nm, c.id);
        if (c.account) DB.roles[nm] = { ownerId: c.account.id, moderators: [] };
        if (!persistChat() || (c.account && !saveDB())) {
          ROOMS.pop(); roomOwners.delete(nm); delete DB.roles[nm];
          persistChat(); saveDB();
          return send(ws, { t: "toast", text: "Yeni oda güvenli biçimde kaydedilemedi." });
        }
        broadcastRooms();
      }
    } else if (m.t === "friend-add" && c.code) {
      const now = Date.now();
      addTimes = addTimes.filter(t => now - t < 60000);
      const tc = normCode(m.code);
      if (addTimes.length >= 5) send(ws, { t: "toast", text: "Çok hızlısın, bir dakika sonra tekrar dene." });
      else if (!isCode(tc)) send(ws, { t: "toast", text: "Geçersiz kod. Örnek: K7QW-2M4X" });
      else if (tc === c.code) send(ws, { t: "toast", text: "Bu senin kendi kodun :)" });
      else if ((DB.friends[c.code] || []).includes(tc)) send(ws, { t: "toast", text: "Zaten arkadaşsınız." });
      else if (reqOf(c.code, tc)) {
        // Karşı taraf daha önce istek atmışsa ikisi de kabul etmiş sayılır
        DB.requests[c.code] = (DB.requests[c.code] || []).filter(r => r.from !== tc);
        addFriend(tc, c.code); addFriend(c.code, tc); saveDB();
        pushFriends(tc); pushFriends(c.code);
        send(ws, { t: "toast", text: "Arkadaşlık kabul edildi!" });
      } else {
        addTimes.push(now);
        DB.requests[tc] = DB.requests[tc] || [];
        if (!reqOf(tc, c.code)) DB.requests[tc].push({ from: c.code, name: c.name, ts: now });
        saveDB(); pushFriends(tc);
        const set = byCode.get(tc);
        if (set) set.forEach(x => send(x.ws, { t: "friend-req", name: c.name, code: c.code }));
        send(ws, { t: "toast", text: set && set.size ? "İstek gönderildi." : "İstek gönderildi (kişi çevrimdışı, gelince görür)." });
      }
    } else if (m.t === "friend-accept" && c.code) {
      const tc = normCode(m.code);
      if (reqOf(c.code, tc)) {
        DB.requests[c.code] = (DB.requests[c.code] || []).filter(r => r.from !== tc);
        DB.requests[tc] = (DB.requests[tc] || []).filter(r => r.from !== c.code);
        addFriend(tc, c.code); addFriend(c.code, tc); saveDB();
        pushFriends(tc); pushFriends(c.code);
        const set = byCode.get(tc);
        if (set) set.forEach(x => send(x.ws, { t: "friend-req-done", name: c.name }));
      }
    } else if (m.t === "friend-decline" && c.code) {
      DB.requests[c.code] = (DB.requests[c.code] || []).filter(r => r.from !== normCode(m.code));
      saveDB(); pushFriends(c.code);
    } else if (m.t === "friend-remove" && c.code) {
      const tc = normCode(m.code);
      dropFriend(c.code, tc); dropFriend(tc, c.code); saveDB();
      pushFriends(c.code); pushFriends(tc);
    } else if (m.t === "dm" && c.code && typeof m.to === "string" && (typeof m.text === "string" || m.cipher)) {
      const tc = normCode(m.to);
      if (!isCode(tc)) return;
      const targetAccount = accountByCode(tc);
      if (!c.account && targetAccount)
        return send(ws, { t: "toast", text: "Bu kullanıcı hesabıyla giriş yapmadan özel mesaj gönderemezsin." });
      if (c.account && (!targetAccount || !c.account.publicKey || !targetAccount.publicKey || !DB.friends[c.code]?.includes(tc) || !DB.friends[tc]?.includes(c.code)))
        return send(ws, { t: "toast", text: "Şifreli mesajlar için iki tarafın da hesapla giriş yapmış ve arkadaş olması gerekir." });
      if (c.account && (!m.cipher || m.cipher.v !== 1 || typeof m.cipher.keys !== "object" ||
          typeof m.cipher.keys[c.code] !== "string" || typeof m.cipher.keys[tc] !== "string" ||
          typeof m.cipher.iv !== "string" || typeof m.cipher.ciphertext !== "string" ||
          JSON.stringify(m.cipher).length > 16000 || m.text))
        return send(ws, { t: "toast", text: "Hesap mesajları yalnızca uçtan uca şifreli gönderilebilir." });
      if (!c.account && (typeof m.text !== "string" || !m.text.trim())) return;
      const text = c.account ? "" : m.text.trim().slice(0, 500);
      const time = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
      const msg = { t: "dm", mid: "dm" + crypto.randomBytes(12).toString("hex"), from: c.code, to: tc, fromName: c.name, text, legacy: !c.account, time, ts: Date.now() };
      if (c.account) { msg.cipher = m.cipher; msg.ownerId = c.account.id; }
      else msg.authorSocketId = c.id;
      // Geçmişe ekle
      const key = dmKey(c.code, tc);
      const h = dmHist.get(key) || [];
      h.push(msg); if (h.length > 50) h.shift();
      dmHist.set(key, h);
      // Hedefe ilet
      const set = byCode.get(tc);
      if (set) set.forEach(x => send(x.ws, msg));
      // Gönderen de görsün (çok cihaz varsa)
      const mySet = byCode.get(c.code);
      if (mySet) mySet.forEach(x => send(x.ws, msg));
    } else if (m.t === "dm-hist" && c.code && typeof m.to === "string") {
      const tc = normCode(m.to);
      if (!isCode(tc)) return;
      if (c.account && (!DB.friends[c.code]?.includes(tc) || !DB.friends[tc]?.includes(c.code)))
        return send(ws, { t: "dm-hist", to: tc, msgs: [] });
      const key = dmKey(c.code, tc);
      const history = (dmHist.get(key) || []).filter(message => !c.account || !message.ownerId || message.from === c.code || message.to === c.code);
      send(ws, { t: "dm-hist", to: tc, msgs: history.slice(-50) });
    } else if ((m.t === "dm-edit" || m.t === "dm-del") && c.code && typeof m.mid === "string") {
      const history = [...dmHist.values()].find(list => list.some(message => message.mid === m.mid));
      const index = history ? history.findIndex(message => message.mid === m.mid) : -1;
      const message = index >= 0 ? history[index] : null;
      const owner = message && (c.account ? message.ownerId === c.account.id : message.authorSocketId === c.id);
      if (!message || !owner || Date.now() - message.ts > 15 * 60e3)
        return send(ws, { t: "toast", text: "Bu özel mesajı değiştirme yetkin yok veya süre doldu." });
      if (m.t === "dm-del") {
        history.splice(index, 1);
        const recipients = new Set([message.from, message.to]);
        recipients.forEach(code => (byCode.get(code) || []).forEach(client => send(client.ws, { t: "dm-del", mid: message.mid })));
      } else {
        if (!c.account || !m.cipher || m.cipher.v !== 1 || typeof m.cipher.keys !== "object" ||
            typeof m.cipher.keys[c.code] !== "string" || typeof m.cipher.keys[message.to] !== "string" ||
            JSON.stringify(m.cipher).length > 16000 || m.text)
          return send(ws, { t: "toast", text: "Düzenleme yalnızca şifreli hesap mesajları için kullanılabilir." });
        message.cipher = m.cipher; message.editedAt = Date.now();
        const recipients = new Set([message.from, message.to]);
        recipients.forEach(code => (byCode.get(code) || []).forEach(client => send(client.ws, message)));
      }
    } else if (m.t === "invite" && c.code && c.room && typeof m.to === "string") {
      const tc = normCode(m.to);
      if (!isCode(tc)) return;
      const set = byCode.get(tc);
      if (set) set.forEach(x => send(x.ws, { t: "invite", from: c.code, fromName: c.name, room: c.room }));
    } else if (m.t === "dm-react" && c.code && typeof m.mid === "string" && typeof m.to === "string" && typeof m.emoji === "string") {
      const tc = normCode(m.to);
      if (!isCode(tc)) return;
      const set = byCode.get(tc);
      if (set) set.forEach(x => send(x.ws, { t: "dm-react", mid: m.mid, from: c.code, emoji: m.emoji }));
      // Diğer cihadaki kendine de ilet
      const mySet = byCode.get(c.code);
      if (mySet) mySet.forEach(x => { if (x !== c) send(x.ws, { t: "dm-react", mid: m.mid, from: c.code, emoji: m.emoji }); });
    } else if (m.t === "dm-typing" && c.code && typeof m.to === "string") {
      const tc = normCode(m.to);
      if (!isCode(tc)) return;
      const last = nowTyping.get(c.code) || 0;
      if (Date.now() - last < 1000) return; // en fazla 1 sn'de bir
      nowTyping.set(c.code, Date.now());
      const set = byCode.get(tc);
      if (set) set.forEach(x => send(x.ws, { t: "dm-typing", from: c.code, fromName: c.name }));
    }
  });
  ws.on("close", () => {
    leaveRoom(c); clients.delete(ws);
    if (c.code) {
      const set = byCode.get(c.code);
      if (set) { set.delete(c); if (!set.size) byCode.delete(c.code); }
      notifyPresence(c.code);
      nowTyping.delete(c.code);
    }
    broadcastRooms();
  });
});

server.listen(PORT, () => {
  console.log("Chiz çalışıyor: http://localhost:" + PORT);
  // Yerelde (Windows) sunucu açılınca tarayıcıyı da başlat; Electron/Render'da atl
  if (process.platform === "win32" && !process.versions.electron && !process.env.CHIZ_NO_BROWSER) {
    try {
      require("child_process").spawn("cmd", ["/c", "start", "", "http://localhost:" + PORT], { detached: true, stdio: "ignore" }).unref();
    } catch {}
  }
});
