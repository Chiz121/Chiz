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

test("phase one client exposes universal search, mentions, preferences, threads, and local drafts accessibly", () => {
  assert.match(html, /id="searchResults" role="listbox"/);
  assert.match(html, /aria-autocomplete="list"/);
  assert.match(html, /data-search-person=/);
  assert.match(html, /data-search-mid=/);
  assert.match(html, /data-mention-token=/);
  assert.match(html, /id="sNotifyMentions"/);
  assert.match(html, /id="sNotifyRoles"/);
  assert.match(html, /id="sNotifyEveryone"/);
  assert.match(html, /id="threadPanel" role="dialog"/);
  assert.match(html, /chiz-draft:/);
  assert.match(html, /chiz-dm-draft:/);
  assert.match(html, /chiz-read-cursors/);
  assert.match(html, /id="msgs" role="log"/);
  assert.match(html, /e\.key\.toLowerCase\(\) === "k"/);
  assert.match(server, /m\.t === "search"/);
  assert.match(server, /m\.t === "chat-react"/);
  assert.match(server, /m\.t === "thread-hist"/);
  assert.match(server, /t: "chat-activity"/);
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
  assert.match(server, /pins:\s*kind === "public" \? DB\.pinned\[name\]/);
  assert.match(html, /id="pinPanel"/);
  assert.match(html, /id="pinSearch"/);
  assert.match(html, /data-pin=/);
  assert.match(html, /chat-unpin/);
});

test("feature release metadata is updated", () => {
  assert.equal(pkg.version, "0.14.0");
  assert.match(releases.title, /0\.14\.0/);
  assert.match(releases.title, /Odaya katılma sesi/);
  assert.ok(releases.highlights.some(highlight => /katılma sesi/i.test(highlight)));
  assert.ok(releases.highlights.length >= 5);
});

test("room activity UI uses the bounded native video player and shared activity controls", () => {
  const activities = fs.readFileSync(path.join(root, "public", "room-activities.js"), "utf8");
  assert.match(html, /id="activityBoard"/);
  assert.match(html, /id="activityNoteForm"/);
  assert.match(html, /id="activityPlanForm"/);
  assert.match(activities, /document\.createElement\("video"\)/);
  assert.doesNotMatch(activities, /createElement\(["']iframe["']\)/i);
  assert.match(activities, /watch-consent/);
  assert.match(activities, /activity-poll-vote/);
});

test("voice room captions, stage, effects, and audio profiles expose safe user controls", () => {
  assert.match(html, /id="captionToggle"/);
  assert.match(html, /recognition\.processLocally\s*=\s*true/);
  assert.match(html, /yalnızca tarayıcının varsayılan mikrofonu/i);
  assert.match(html, /harici tanımaya geçilmedi/);
  assert.match(html, /çeviri.*desteklenmiyor/i);
  assert.match(html, /id="handRaise"/);
  assert.match(server, /m\.t === "hand-raise"/);
  assert.match(html, /audioPresetBackup/);
  assert.match(html, /Kişisel ses efektleri/);
  assert.match(html, /gain\.connect\(ac\.destination\)/);
  assert.doesNotMatch(html, /send\(\{\s*t:\s*"caption"/);
  assert.match(server, /roomState \? \{ raisedHand: !!c\.handRaised \} : \{\}/);
  assert.match(server, /handRaisedAt/);
  assert.match(server, /members\(c\.room\)\.forEach\(o => send\(o\.ws, \{ t: "hand-raised"/);
});

test("public chat persistence is bounded and direct messages remain memory-only", () => {
  assert.match(server, /CHAT_LIMIT_PER_ROOM = 100/);
  assert.match(server, /CHAT_RETENTION_MS = 30 \* 864e5/);
  assert.match(server, /if \(c\.roomKind === "public"\) persistChat\(\)/);
  assert.match(server, /const dmHist = new Map/);
  assert.doesNotMatch(server, /persistDM|persistDm/);
});

test("private group calls use unguessable expiring bearer links and room-role kick authorization", () => {
  assert.match(server, /randomBytes\(24\)\.toString\("hex"\)/);
  assert.match(server, /expiresAt: Date\.now\(\) \+ 24 \* 3600e3/);
  assert.match(server, /members\(call\.room\)\.length >= 8/);
  assert.match(server, /roomOwners\.get\(room\) === c\.id/);
  assert.match(server, /m\.t === "room-kick" && c\.room && canModerate\(c, c\.room\)/);
  assert.match(html, /#call\\\/\(\[a-f0-9\]\{48\}\)/);
  assert.match(html, /groupCallBtn/);
});

test("PWA caches only its static shell and offers install on supported browsers", () => {
  const sw = fs.readFileSync(path.join(root, "public", "sw.js"), "utf8");
  assert.match(html, /beforeinstallprompt/);
  assert.match(html, /window\.isSecureContext/);
  assert.match(sw, /"\/crypto\.js"/);
  assert.match(sw, /"\/room-activities\.js"/);
  assert.match(sw, /url\.pathname\.startsWith\("\/api\/"\)/);
  assert.match(sw, /!SHELL\.has\(url\.pathname\)/);
});

test("user-provided chat text and attachment names render as text, not markup", () => {
  assert.match(html, /function renderMsg\(text\)[\s\S]*return esc\(t\)/);
  assert.match(html, /link\.textContent = "📎 " \+ message\.file\.name/);
});

test("reports are message-bound, capped, retained, and never exposed through an API", () => {
  assert.match(server, /REPORT_RETENTION_MS = 30 \* 864e5/);
  assert.match(server, /MAX_REPORTS = 1000/);
  assert.match(server, /message = typeof m\.mid === "string"/);
  assert.match(server, /reportTimes\.length >= 5/);
  assert.doesNotMatch(server, /\/api\/reports/);
  assert.match(html, /data-report=/);
  assert.match(html, /chiz-blocked/);
});

test("connection recovery reports offline state and retries WebRTC ICE", () => {
  assert.match(html, /navigator\.onLine/);
  assert.match(html, /addEventListener\("online"/);
  assert.match(html, /restartIce\(\)/);
  assert.match(html, /setTimeout\(\(\) => \{\s*if \(p\.iceConnectionState === "disconnected"\)/);
});
