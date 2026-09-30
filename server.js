const http = require("http"), fs = require("fs"), path = require("path");
const { WebSocketServer } = require("ws");
const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, "public");
const ROOMS = ["Genel sohbet", "Oyun sesi", "Sessiz çalışma", "Film gecesi"];
let ICE_SERVERS = null; // Render'da ICE_SERVERS ortam değişkeni (JSON) ile TURN eklenir
try { if (process.env.ICE_SERVERS) ICE_SERVERS = JSON.parse(process.env.ICE_SERVERS); } catch { console.log("ICE_SERVERS geçerli bir JSON değil"); }
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };

const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split("?")[0]);
  if (url === "/") url = "/index.html";
  const file = path.join(PUB, url);
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Bulunamadı"); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const clients = new Map(); // ws -> {id, name, room, ws}
let nextId = 1;
const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
const members = r => [...clients.values()].filter(c => c.room === r);
const broadcastRooms = () => {
  const rooms = Object.fromEntries(ROOMS.map(r => [r, members(r).map(c => ({ id: c.id, name: c.name }))]));
  clients.forEach(c => send(c.ws, { t: "rooms", rooms }));
};
function leaveRoom(c) {
  if (!c.room) return;
  const r = c.room; c.room = null;
  members(r).forEach(m => send(m.ws, { t: "peer-leave", id: c.id }));
}

wss.on("connection", ws => {
  const c = { id: String(nextId++), name: "Misafir", room: null, ws };
  clients.set(ws, c);
  ws.on("message", raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === "hello") {
      c.name = String(m.name || "Misafir").trim().slice(0, 20) || "Misafir";
      send(ws, { t: "welcome", id: c.id, rooms: ROOMS, ice: ICE_SERVERS });
      broadcastRooms();
    } else if (m.t === "join" && ROOMS.includes(m.room)) {
      leaveRoom(c);
      const others = members(m.room);
      c.room = m.room;
      send(ws, { t: "joined", room: m.room, peers: others.map(o => ({ id: o.id, name: o.name })) });
      others.forEach(o => send(o.ws, { t: "peer-join", id: c.id, name: c.name }));
      broadcastRooms();
    } else if (m.t === "leave") {
      leaveRoom(c); broadcastRooms();
    } else if (m.t === "signal" && c.room) {
      const target = members(c.room).find(x => x.id === m.to);
      if (target) send(target.ws, { t: "signal", from: c.id, data: m.data });
    } else if (m.t === "share" && c.room) {
      members(c.room).filter(o => o !== c).forEach(o => send(o.ws, { t: "share", id: c.id, on: !!m.on }));
    } else if (m.t === "chat" && c.room && m.text) {
      const time = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
      members(c.room).forEach(o => send(o.ws, { t: "chat", name: c.name, text: String(m.text).slice(0, 500), time }));
    }
  });
  ws.on("close", () => { leaveRoom(c); clients.delete(ws); broadcastRooms(); });
});

server.listen(PORT, () => console.log("Chiz çalışıyor: http://localhost:" + PORT));
