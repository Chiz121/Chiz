const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "public", "index.html"), "utf8");
const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const releases = JSON.parse(fs.readFileSync(path.join(root, "public", "releases.json"), "utf8"));

test("notification center exposes unread, read-all, clear, and typed entries", () => {
  assert.match(html, /id="notifOpen"/);
  assert.match(html, /id="notifBadge"/);
  assert.match(html, /id="notifRead"/);
  assert.match(html, /id="notifClear"/);
  assert.match(html, /function addNotification/);
  assert.match(html, /n\.read\s*=\s*true/);
});

test("server and channel search has empty state and keyboard navigation", () => {
  assert.match(html, /id="navSearch"/);
  assert.match(html, /Kanal sonucu yok/);
  assert.match(html, /ArrowDown/);
  assert.match(html, /ArrowUp/);
  assert.match(html, /e\.key\s*===\s*"Enter"/);
});

test("theme selection persists and supports system preference", () => {
  assert.match(html, /theme:\s*"dark"/);
  assert.match(html, /data-v="light"/);
  assert.match(html, /data-v="black"/);
  assert.match(html, /data-v="auto"/);
  assert.match(html, /prefers-color-scheme: dark/);
  assert.match(html, /matchMedia/);
});

test("shortcut customization supports capture, reset, and persistence", () => {
  assert.match(html, /data-tab="kisayollar"/);
  assert.match(html, /data-shortcut="mute"/);
  assert.match(html, /shortcutReset/);
  assert.match(html, /shortcuts:\s*\{/);
  assert.match(html, /S\.shortcuts\[button\.dataset\.shortcut\]/);
});

test("message pinning has server protocol, panel, search, and renderer actions", () => {
  assert.match(server, /m\.t === "chat-pin"/);
  assert.match(server, /m\.t === "chat-unpin"/);
  assert.match(server, /pins:\s*DB\.pinned\[m\.room\]/);
  assert.match(html, /id="pinPanel"/);
  assert.match(html, /id="pinSearch"/);
  assert.match(html, /data-pin=/);
  assert.match(html, /chat-unpin/);
});

test("feature release metadata is updated", () => {
  assert.equal(pkg.version, "0.7.0");
  assert.match(releases.title, /0\.7\.0/);
  assert.ok(releases.highlights.length >= 5);
});
