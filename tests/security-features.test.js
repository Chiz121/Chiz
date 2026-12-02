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
    cwd: root, env: { ...process.env, PORT: String(port), CHIZ_DATA_DIR: dataDir, CHIZ_NO_BROWSER: "1" },
    stdio: ["ignore", "ignore", "pipe"]
  });
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { errors += chunk; });
  for (let attempt = 0; attempt < 80; attempt++) {
    if (child.exitCode !== null) throw new Error("Server exited before becoming ready: " + errors);
    try { if ((await fetch("http://127.0.0.1:" + port + "/health")).ok) return { child, port, get errors() { return errors; } }; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  child.kill();
  throw new Error("Server did not become ready: " + errors);
}
async function stopServer(child) {
  if (child.exitCode !== null) return;
  await new Promise(resolve => { child.once("exit", resolve); child.kill(); });
}
async function api(port, route, method = "GET", requestBody, cookie, origin) {
  const headers = {};
  if (requestBody !== undefined) {
    headers["Content-Type"] = "application/json";
    headers["X-Chiz-Request"] = "1";
  }
  if (origin !== false) headers.Origin = origin || "http://127.0.0.1:" + port;
  if (cookie) headers.Cookie = cookie;
  const response = await fetch("http://127.0.0.1:" + port + route, {
    method, headers, body: requestBody === undefined ? undefined : JSON.stringify(requestBody)
  });
  const body = response.headers.get("content-type")?.includes("application/json")
    ? await response.json().catch(() => ({}))
    : Buffer.from(await response.arrayBuffer());
  return { response, body, cookie: response.headers.get("set-cookie")?.split(";")[0] };
}
async function register(port, username, code) {
  const result = await api(port, "/api/auth/register", "POST", { username, name: username, password: "A-secure-test-password-2026", code });
  assert.equal(result.response.status, 201, JSON.stringify(result.body));
  return { cookie: result.cookie, user: result.body.user };
}
function openClient(port, cookie, code, name) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  const ws = new WebSocket("ws://127.0.0.1:" + port, {
    origin: "http://127.0.0.1:" + port, headers
  });
  const messages = [], waiters = [];
  ws.on("message", data => {
    const message = JSON.parse(data.toString());
    messages.push(message);
    for (let index = waiters.length - 1; index >= 0; index--) {
      if (!waiters[index].predicate(message)) continue;
      const [{ resolve, timer }] = waiters.splice(index, 1);
      clearTimeout(timer); resolve(message);
    }
  });
  ws.on("open", () => ws.send(JSON.stringify({ t: "hello", code, name })));
  const waitFor = (predicate, timeout = 3000) => {
    const found = messages.findIndex(predicate);
    if (found >= 0) return Promise.resolve(messages.splice(found, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, timer: setTimeout(() => {
        const index = waiters.indexOf(waiter); if (index >= 0) waiters.splice(index, 1);
        reject(new Error("Timed out waiting for message; received " + JSON.stringify(messages.slice(-8))));
      }, timeout) };
      waiters.push(waiter);
    });
  };
  return { ws, waitFor, ready: waitFor(message => message.t === "welcome") };
}
async function closeClient(client) {
  if (!client || client.ws.readyState === WebSocket.CLOSED) return;
  await new Promise(resolve => { client.ws.once("close", resolve); client.ws.close(); });
}
const send = (client, message) => client.ws.send(JSON.stringify(message));

