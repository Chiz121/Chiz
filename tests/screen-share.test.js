const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
const script = html.match(/\/\/ ===== Ekran paylaşımı =====([\s\S]*?)\/\/ ===== Paylaşım kalitesi/);
assert.ok(script, "screen share controller should remain in the main renderer script");

class FakeElement {
  constructor(tag, ownerDocument) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.attributes = {};
    this.style = { removeProperty: name => { delete this.style[name]; } };
    this.listeners = {};
    this._classes = new Set();
    this.classList = {
      add: (...names) => names.forEach(name => this._classes.add(name)),
      remove: (...names) => names.forEach(name => this._classes.delete(name)),
      contains: name => this._classes.has(name),
      toggle: (name, force) => {
        const enabled = force === undefined ? !this._classes.has(name) : force;
        if (enabled) this._classes.add(name); else this._classes.delete(name);
        return enabled;
      }
    };
    this.rect = { left: 24, top: 32, width: 640, height: 360 };
    this.clientWidth = 720;
    this.clientHeight = 420;
    this.videoWidth = tag === "video" ? 1920 : 0;
    this.videoHeight = tag === "video" ? 1080 : 0;
    this.isConnected = false;
  }
  set className(value) { this._classes = new Set(String(value).split(/\s+/).filter(Boolean)); }
  get className() { return [...this._classes].join(" "); }
  set src(value) {
    this._src = String(value);
    this.attributes.src = this._src;
    this.complete = false;
    this.naturalWidth = 0;
  }
  get src() { return this._src || ""; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) {
    delete this.attributes[name];
    if (name === "src") { this._src = ""; this.complete = false; this.naturalWidth = 0; }
  }
  addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
  dispatch(type, event = {}) {
    for (const callback of this.listeners[type] || []) callback({ type, target: this, ...event });
  }
  append(...nodes) {
    for (const node of nodes) {
      if (!node) continue;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      node.isConnected = this.isConnected;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  removeChild(node) {
    this.children = this.children.filter(child => child !== node);
    node.parentNode = null;
    node.isConnected = false;
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  getBoundingClientRect() {
    if (this.classList.contains("native-fullscreen")) return { left: 0, top: 0, width: 1440, height: 900 };
    return this.rect;
  }
  matches(selector) {
    if (selector === "video") return this.tagName === "VIDEO";
    if (selector === "button") return this.tagName === "BUTTON";
    if (selector.startsWith(".")) return this.classList.contains(selector.slice(1));
    return false;
  }
  querySelectorAll(selector) {
    const result = [];
    if (selector === ".scr-controls button") {
      return this.querySelectorAll(".scr-controls").flatMap(controls => controls.querySelectorAll("button"));
    }
    const visit = node => {
      for (const child of node.children) {
        if (child.matches(selector)) result.push(child);
        visit(child);
      }
    };
    visit(this);
    return result;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) {
    for (let node = this; node; node = node.parentNode) {
      if (node.matches(selector)) return node;
    }
    return null;
  }
  requestFullscreen() {
    this.ownerDocument.fullscreenElement = this;
    this.ownerDocument.dispatch("fullscreenchange");
    return Promise.resolve();
  }
}

class FakeDocument {
  constructor() {
    this.listeners = {};
    this.fullscreenEnabled = true;
    this.fullscreenElement = null;
    this.documentElement = new FakeElement("html", this);
    this.body = new FakeElement("body", this);
    this.documentElement.isConnected = true;
    this.body.isConnected = true;
    this.documentElement.append(this.body);
    this.elements = {};
  }
  createElement(tag) { return new FakeElement(tag, this); }
  getElementById(id) { return this.elements[id] || null; }
  addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
  dispatch(type, event = {}) {
    for (const callback of this.listeners[type] || []) callback({ type, target: this, ...event });
  }
  querySelectorAll(selector) {
    if (selector === "#screens .scr") return this.elements.screens.querySelectorAll(".scr");
    if (selector === "#screens .scr-controls button") return this.elements.screens.querySelectorAll(".scr-controls").flatMap(el => el.querySelectorAll("button"));
    return [];
  }
  async exitFullscreen() {
    this.fullscreenElement = null;
    this.dispatch("fullscreenchange");
  }
}

class FakePopup {
  constructor() {
    this.document = new FakeDocument();
    this.closed = false;
    this.listeners = {};
  }
  addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
  dispatch(type, event = {}) {
    for (const callback of this.listeners[type] || []) callback({ type, target: this, preventDefault() {}, ...event });
  }
  close() {
    this.closed = true;
    this.dispatch("pagehide");
  }
}

function makeStream() {
  return { getVideoTracks: () => [{ readyState: "live" }] };
}

function makeRenderer({ electron = false } = {}) {
  const document = new FakeDocument();
  const screens = document.createElement("div");
  screens.isConnected = true;
  screens.clientWidth = 720;
  screens.clientHeight = 420;
  document.elements.screens = screens;
  document.elements.voiceStage = { hidden: true };
  document.elements.share = { style: {}, setAttribute() {} };
  document.elements.cam = { setAttribute() {} };
  const windowListeners = {};
  const positions = [];
  const fullscreenCalls = [];
  const animationFrames = [];
  let nextAnimationFrame = 0;
  let fullscreenChanged = null;
  const window = {
    innerHeight: 800,
    addEventListener(type, callback) { (windowListeners[type] ||= []).push(callback); },
    dispatch(type, event = {}) { for (const callback of windowListeners[type] || []) callback({ type, ...event }); },
    chizDesktop: electron ? {
      positionSharePreview: rect => { positions.push(rect); return Promise.resolve(true); },
      setFullscreen: async enabled => { fullscreenCalls.push(enabled); if (fullscreenChanged) fullscreenChanged(enabled); return true; },
      onFullscreenChanged: callback => { fullscreenChanged = callback; }
    } : null,
    open: electron ? () => new FakePopup() : undefined
  };
  const context = {
    window, document, navigator: { mediaDevices: { getDisplayMedia() {}, getUserMedia() {} } },
    ResizeObserver: class { observe() {} },
    requestAnimationFrame: callback => { animationFrames.push(callback); return ++nextAnimationFrame; },
    console: { log() {}, error() {}, warn() {} },
    toast() {}, list() {}, stage() {},
    me: { id: "self" }, room: "room",
    RS: { room: [{ id: "self", name: "Me" }, { id: "remote", name: "Remote" }] },
    peers: {},
    $: id => document.getElementById(id)
  };
  vm.createContext(context);
  vm.runInContext(script[1], context);
  const local = makeStream(), remote = makeStream();
  context.localStream = local;
  context.remoteStream = remote;
  vm.runInContext('shares.self = localStream; kinds.self = "screen"; shares.remote = remoteStream; kinds.remote = "screen"; renderScreens();', context);
  const flushFrames = () => {
    while (animationFrames.length) animationFrames.shift()();
  };
  return { context, document, window, screens, local, remote, positions, fullscreenCalls, flushFrames, getFullscreenChanged: () => fullscreenChanged };
}

test("local and remote shares keep their video elements through rerenders and expose fullscreen controls", async () => {
  const renderer = makeRenderer();
  const localTile = renderer.screens.querySelectorAll(".scr").find(tile => tile.dataset.shareId === "self");
  const remoteTile = renderer.screens.querySelectorAll(".scr").find(tile => tile.dataset.shareId === "remote");
  const localVideo = localTile.querySelector("video");
  const remoteVideo = remoteTile.querySelector("video");
  renderer.flushFrames();

  assert.equal(localVideo.srcObject, renderer.local);
  assert.equal(remoteVideo.srcObject, renderer.remote);
  assert.ok(localTile.querySelector(".scr-controls button"), "local share should have a fullscreen control");
  assert.ok(remoteTile.querySelector(".scr-controls button"), "remote share should retain its fullscreen control");

  vm.runInContext("renderScreens()", renderer.context);
  renderer.flushFrames();
  assert.equal(localTile.querySelector("video"), localVideo, "local video node should be retained");
  assert.equal(remoteTile.querySelector("video"), remoteVideo, "remote video node should be retained");

  await localTile.querySelector("button").onclick();
  renderer.flushFrames();
  assert.equal(renderer.document.fullscreenElement, localTile);
  assert.equal(localTile.querySelector("button").getAttribute("aria-pressed"), "true");
  await renderer.document.exitFullscreen();
  assert.equal(localTile.querySelector("button").getAttribute("aria-pressed"), "false");

  renderer.screens.clientWidth = 900;
  renderer.window.dispatch("resize");
  renderer.flushFrames();
  assert.match(localTile.style.width, /px$/);
  assert.match(remoteTile.style.width, /px$/);
});

test("Electron local preview uses a protected popup without replacing remote preview or fullscreen behavior", async () => {
  const renderer = makeRenderer({ electron: true });
  vm.runInContext("openLocalPreviewPopup()", renderer.context);
  vm.runInContext("renderScreens()", renderer.context);
  renderer.flushFrames();

  const localTile = renderer.screens.querySelectorAll(".scr").find(tile => tile.dataset.shareId === "self");
  const remoteTile = renderer.screens.querySelectorAll(".scr").find(tile => tile.dataset.shareId === "remote");
  const popup = vm.runInContext("localPreviewPopup", renderer.context);
  const popupVideo = popup.document.body.querySelector("video");
  assert.ok(popupVideo, "the local share is shown in the protected native overlay");
  assert.equal(popupVideo.srcObject, renderer.local);
  assert.equal(localTile.querySelector("video"), null, "the captured app window must not recursively capture its preview");
  assert.equal(remoteTile.querySelector("video").srcObject, renderer.remote);
  assert.equal(localTile.querySelector(".scr-controls"), null, "fullscreen controls move with the visible local preview");
  assert.ok(renderer.positions.length > 0, "the native overlay is positioned over the app tile");

  vm.runInContext("renderScreens()", renderer.context);
  renderer.flushFrames();
  assert.equal(popup.document.body.querySelector("video"), popupVideo, "state rerenders preserve the detached local video node");
  assert.equal(remoteTile.querySelector("video").srcObject, renderer.remote);

  const localButton = vm.runInContext("localPreviewControls.querySelector('button')", renderer.context);
  await localButton.onclick();
  renderer.flushFrames();
  assert.deepEqual(renderer.fullscreenCalls, [true]);
  assert.equal(localTile.classList.contains("native-fullscreen"), true);
  popup.dispatch("keydown", { key: "Escape" });
  await Promise.resolve();
  renderer.flushFrames();
  assert.deepEqual(renderer.fullscreenCalls, [true, false], "Escape in the preview window exits native fullscreen");
  assert.equal(localTile.classList.contains("native-fullscreen"), false);

  await remoteTile.querySelector("button").onclick();
  assert.deepEqual(renderer.fullscreenCalls, [true, false, true]);
  renderer.document.dispatch("keydown", { key: "Escape" });
  await Promise.resolve();
  assert.deepEqual(renderer.fullscreenCalls, [true, false, true, false], "Escape in the app exits remote fullscreen too");

  localTile.rect = { left: 90, top: 110, width: 500, height: 280 };
  renderer.window.dispatch("resize");
  renderer.flushFrames();
  assert.equal(JSON.stringify(renderer.positions.at(-1)), JSON.stringify(localTile.rect));
  assert.equal(remoteTile.querySelector("video").srcObject, renderer.remote, "remote video remains in the main renderer");
  const main = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
  assert.match(main, /child\.setContentProtection\(true\)/, "Electron excludes the detached preview from screen capture");
  assert.match(main, /pickSources = sources\.filter\(s => !excluded\.includes\(s\.id\)\)/, "the app window itself remains selectable");
});

test("profile card initials disappear only after its avatar image loads and remain for missing or broken images", () => {
  const helper = html.match(/function setProfileAvatar\(u\) \{[\s\S]*?\n\}/);
  assert.ok(helper, "profile avatar renderer should be testable as a focused helper");
  const document = new FakeDocument();
  document.elements.pcA = document.createElement("div");
  document.elements.pcAvatarFallback = document.createElement("span");
  document.elements.pcAvatarPhoto = document.createElement("img");
  const context = {
    document,
    $: id => document.getElementById(id),
    safeImg: value => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value || "") ? value : "",
    ucol: () => "#123456"
  };
  vm.createContext(context);
  vm.runInContext(helper[0], context);

  const image = document.elements.pcAvatarPhoto;
  const fallback = document.elements.pcAvatarFallback;
  const container = document.elements.pcA;
  vm.runInContext('setProfileAvatar({ name: "Chiz", avatar: "data:image/png;base64,AAAA" })', context);
  assert.equal(fallback.textContent, "CH");
  assert.equal(container.classList.contains("avatar-loaded"), false, "initials remain visible while the image is pending");
  image.naturalWidth = 80;
  image.complete = true;
  image.onload();
  assert.equal(container.classList.contains("avatar-loaded"), true, "loaded photo hides the initials");

  vm.runInContext('setProfileAvatar({ name: "Broken", avatar: "data:image/png;base64,BBBB" })', context);
  assert.equal(container.classList.contains("avatar-loaded"), false);
  image.onerror();
  assert.equal(container.classList.contains("avatar-loaded"), false, "broken photo keeps the fallback initials");
  assert.equal(fallback.textContent, "BR");

  vm.runInContext('setProfileAvatar({ name: "No image", avatar: "" })', context);
  assert.equal(image.src, "");
  assert.equal(fallback.textContent, "NO");
  assert.equal(container.classList.contains("avatar-loaded"), false);
  assert.match(html, /\.pcard \.pca\.avatar-loaded \.pcAvatarFallback\{display:none\}/);
  assert.match(html, /\.av i\.avatar-loaded \.avatar-fallback\{display:none\}/, "member avatars keep their existing loaded-image fallback behavior");

  const memberHelper = html.match(/function syncAvatarImages\(root\) \{[\s\S]*?\n\}/);
  assert.ok(memberHelper, "member avatar image state should retain its loader");
  const memberAvatar = document.createElement("i");
  const memberImage = document.createElement("img");
  memberImage.closest = () => memberAvatar;
  memberImage.complete = true;
  memberImage.naturalWidth = 80;
  const root = { querySelectorAll: () => [memberImage] };
  vm.runInContext(memberHelper[0], context);
  vm.runInContext("syncAvatarImages(memberRoot)", Object.assign(context, { memberRoot: root }));
  assert.equal(memberAvatar.classList.contains("avatar-loaded"), true);
  memberImage.naturalWidth = 0;
  memberImage.listeners.error[0]();
  assert.equal(memberAvatar.classList.contains("avatar-loaded"), false, "members show fallback initials when the photo fails");
});
