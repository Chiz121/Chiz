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
  await new Promise(resolve => { child.once("exit", resolve); child.kill(); });
}

function openClient(port, code, readCursors = {}) {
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
  ws.on("open", () => ws.send(JSON.stringify({ t: "hello", name: code, code, readCursors })));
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
          reject(new Error("Timed out waiting; received: " + JSON.stringify(received.slice(-12))));
        }, timeout)
      };
      waiters.push(waiter);
    });
  };
  const ready = waitFor(message => message.t === "welcome");
  return { ws, messages, received, waitFor, ready };
}

function send(client, message) {
  client.ws.send(JSON.stringify(message));
}

async function join(client, room) {
  const joined = client.waitFor(message => message.t === "joined" && message.room === room);
  const history = client.waitFor(message => message.t === "chat-hist" && message.room === room);
  send(client, { t: "join", room });
  return Promise.all([joined, history]);
}

async function closeClient(client) {
  if (client.ws.readyState === WebSocket.CLOSED) return;
  await new Promise(resolve => { client.ws.once("close", resolve); client.ws.close(); });
}

async function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "chiz-phase1-"));
  const server = await startServer(dataDir);
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.map(closeClient));
    await stopServer(server.child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return { server, clients };
}

test("global search finds public messages but never searches private group or direct messages", async t => {
  const { server, clients } = await fixture(t);
  const sender = openClient(server.port, "AA11-BB22");
  const recipient = openClient(server.port, "CC33-DD44");
  const outsider = openClient(server.port, "EE55-FF66");
  clients.push(sender, recipient, outsider);
  await Promise.all([sender.ready, recipient.ready, outsider.ready]);

  const publicRoom = "Genel sohbet";
  await Promise.all([join(sender, publicRoom), join(recipient, publicRoom)]);
  const publicPost = sender.waitFor(message => message.t === "chat" && message.text.includes("phaseone-public-search"));
  send(sender, { t: "chat", text: "phaseone-public-search-visible" });
  const posted = await publicPost;
  await recipient.waitFor(message => message.t === "chat" && message.mid === posted.mid);

  const created = sender.waitFor(message => message.t === "group-created");
  send(sender, { t: "group-create" });
  const group = await created;
  const senderJoined = sender.waitFor(message => message.t === "joined" && message.room === group.name);
  send(sender, { t: "group-join", token: group.token });
  await senderJoined;
  const recipientJoined = recipient.waitFor(message => message.t === "joined" && message.room === group.name);
  send(recipient, { t: "group-join", token: group.token });
  await recipientJoined;

  const privatePost = sender.waitFor(message => message.t === "chat" && message.text === "phaseone-private-group-secret");
  send(sender, { t: "chat", text: "phaseone-private-group-secret" });
  await privatePost;
  const directPost = recipient.waitFor(message => message.t === "dm" && message.text === "phaseone-private-dm-secret");
  send(sender, { t: "dm", to: "CC33-DD44", text: "phaseone-private-dm-secret" });
  await directPost;

  const publicResults = outsider.waitFor(message => message.t === "search-results" && message.query === "phaseone-public-search");
  send(outsider, { t: "search", query: "phaseone-public-search" });
  assert.ok((await publicResults).messages.some(message => message.mid === posted.mid && message.room === publicRoom));

  for (const query of ["phaseone-private-group-secret", "phaseone-private-dm-secret"]) {
    const results = outsider.waitFor(message => message.t === "search-results" && message.query === query);
    send(outsider, { t: "search", query });
    assert.deepEqual((await results).messages, []);
  }
});

test("reactions are membership-scoped and private reaction identities stay server-side; threads and unread cursors work", async t => {
  const { server, clients } = await fixture(t);
  const first = openClient(server.port, "AA11-BB22");
  const second = openClient(server.port, "CC33-DD44");
  const outsider = openClient(server.port, "EE55-FF66");
  clients.push(first, second, outsider);
  const [firstWelcome] = await Promise.all([first.ready, second.ready, outsider.ready]);
  const room = "Genel sohbet";
  await Promise.all([join(first, room), join(second, room)]);

  const publicPost = first.waitFor(message => message.t === "chat" && message.text === "thread root");
  send(first, { t: "chat", text: "thread root" });
  const rootMessage = await publicPost;
  await second.waitFor(message => message.t === "chat" && message.mid === rootMessage.mid);

  const firstReaction = first.waitFor(message => message.t === "chat-reactions" && message.mid === rootMessage.mid);
  const secondReaction = second.waitFor(message => message.t === "chat-reactions" && message.mid === rootMessage.mid);
  send(first, { t: "chat-react", mid: rootMessage.mid, emoji: "👍" });
  const ownReaction = await firstReaction;
  const otherReaction = await secondReaction;
  assert.deepEqual(ownReaction.reactions, [{ emoji: "👍", count: 1, mine: true }]);
  assert.deepEqual(otherReaction.reactions, [{ emoji: "👍", count: 1, mine: false }]);
  assert.equal(JSON.stringify(ownReaction).includes("actors"), false);

  const invalidEmoji = first.waitFor(message => message.t === "toast" && message.text.includes("desteklenmiyor"));
  send(first, { t: "chat-react", mid: rootMessage.mid, emoji: "<script>" });
  await invalidEmoji;

  const threadReply = second.waitFor(message => message.t === "chat" && message.threadRoot === rootMessage.mid);
  const threadCount = first.waitFor(message => message.t === "chat-thread-count" && message.mid === rootMessage.mid);
  send(second, { t: "chat", text: "thread reply", threadRoot: rootMessage.mid });
  await threadReply;
  assert.equal((await threadCount).count, 1);
  const threadHistory = first.waitFor(message => message.t === "thread-hist" && message.root.mid === rootMessage.mid);
  send(first, { t: "thread-hist", mid: rootMessage.mid });
  assert.deepEqual((await threadHistory).msgs.map(message => message.text), ["thread reply"]);

  const rejectedThread = first.waitFor(message => message.t === "toast" && message.text.includes("konu"));
  send(first, { t: "chat", text: "orphan reply", threadRoot: "not-a-message" });
  await rejectedThread;

  send(outsider, { t: "chat-react", mid: rootMessage.mid, emoji: "❤️" });
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(outsider.received.some(message => message.t === "chat-reactions" && message.mid === rootMessage.mid), false);

  const activity = outsider.waitFor(message => message.t === "chat-activity" && message.mid === rootMessage.mid);
  await activity;
  assert.equal(Object.prototype.hasOwnProperty.call(activity, "text"), false);
  await closeClient(outsider);
  const reconnected = openClient(server.port, "EE55-FF66", { [room]: firstWelcome.serverTs });
  clients.push(reconnected);
  const reconnectWelcome = await reconnected.ready;
  assert.equal(reconnectWelcome.unread[room], 2);

  const search = reconnected.waitFor(message => message.t === "search-results" && message.query === "thread reply");
  send(reconnected, { t: "search", query: "thread reply" });
  assert.equal((await search).messages.some(message => message.text === "thread reply"), true);
});
