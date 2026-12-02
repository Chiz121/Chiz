const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const WebSocket = require("ws");

const root = path.join(__dirname, "..");

async function unusedPort() {
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, "127.0.0.1", resolve));
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  return port;
}

async function startServer(dataDir) {
  const port = await unusedPort();
  const child = spawn(process.execPath, [path.join(root, "server.js")], {
    cwd: root,
    env: { ...process.env, PORT: String(port), CHIZ_DATA_DIR: dataDir, CHIZ_NO_BROWSER: "1" },
    stdio: ["ignore", "ignore", "pipe"]
  });
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { errors += chunk; });
  for (let attempt = 0; attempt < 60; attempt++) {
    if (child.exitCode !== null) throw new Error("Server exited before becoming ready: " + errors);
    try {
      const response = await fetch("http://127.0.0.1:" + port + "/health");
      if (response.ok) return { child, port };
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  child.kill();
  throw new Error("Server did not become ready: " + errors);
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  await new Promise(resolve => {
    child.once("exit", resolve);
    child.kill();
  });
}

function openClient(port, code) {
  const ws = new WebSocket("ws://127.0.0.1:" + port, { origin: "http://127.0.0.1:" + port });
  const messages = [];
  const received = [];
  const waiters = [];
  ws.on("message", data => {
    const message = JSON.parse(data.toString());
    messages.push(message);
    received.push(message);
    for (let index = waiters.length - 1; index >= 0; index--) {
      if (!waiters[index].predicate(message)) continue;
      const [{ resolve, timer }] = waiters.splice(index, 1);
      clearTimeout(timer);
      resolve(message);
    }
  });
  ws.on("open", () => ws.send(JSON.stringify({ t: "hello", name: code, code })));
  const waitFor = (predicate, timeout = 4000) => {
    const found = messages.findIndex(predicate);
    if (found >= 0) return Promise.resolve(messages.splice(found, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate,
        resolve,
        timer: setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          const recent = received.slice(-10).map(({ t, room, text }) => ({ t, room, text }));
          reject(new Error("Timed out waiting for " + predicate.toString() + "; received: " + JSON.stringify(recent)));
        }, timeout)
      };
      waiters.push(waiter);
    });
  };
  const ready = waitFor(message => message.t === "welcome");
  return { ws, waitFor, ready, received };
}

function send(ws, message) {
  ws.send(JSON.stringify(message));
}

async function join(client, room) {
  const joined = client.waitFor(message => message.t === "joined" && message.room === room);
  const history = client.waitFor(message => message.t === "chat-hist" && message.room === room);
  send(client.ws, { t: "join", room });
  return Promise.all([joined, history]);
}

async function closeClient(client) {
  if (client.ws.readyState === WebSocket.CLOSED) return;
  await new Promise(resolve => {
    client.ws.once("close", resolve);
    client.ws.close();
  });
}