test("accounts use origin-protected scrypt auth, secure sessions, and durable profile/settings", async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "chiz-auth-"));
  let server = await startServer(dataDir);
  t.after(async () => { await stopServer(server.child); fs.rmSync(dataDir, { recursive: true, force: true }); });

  const badOrigin = await api(server.port, "/api/auth/register", "POST",
    { username: "baduser", password: "A-secure-test-password-2026", code: "ABCD-EFGH" }, null, "https://attacker.example");
  assert.equal(badOrigin.response.status, 403);
  const weak = await api(server.port, "/api/auth/register", "POST",
    { username: "baduser", password: "short", code: "ABCD-EFGH" });
  assert.equal(weak.response.status, 400);

  const account = await register(server.port, "syncuser", "ABCD-EFGH");
  assert.match(account.cookie, /^chiz_session=[a-f0-9]{64}$/);
  const profile = await api(server.port, "/api/account/profile", "PUT",
    { profile: { name: "Synced Name", status: "away", color: "#123456" }, settings: { theme: "light", blocked: ["ABCD-EFGH"] } }, account.cookie);
  assert.equal(profile.response.status, 200);
  assert.equal(profile.body.user.profile.name, undefined);
  assert.equal(profile.body.user.name, "Synced Name");
  assert.deepEqual(profile.body.user.settings, { theme: "light", blocked: ["ABCD-EFGH"] });
  const oversized = await api(server.port, "/api/account/profile", "PUT",
    { settings: { oversized: "x".repeat(300 * 1024) } }, account.cookie);
  assert.equal(oversized.response.status, 413);

  const stored = fs.readFileSync(path.join(dataDir, "chiz-accounts.json"), "utf8");
  assert.equal(stored.includes("A-secure-test-password-2026"), false);
  assert.match(stored, /scrypt\$32768\$/);
  await stopServer(server.child);
  server = await startServer(dataDir);
  const login = await api(server.port, "/api/auth/login", "POST",
    { username: "syncuser", password: "A-secure-test-password-2026" });
  assert.equal(login.response.status, 200);
  assert.equal(login.body.user.code, "ABCD-EFGH");
  assert.deepEqual(login.body.user.settings, { theme: "light", blocked: ["ABCD-EFGH"] });
  const rejected = await api(server.port, "/api/auth/login", "POST",
    { username: "syncuser", password: "wrong-password-2026" });
  assert.equal(rejected.response.status, 401);
});

