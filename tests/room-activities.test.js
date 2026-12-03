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

function openClient(port, code, sid) {
  const ws = new WebSocket("ws://127.0.0.1:" + port, { origin: "http://127.0.0.1:" + port });
  const received = [], waiters = [];
  ws.on("message", data => {
    const message = JSON.parse(data.toString());
    received.push(message);
    for (let index = waiters.length - 1; index >= 0; index--) {
      const waiter = waiters[index];
      if (!waiter.predicate(message)) continue;
      waiters.splice(index, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(message);
    }
  });
  ws.on("open", () => ws.send(JSON.stringify({ t: "hello", name: code, code, ...(sid ? { sid } : {}) })));
  const waitFor = (predicate, timeout = 4000) => {
    const found = received.find(predicate);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate, resolve,
        timer: setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          reject(new Error("Timed out waiting for " + predicate.toString() + "; latest: " + JSON.stringify(received.slice(-8))));
        }, timeout)
      };
      waiters.push(waiter);
    });
  };
  return { ws, waitFor, ready: waitFor(message => message.t === "welcome"), received };
}

const send = (client, message) => client.ws.send(JSON.stringify(message));
async function join(client, room, reconnected = false) {
  const joined = client.waitFor(message => message.t === "joined" && message.room === room);
  const history = client.waitFor(message => message.t === "chat-hist" && message.room === room);
  send(client, { t: "join", room, reconnected });
  await Promise.all([joined, history]);
}
async function closeClient(client) {
  if (client.ws.readyState === WebSocket.CLOSED) return;
  await new Promise(resolve => {
    client.ws.once("close", resolve);
    client.ws.close();
  });
}