test("public history and group invitations persist safely across server restarts", async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "chiz-data-"));
  let server = await startServer(dataDir);
  let clients = [];
  t.after(async () => {
    await Promise.all(clients.map(closeClient));
    await stopServer(server.child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const first = openClient(server.port, "AA11-BB22");
  const second = openClient(server.port, "CC33-DD44");
  clients = [first, second];
  const [firstWelcome, secondWelcome] = await Promise.all([first.ready, second.ready]);
  const room = "Genel sohbet";
  await Promise.all([join(first, room), join(second, room)]);

  const publicMessage = first.waitFor(message => message.t === "chat" && message.text === "persisted public message");
  send(first.ws, { t: "chat", text: "persisted public message" });
  const posted = await publicMessage;
  await second.waitFor(message => message.t === "chat" && message.mid === posted.mid);
  const reportResult = second.waitFor(message => message.t === "toast" && message.text.includes("Raporun"));
  send(second.ws, { t: "report", targetId: firstWelcome.id, mid: posted.mid, reason: "spam" });
  await reportResult;
  const savedReports = JSON.parse(fs.readFileSync(path.join(dataDir, "chiz-reports.json"), "utf8"));
  assert.equal(savedReports.length, 1);
  assert.equal(savedReports[0].message, "persisted public message");
  assert.equal(savedReports[0].targetCode, "AA11-BB22");
  const directMessage = second.waitFor(message => message.t === "dm" && message.text === "private dm only");
  send(first.ws, { t: "dm", to: "CC33-DD44", text: "private dm only" });
  await directMessage;
  assert.equal(fs.readFileSync(path.join(dataDir, "chiz-chat.json"), "utf8").includes("private dm only"), false);

  const created = first.waitFor(message => message.t === "group-created");
  send(first.ws, { t: "group-create" });
  const invite = await created;
  assert.match(invite.token, /^[a-f0-9]{48}$/);
  const ownerJoined = first.waitFor(message => message.t === "joined" && message.room === invite.name);
  send(first.ws, { t: "group-join", token: invite.token });
  assert.equal((await ownerJoined).owner, true);
  const memberJoined = second.waitFor(message => message.t === "joined" && message.room === invite.name);
  send(second.ws, { t: "group-join", token: invite.token });
  await memberJoined;

  const outsider = openClient(server.port, "EE55-FF66");
  clients.push(outsider);
  await outsider.ready;
  const outsiderRooms = await outsider.waitFor(message => message.t === "rooms");
  assert.equal(Object.keys(outsiderRooms.rooms).includes(invite.name), false);

  const privateMessage = second.waitFor(message => message.t === "chat" && message.text === "private call only");
  send(first.ws, { t: "chat", text: "private call only" });
  await privateMessage;
  const chatFile = fs.readFileSync(path.join(dataDir, "chiz-chat.json"), "utf8");
  assert.equal(chatFile.includes("private call only"), false);
  assert.equal(fs.readFileSync(path.join(dataDir, "chiz-groups.json"), "utf8").includes(invite.token), true);

  const kicked = second.waitFor(message => message.t === "room-kicked");
  send(first.ws, { t: "room-kick", id: secondWelcome.id });
  assert.equal((await kicked).room, invite.name);
  const restoredMember = second.waitFor(message => message.t === "joined" && message.room === invite.name);
  send(second.ws, { t: "group-join", token: invite.token });
  await restoredMember;
  const ownerTransfer = second.waitFor(message => message.t === "room-owner" && message.room === invite.name);
  send(first.ws, { t: "leave" });
  await ownerTransfer;

  await Promise.all(clients.map(closeClient));
  clients = [];
  await stopServer(server.child);
  server = await startServer(dataDir);
  const restored = openClient(server.port, "GG77-HH88");
  clients.push(restored);
  await restored.ready;
  const [, restoredHistory] = await join(restored, room);
  assert.ok(restoredHistory.msgs.some(message => message.text === "persisted public message"));

  const restoredGroup = restored.waitFor(message => message.t === "joined" && message.room === invite.name);
  send(restored.ws, { t: "group-join", token: invite.token });
  assert.equal((await restoredGroup).owner, true);
});

test("raised hands are room-scoped, visible in join snapshots, and rate-limited", async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "chiz-hands-"));
  const server = await startServer(dataDir);
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.map(closeClient));
    await stopServer(server.child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const first = openClient(server.port, "AA11-BB22");
  const second = openClient(server.port, "CC33-DD44");
  const outsider = openClient(server.port, "EE55-FF66");
  clients.push(first, second, outsider);
  const [firstWelcome, , outsiderWelcome] = await Promise.all([first.ready, second.ready, outsider.ready]);
  const room = "Genel sohbet";
  await Promise.all([join(first, room), join(second, room)]);

  const firstRaised = first.waitFor(message => message.t === "hand-raised" && message.id === firstWelcome.id);
  const secondRaised = second.waitFor(message => message.t === "hand-raised" && message.id === firstWelcome.id);
  send(first.ws, { t: "hand-raise", on: true });
  assert.equal((await firstRaised).on, true);
  assert.equal((await secondRaised).on, true);

  const joined = outsider.waitFor(message => message.t === "joined" && message.room === room);
  const history = outsider.waitFor(message => message.t === "chat-hist" && message.room === room);
  const joinedRoomState = outsider.waitFor(message => message.t === "rooms" && message.rooms[room] && message.rooms[room].some(user => user.id === firstWelcome.id && user.raisedHand === true));
  send(outsider.ws, { t: "join", room });
  const snapshot = await joined;
  await history;
  const outsiderView = await joinedRoomState;
  assert.equal(snapshot.peers.find(peer => peer.id === firstWelcome.id).raisedHand, true);
  assert.equal(outsiderView.online.find(user => user.id === firstWelcome.id).raisedHand, undefined);

  const outsideRoomList = outsider.waitFor(message => message.t === "rooms" && message.rooms[room] && message.rooms[room].some(user => user.id === firstWelcome.id && user.raisedHand === undefined));
  send(outsider.ws, { t: "leave" });
  assert.equal((await outsideRoomList).rooms[room].find(user => user.id === firstWelcome.id).raisedHand, undefined);
  send(outsider.ws, { t: "hand-raise", on: true });
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal([first, second].some(client => client.received.some(message => message.t === "hand-raised" && message.id === outsiderWelcome.id)), false);

  const throttled = first.waitFor(message => message.t === "toast" && message.text.includes("El kaldırma"));
  send(first.ws, { t: "hand-raise", on: false });
  await throttled;
  await new Promise(resolve => setTimeout(resolve, 720));
  const firstLowered = first.waitFor(message => message.t === "hand-raised" && message.id === firstWelcome.id && message.on === false);
  const secondLowered = second.waitFor(message => message.t === "hand-raised" && message.id === firstWelcome.id && message.on === false);
  send(first.ws, { t: "hand-raise", on: false });
  await Promise.all([firstLowered, secondLowered]);
});