test("profile showcases respect visibility and room greetings are owner-only, bounded, and room-scoped", async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "chiz-showcase-greeting-"));
  let server = await startServer(dataDir);
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.map(closeClient));
    await stopServer(server.child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const owner = await register(server.port, "showcaseowner", "SH01-OWNR");
  const friend = await register(server.port, "showcasefriend", "SH02-FRND");
  const outsider = await register(server.port, "showcaseguest", "SH03-GEST");
  const profile = await api(server.port, "/api/account/profile", "PUT", {
    profile: {
      games: ["Hades", "Stardew Valley"], interests: ["Müzik", "Çizim"],
      card: "<script>not executable</script>", visibility: "friends"
    }
  }, owner.cookie);
  assert.equal(profile.response.status, 200);
  const invalidProfile = await api(server.port, "/api/account/profile", "PUT", {
    profile: { games: ["G".repeat(41)], visibility: "public" }
  }, owner.cookie);
  assert.equal(invalidProfile.response.status, 400);

  const ownerClient = openClient(server.port, owner.cookie, "FFFF-FFFF", "forged");
  const friendClient = openClient(server.port, friend.cookie, "EEEE-EEEE", "also-forged");
  const outsiderClient = openClient(server.port, outsider.cookie, "DDDD-DDDD", "outsider");
  clients.push(ownerClient, friendClient, outsiderClient);
  const [ownerWelcome] = await Promise.all([ownerClient.ready, friendClient.ready, outsiderClient.ready]);

  const friendRequest = friendClient.waitFor(message => message.t === "friend-req" && message.code === owner.user.code);
  send(ownerClient, { t: "friend-add", code: friend.user.code });
  await friendRequest;
  send(friendClient, { t: "friend-accept", code: owner.user.code });

  async function joinRoom(client, name) {
    const joined = client.waitFor(message => message.t === "joined" && message.room === name);
    send(client, { t: "join", room: name });
    await joined;
  }
  const publicRoom = "Genel sohbet";
  await Promise.all([joinRoom(ownerClient, publicRoom), joinRoom(friendClient, publicRoom), joinRoom(outsiderClient, publicRoom)]);
  const ownerRoomView = await friendClient.waitFor(message => message.t === "rooms" &&
    message.online.some(user => user.id === ownerWelcome.id && user.showcase && user.showcase.card === "<script>not executable</script>"));
  assert.deepEqual(ownerRoomView.online.find(user => user.id === ownerWelcome.id).showcase.games, ["Hades", "Stardew Valley"]);
  const outsiderView = await outsiderClient.waitFor(message => message.t === "rooms" &&
    message.online.some(user => user.id === ownerWelcome.id && !user.showcase));
  assert.equal(outsiderView.online.find(user => user.id === ownerWelcome.id).showcase, undefined);

  const guestClient = openClient(server.port, null, "AN04-ONLY", "guest");
  clients.push(guestClient);
  const guestWelcome = await guestClient.ready;
  const guestShowcase = outsiderClient.waitFor(message => message.t === "rooms" &&
    message.online.some(user => user.id === guestWelcome.id && user.showcase && user.showcase.card === "guest-only-card"));
  send(guestClient, { t: "profile", name: "guest", visibility: "public", card: "guest-only-card" });
  await guestShowcase;
  assert.equal(fs.readFileSync(path.join(dataDir, "chiz-friends.json"), "utf8").includes("guest-only-card"), false);

  const roomName = "Greeting test room";
  const roomAppeared = ownerClient.waitFor(message => message.t === "rooms" && message.rooms[roomName]);
  send(ownerClient, { t: "create-room", name: roomName });
  await roomAppeared;
  const ownerJoined = ownerClient.waitFor(message => message.t === "joined" && message.room === roomName);
  send(ownerClient, { t: "join", room: roomName });
  await ownerJoined;
  const invalidGreeting = ownerClient.waitFor(message => message.t === "toast" && message.text.includes("160"));
  send(ownerClient, { t: "room-greeting-set", text: "G".repeat(161) });
  await invalidGreeting;

  const greeting = "<b>Odaya hoş geldin</b>";
  const clientHtml = fs.readFileSync(path.join(root, "public", "index.html"), "utf8");
  assert.match(clientHtml, /\$\("roomGreetingMessage"\)\.textContent = message\.text/);
  assert.match(clientHtml, /text\.textContent = Array\.isArray\(value\) \? value\.join\(", "\) : value/);
  const greetingSaved = ownerClient.waitFor(message => message.t === "room-greeting-config" &&
    message.room === roomName && message.greeting === greeting);
  send(ownerClient, { t: "room-greeting-set", text: greeting });
  await greetingSaved;

  await joinRoom(friendClient, roomName);
  const deniedChange = friendClient.waitFor(message => message.t === "toast" && message.text.includes("yalnızca oda sahibi"));
  send(friendClient, { t: "room-greeting-set", text: "Yetkisiz değişiklik" });
  await deniedChange;

  const greetingReceived = outsiderClient.waitFor(message => message.t === "room-greeting" &&
    message.room === roomName && message.text === greeting);
  await joinRoom(outsiderClient, roomName);
  assert.equal((await greetingReceived).text, greeting);
  const savedGreetings = JSON.parse(fs.readFileSync(path.join(dataDir, "chiz-room-greetings.json"), "utf8"));
  assert.equal(savedGreetings[roomName].text, greeting);

  await Promise.all(clients.map(closeClient));
  clients.length = 0;
  await stopServer(server.child);
  server = await startServer(dataDir);
  const restoredOwner = openClient(server.port, owner.cookie, owner.user.code, owner.user.name);
  clients.push(restoredOwner);
  await restoredOwner.ready;
  const restoredConfig = restoredOwner.waitFor(message => message.t === "room-greeting-config" &&
    message.room === roomName && message.greeting === greeting);
  send(restoredOwner, { t: "join", room: roomName });
  await restoredConfig;
});

