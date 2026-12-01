const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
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

const server = http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(req.url.split("?")[0]); } catch { res.writeHead(400); return res.end(); }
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
const pub = c => ({ id: c.id, code: c.code || "", name: c.name, status: c.status, color: c.color, avatar: c.avatar, title: c.title || "", statusMsg: c.statusMsg || "", banner: c.banner || "" });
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
      send(successor.ws, { t: "room-owner", room: r });
    }
    else roomOwners.delete(r);
  }
  if (kind === "group" && !members(r).length) hist.delete(r);
}
function enterRoom(c, name, kind) {
  leaveRoom(c);
  const others = members(name);
  c.room = name; c.roomKind = kind;
  send(c.ws, { t: "joined", room: name, owner: roomOwners.get(name) === c.id, peers: others.map(o => ({ id: o.id, name: o.name, talking: !!o.talkOn })) });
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
// Bayat istekleri temizle (14 günden eskiler)
{
  const old = Date.now() - 14 * 864e5;
  Object.keys(DB.requests || {}).forEach(k => { DB.requests[k] = DB.requests[k].filter(r => r.ts > old); });
}
const saveDB = () => { try { fs.writeFileSync(DBF, JSON.stringify(DB)); } catch {} };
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
      const pr = (oc ? { color: oc.color, avatar: oc.avatar, title: oc.title || "", statusMsg: oc.statusMsg || "", banner: oc.banner || "" } : DB.prof[fc]) || {};
      return { code: fc, name: (oc && oc.name) || DB.names[fc] || "Bilinmeyen", online: !!oc, room: (oc && oc.roomKind !== "group" && oc.room) || null, status: oc ? oc.status : "", color: pr.color || "", avatar: pr.avatar || "", title: pr.title || "", statusMsg: pr.statusMsg || "", banner: pr.banner || "" };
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

wss.on("connection", ws => {
  const c = { id: String(nextId++), name: "Misafir", room: null, ws, status: "online", color: "", avatar: "", ready: false };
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
      if (typeof m.sid === "string") c.sid = m.sid.slice(0, 40);
      if (typeof m.code === "string") {
        const cd = normCode(m.code);
        if (isCode(cd)) {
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
      applyProfile(c, m);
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
    } else if (m.t === "room-kick" && c.room && roomOwners.get(c.room) === c.id && typeof m.id === "string") {
      const target = members(c.room).find(x => x.id === m.id && x !== c);
      if (target) {
        const targetRoom = target.room;
        leaveRoom(target);
        send(target.ws, { t: "room-kicked", room: targetRoom });
        broadcastRooms();
      }
    } else if (m.t === "leave") {
      leaveRoom(c); broadcastRooms(); notifyPresence(c.code);
    } else if (m.t === "signal" && c.room) {
      const target = members(c.room).find(x => x.id === m.to);
      if (target) send(target.ws, { t: "signal", from: c.id, data: m.data });
    } else if (m.t === "share" && c.room) {
      members(c.room).filter(o => o !== c).forEach(o => send(o.ws, { t: "share", id: c.id, on: !!m.on, kind: m.kind === "cam" ? "cam" : "screen" }));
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
      const msg = { t: "chat", mid, uid: c.id, sid: c.sid || "", code: c.code || "", name: c.name, text: String(m.text).slice(0, 500), time, ts: Date.now() };
      if (reply) msg.reply = reply;
      const h = hist.get(c.room) || [];
      h.push(msg); if (h.length > 100) h.shift();
      hist.set(c.room, h);
      if (c.roomKind === "public" && !persistChat()) send(ws, { t: "toast", text: "Mesaj gönderildi ancak sunucu sohbet geçmişine kaydedemedi." });
      members(c.room).forEach(o => send(o.ws, msg));
    } else if (m.t === "chat-del" && c.room) {
      const h = hist.get(c.room) || [];
      const i = h.findIndex(x => x.mid === m.mid && x.uid === c.id);
      if (i >= 0) { h.splice(i, 1); if (c.roomKind === "public") persistChat(); members(c.room).forEach(o => send(o.ws, { t: "chat-del", mid: m.mid })); }
    } else if (m.t === "chat-pin" && c.roomKind === "public" && typeof m.mid === "string") {
      const msg = (hist.get(c.room) || []).find(x => x.mid === m.mid);
      if (msg) {
        const pins = DB.pinned[c.room] = DB.pinned[c.room] || [];
        if (!pins.includes(m.mid)) pins.push(m.mid);
        saveDB();
        members(c.room).forEach(o => send(o.ws, { t: "chat-pin", mid: m.mid, pinned: true }));
      }
    } else if (m.t === "chat-unpin" && c.roomKind === "public" && typeof m.mid === "string") {
      const pins = DB.pinned[c.room] = (DB.pinned[c.room] || []).filter(mid => mid !== m.mid);
      saveDB();
      members(c.room).forEach(o => send(o.ws, { t: "chat-pin", mid: m.mid, pinned: false }));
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
      if (nm && ROOMS.length < 12 && !ROOMS.includes(nm)) { ROOMS.push(nm); roomOwners.set(nm, c.id); persistChat(); broadcastRooms(); }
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
    } else if (m.t === "dm" && c.code && typeof m.to === "string" && typeof m.text === "string" && m.text.trim()) {
      const tc = normCode(m.to);
      if (!isCode(tc)) return;
      const text = m.text.trim().slice(0, 500);
      const time = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
      const msg = { t: "dm", mid: "dm" + crypto.randomBytes(12).toString("hex"), from: c.code, fromName: c.name, text, time };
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
      const key = dmKey(c.code, tc);
      send(ws, { t: "dm-hist", to: tc, msgs: (dmHist.get(key) || []).slice(-50) });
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