test("room activities enforce membership, bounded payloads, consent, and host-only playback controls", async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "chiz-activities-"));
  const server = await startServer(dataDir), clients = [];
  t.after(async () => {
    await Promise.all(clients.map(closeClient));
    await stopServer(server.child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const host = openClient(server.port, "AA11-BB22");
  const member = openClient(server.port, "CC33-DD44");
  const outsider = openClient(server.port, "EE55-FF66");
  clients.push(host, member, outsider);
  await Promise.all([host.ready, member.ready, outsider.ready]);
  const room = "Genel sohbet";
  await Promise.all([join(host, room), join(member, room)]);

  const noteUpdated = host.waitFor(message => message.t === "activity-note" && message.note && message.note.text === "Toplantı 18:00");
  send(host, { t: "activity-note", title: "Bugün", text: "Toplantı 18:00" });
  await noteUpdated;
  const noteFile = JSON.parse(fs.readFileSync(path.join(dataDir, "chiz-room-activities.json"), "utf8"));
  assert.equal(noteFile.notes[room].updatedBy, "AA11-BB22");
  assert.equal(fs.existsSync(path.join(dataDir, "chiz-chat.json")), false, "room notes stay out of public chat history");

  const badNote = member.waitFor(message => message.t === "toast" && message.text.includes("2000"));
  send(member, { t: "activity-note", title: "A".repeat(81), text: "B".repeat(2001) });
  await badNote;
  const invalidPoll = member.waitFor(message => message.t === "toast" && message.text.includes("2–140"));
  send(member, { t: "activity-poll-create", question: "Q".repeat(141), options: ["One", "Two"] });
  await invalidPoll;

  const poll = host.waitFor(message => message.t === "activity-sync" && message.poll && message.poll.question === "Akşam ne oynayalım?");
  send(host, { t: "activity-poll-create", question: "Akşam ne oynayalım?", options: ["Kelime oyunu", "Quiz"] });
  const createdPoll = await poll;
  const deniedClose = member.waitFor(message => message.t === "toast" && message.text.includes("yetkin yok"));
  send(member, { t: "activity-poll-close", pollId: createdPoll.poll.id, role: "owner" });
  await deniedClose;
  const voted = member.waitFor(message => message.t === "activity-sync" && message.poll && message.poll.counts[1] === 1);
  send(member, { t: "activity-poll-vote", pollId: createdPoll.poll.id, option: 1 });
  await voted;

  const drawn = member.waitFor(message => message.t === "activity-draw" && message.stroke && message.stroke.author === "AA11-BB22");
  send(host, { t: "activity-draw", stroke: { clientId: "0123456789abcdef", color: "#e8336f", points: [{ x: 0.1, y: 0.2 }, { x: 0.8, y: 0.9 }] } });
  assert.equal((await drawn).stroke.points.length, 2);
  const badDraw = host.waitFor(message => message.t === "toast" && message.text.includes("Çizim verisi"));
  send(host, { t: "activity-draw", stroke: { color: "#000000", points: [{ x: 3, y: 0 }, { x: 1, y: 1 }] } });
  await badDraw;

  const announced = member.waitFor(message => message.t === "activity-plan" && message.plan && message.plan.title === "Bir sonraki oyun");
  send(host, { t: "activity-plan", title: "Bir sonraki oyun", text: "Quiz turu" });
  const plan = (await announced).plan;
  const deniedDismiss = member.waitFor(message => message.t === "toast" && message.text.includes("yetkin yok"));
  send(member, { t: "activity-plan-dismiss", planId: plan.id, role: "owner" });
  await deniedDismiss;

  const invalidWatch = host.waitFor(message => message.t === "toast" && message.text.includes("HTTPS"));
  send(host, { t: "watch-start", url: "https://evil.example/video.mp4" });
  await invalidWatch;
  const request = member.waitFor(message => message.t === "watch-session" && message.consented === false);
  send(host, { t: "watch-start", url: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4" });
  const pending = await request;
  assert.equal(pending.url, undefined, "the video URL is withheld until the participant consents");
  assert.equal(pending.sourceHost, "interactive-examples.mdn.mozilla.net");

  const consented = member.waitFor(message => message.t === "watch-session" && message.consented === true);
  send(member, { t: "watch-consent", allow: true });
  const admitted = await consented;
  assert.match(admitted.url, /\.mp4$/);
  const playback = member.waitFor(message => message.t === "watch-control" && message.state.action === "play");
  send(host, { t: "watch-control", state: { action: "play", currentTime: 13 } });
  assert.equal((await playback).state.currentTime, 13);

  const hostDenied = member.waitFor(message => message.t === "toast" && message.text.includes("yalnızca oturum sahibi"));
  send(member, { t: "watch-stop" });
  await hostDenied;
  const stopped = member.waitFor(message => message.t === "watch-ended");
  send(host, { t: "watch-stop" });
  await stopped;

  send(outsider, { t: "activity-note", title: "Yetkisiz", text: "Bu oda üyesi değil" });
  send(outsider, { t: "watch-start", url: "https://media.w3.org/2010/05/sintel/trailer.mp4" });
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(host.received.some(message => message.t === "activity-note" && message.note && message.note.text === "Bu oda üyesi değil"), false);
  assert.equal(member.received.some(message => message.t === "watch-session" && message.url && message.url.includes("sintel")), false);
});

test("public notes persist across restarts but private group notes remain memory-only", async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "chiz-private-activities-"));
  let server = await startServer(dataDir), clients = [];
  t.after(async () => {
    await Promise.all(clients.map(closeClient));
    await stopServer(server.child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const first = openClient(server.port, "GG77-HH88");
  const second = openClient(server.port, "II99-JJ00");
  clients.push(first, second);
  await Promise.all([first.ready, second.ready]);
  await Promise.all([join(first, "Genel sohbet"), join(second, "Genel sohbet")]);
  const publicNote = first.waitFor(message => message.t === "activity-note" && message.note && message.note.text === "public-note");
  send(first, { t: "activity-note", title: "Public", text: "public-note" });
  await publicNote;

  const groupCreated = first.waitFor(message => message.t === "group-created");
  send(first, { t: "group-create" });
  const invite = await groupCreated;
  const hostJoined = first.waitFor(message => message.t === "joined" && message.room === invite.name);
  send(first, { t: "group-join", token: invite.token });
  await hostJoined;
  const memberJoined = second.waitFor(message => message.t === "joined" && message.room === invite.name);
  send(second, { t: "group-join", token: invite.token });
  await memberJoined;
  const privateNote = second.waitFor(message => message.t === "activity-note" && message.note && message.note.text === "private-only-note");
  send(second, { t: "activity-note", title: "Özel", text: "private-only-note" });
  await privateNote;
  const saved = fs.readFileSync(path.join(dataDir, "chiz-room-activities.json"), "utf8");
  assert.equal(saved.includes("public-note"), true);
  assert.equal(saved.includes("private-only-note"), false);
  assert.equal(fs.existsSync(path.join(dataDir, "chiz-chat.json")), false, "neither public nor private note text enters chat history");
  const privateSearch = first.waitFor(message => message.t === "search-results" && message.query === "private-only-note");
  send(first, { t: "search", query: "private-only-note" });
  assert.deepEqual((await privateSearch).messages, [], "private activity notes are excluded from public message search");

  await Promise.all(clients.map(closeClient));
  clients = [];
  await stopServer(server.child);
  server = await startServer(dataDir);
  const restored = openClient(server.port, "KK11-LL22");
  clients.push(restored);
  await restored.ready;
  const restoredSnapshot = restored.waitFor(message => message.t === "activity-sync" && message.room === "Genel sohbet");
  await join(restored, "Genel sohbet");
  assert.equal((await restoredSnapshot).note.text, "public-note");
  const rejoined = restored.waitFor(message => message.t === "joined" && message.room === invite.name);
  send(restored, { t: "group-join", token: invite.token });
  await rejoined;
  const groupSnapshot = await restored.waitFor(message => message.t === "activity-sync" && message.room === invite.name);
  assert.equal(groupSnapshot.note, null, "private note content is not persisted after restart");
});

test("room join presence reaches existing members only and marks reconnects", async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "chiz-room-join-"));
  const server = await startServer(dataDir), clients = [];
  t.after(async () => {
    await Promise.all(clients.map(closeClient));
    await stopServer(server.child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const host = openClient(server.port, "MM11-NN22", "host-device");
  let member = openClient(server.port, "OO33-PP44", "member-device");
  clients.push(host, member);
  await Promise.all([host.ready, member.ready]);
  const room = "Genel sohbet";
  await join(host, room);

  const firstJoin = host.waitFor(message => message.t === "peer-join" && message.room === room);
  await join(member, room);
  assert.equal((await firstJoin).reconnected, false);
  assert.equal(member.received.some(message => message.t === "peer-join"), false, "the joining member receives only the authoritative joined snapshot");

  const departed = host.waitFor(message => message.t === "peer-leave" && message.room === room);
  await closeClient(member);
  await departed;

  member = openClient(server.port, "OO33-PP44", "member-device");
  clients.push(member);
  const resumedWelcome = await member.ready;
  await join(member, room, true);
  const resumedJoin = await host.waitFor(message => message.t === "peer-join" && message.room === room && message.id === resumedWelcome.id);
  assert.equal(resumedJoin.reconnected, true);
  assert.equal(member.received.some(message => message.t === "peer-join"), false);
});