test("server enforces account roles and authorship; E2EE DM payloads stay opaque; room files are validated and gated", async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "chiz-secure-features-"));
  const server = await startServer(dataDir);
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.map(closeClient));
    await stopServer(server.child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const first = await register(server.port, "firstuser", "ABCD-EFG1");
  const second = await register(server.port, "seconduser", "BCDE-FGH2");
  const outsider = await register(server.port, "outsider", "CDEF-GHI3");
  for (const account of [first, second]) {
    const keys = await api(server.port, "/api/account/keys", "PUT", {
      publicKey: "A".repeat(392), keyBackup: { version: 1, salt: "AAAAAAAAAAAAAAAAAAAAAA==", iv: "AAAAAAAAAAAAAAAA", ciphertext: "AAAAAAAAAAAAAAAAAAAAAA==" }
    }, account.cookie);
    assert.equal(keys.response.status, 200);
  }
  const alice = openClient(server.port, first.cookie, "FFFF-FFFF", "forged");
  const bob = openClient(server.port, second.cookie, "EEEE-EEEE", "also-forged");
  const outsiderClient = openClient(server.port, outsider.cookie, "DDDD-DDDD", "outsider");
  const impersonator = openClient(server.port, null, "ABCD-EFG1", "impersonator");
  const anonymous = openClient(server.port, null, "DDEE-FFGG", "anonymous");
  clients.push(alice, bob, outsiderClient, impersonator, anonymous);
  const [aliceWelcome, bobWelcome] = await Promise.all([alice.ready, bob.ready, outsiderClient.ready]);
  await Promise.all([impersonator.ready, anonymous.ready]);
  const impersonationDenied = impersonator.waitFor(message => message.t === "toast" && message.text.includes("hesaba bağlı"));
  const anonymousDmDenied = anonymous.waitFor(message => message.t === "toast" && message.text.includes("giriş yapmadan"));
  send(anonymous, { t: "dm", to: "BCDE-FGH2", text: "plain text spoof" });
  await Promise.all([impersonationDenied, anonymousDmDenied]);
  const aliceFriends = alice.waitFor(message => message.t === "friends" && message.code === "ABCD-EFG1");
  const bobFriends = bob.waitFor(message => message.t === "friends" && message.code === "BCDE-FGH2");
  await Promise.all([aliceFriends, bobFriends]);

  const friendRequest = bob.waitFor(message => message.t === "friend-req" && message.code === "ABCD-EFG1");
  send(alice, { t: "friend-add", code: "BCDE-FGH2" });
  await friendRequest;
  const accepted = alice.waitFor(message => message.t === "friends" && message.list.some(friend => friend.code === "BCDE-FGH2"));
  send(bob, { t: "friend-accept", code: "ABCD-EFG1" });
  await accepted;

  const roomUpdate = bob.waitFor(message => message.t === "rooms" && message.rooms["Account room"]);
  send(alice, { t: "create-room", name: "Account room" });
  await roomUpdate;
  const aliceJoined = alice.waitFor(message => message.t === "joined" && message.room === "Account room");
  send(alice, { t: "join", room: "Account room" });
  assert.equal((await aliceJoined).role, "owner");
  const bobJoined = bob.waitFor(message => message.t === "joined" && message.room === "Account room");
  send(bob, { t: "join", room: "Account room" });
  assert.equal((await bobJoined).role, "member");

  const original = alice.waitFor(message => message.t === "chat" && message.text === "owner message");
  send(alice, { t: "chat", text: "owner message" });
  const posted = await original;
  await bob.waitFor(message => message.t === "chat" && message.mid === posted.mid);
  const pinDenied = bob.waitFor(message => message.t === "toast" && message.text.includes("sabitleyebilir"));
  send(bob, { t: "chat-pin", mid: posted.mid });
  await pinDenied;
  const editDenied = bob.waitFor(message => message.t === "toast" && message.text.includes("düzenleme yetkin"));
  send(bob, { t: "chat-edit", mid: posted.mid, text: "forged edit" });
  await editDenied;
  const edited = bob.waitFor(message => message.t === "chat" && message.mid === posted.mid && message.editedAt);
  send(alice, { t: "chat-edit", mid: posted.mid, text: "owner edit" });
  assert.equal((await edited).text, "owner edit");

  const roleChanged = bob.waitFor(message => message.t === "room-role" && message.role === "moderator");
  send(alice, { t: "room-role", id: bobWelcome.id, role: "moderator" });
  await roleChanged;
  const allowedPin = alice.waitFor(message => message.t === "chat-pin" && message.mid === posted.mid && message.pinned);
  send(bob, { t: "chat-pin", mid: posted.mid });
  await allowedPin;

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=", "base64");
  const uploaded = await api(server.port, "/api/files", "POST",
    { room: "Account room", name: "..\\safe.png", type: "image/png", data: png.toString("base64") }, first.cookie);
  assert.equal(uploaded.response.status, 201, JSON.stringify(uploaded.body) + server.errors);
  assert.equal(uploaded.body.name, "safe.png");
  const fileMessage = bob.waitFor(message => message.t === "chat" && message.file && message.file.id === uploaded.body.id);
  send(alice, { t: "chat-file", id: uploaded.body.id });
  await fileMessage;
  const download = await api(server.port, uploaded.body.url, "GET", undefined, first.cookie);
  assert.equal(download.response.status, 200);
  assert.deepEqual(download.body, png);
  const outsiderDownload = await api(server.port, uploaded.body.url, "GET", undefined, outsider.cookie);
  assert.equal(outsiderDownload.response.status, 403);
  const spoofedType = await api(server.port, "/api/files", "POST",
    { room: "Account room", name: "payload.pdf", type: "application/pdf", data: png.toString("base64") }, first.cookie);
  assert.equal(spoofedType.response.status, 415);
  const invalidPng = await api(server.port, "/api/files", "POST",
    { room: "Account room", name: "fake.png", type: "image/png", data: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64") }, first.cookie);
  assert.equal(invalidPng.response.status, 415);
  for (let index = 0; index < 9; index++) {
    const additionalUpload = await api(server.port, "/api/files", "POST",
      { room: "Account room", name: "extra-" + index + ".png", type: "image/png", data: png.toString("base64") }, first.cookie);
    assert.equal(additionalUpload.response.status, 201);
  }
  const rateLimited = await api(server.port, "/api/files", "POST",
    { room: "Account room", name: "too-many.png", type: "image/png", data: png.toString("base64") }, first.cookie);
  assert.equal(rateLimited.response.status, 429);

  const opaque = { v: 1, iv: "opaque-iv", ciphertext: "ciphertext-only", keys: { "ABCD-EFG1": "wrapped-alice", "BCDE-FGH2": "wrapped-bob" } };
  const incoming = bob.waitFor(message => message.t === "dm" && message.cipher);
  send(alice, { t: "dm", to: "BCDE-FGH2", cipher: opaque });
  const delivered = await incoming;
  assert.deepEqual(delivered.cipher, opaque);
  assert.equal(delivered.text, "");
  const history = bob.waitFor(message => message.t === "dm-hist" && message.to === "ABCD-EFG1");
  send(bob, { t: "dm-hist", to: "ABCD-EFG1" });
  assert.ok((await history).msgs.some(message => message.cipher && !message.text));
  const unauthorizedHistory = outsiderClient.waitFor(message => message.t === "dm-hist" && message.to === "ABCD-EFG1");
  send(outsiderClient, { t: "dm-hist", to: "ABCD-EFG1" });
  assert.equal((await unauthorizedHistory).msgs.length, 0);
  const savedAccountData = fs.readFileSync(path.join(dataDir, "chiz-accounts.json"), "utf8");
  assert.equal(savedAccountData.includes("ciphertext-only"), false);
});
