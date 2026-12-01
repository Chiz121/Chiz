const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

test("onboarding exposes account login and registration without removing guest continuation", () => {
  const onboarding = html.match(/<div class="ov" id="ov">([\s\S]*?)<\/div><\/div>/);
  assert.ok(onboarding, "welcome dialog should exist");
  assert.match(onboarding[1], /id="welcomeLogin"[^>]*>Giriş yap<\/button>/);
  assert.match(onboarding[1], /id="welcomeRegister"[^>]*>Hesap oluştur<\/button>/);
  assert.match(onboarding[1], /id="nm"[^>]*autocomplete="nickname"/);
  assert.match(onboarding[1], /id="go"[^>]*>Misafir olarak devam et<\/button>/);
  assert.match(html, /\$\("welcomeLogin"\)\.onclick = \(\) => openAccountBox\("login"\)/);
  assert.match(html, /\$\("welcomeRegister"\)\.onclick = \(\) => openAccountBox\("register"\)/);
});

test("main app exposes a labeled account entry button", () => {
  const accountButton = html.match(/<button class="mb account-entry" id="accountBtn"[\s\S]*?<\/button>/);
  assert.ok(accountButton, "account entry should be available from the main app");
  assert.match(accountButton[0], /aria-label="Hesap \/ Giriş yap"/);
  assert.match(accountButton[0], />Hesap \/ Giriş yap<\/span>/);
  assert.match(html, /\$\("accountBtn"\)\.onclick = \(\) => openAccountBox/);
});

test("account authentication reuses existing APIs and completes welcome without a name prompt", () => {
  assert.match(html, /accountApi\("\/api\/auth\/login", "POST"/);
  assert.match(html, /accountApi\("\/api\/auth\/register", "POST"/);
  for (const action of ["accountLogin", "accountRegister"]) {
    const handler = html.match(new RegExp(`\\$\\("${action}"\\)\\.onclick = async \\(\\) => \\{([\\s\\S]*?)\\n\\};`));
    assert.ok(handler, `${action} handler should exist`);
    assert.match(handler[1], /await applyAccount\(result\.user, true\)/);
    assert.match(handler[1], /await finishWelcomeAfterAccount\(\)/);
  }

  const finish = html.match(/function finishWelcomeAfterAccount\(\) \{[\s\S]*?\n\}/);
  assert.ok(finish, "successful welcome authentication should have a completion path");
  let started = false;
  const accountBox = { hidden: false };
  const welcome = {};
  const context = {
    $: id => id === "ov" ? welcome : accountBox,
    start: () => { started = true; }
  };
  vm.runInNewContext(`${finish[0]}; finishWelcomeAfterAccount()`, context);
  assert.equal(accountBox.hidden, true);
  assert.equal(started, true);
});

test("account authentication outside onboarding does not restart the app", () => {
  const finish = html.match(/function finishWelcomeAfterAccount\(\) \{[\s\S]*?\n\}/);
  assert.ok(finish);
  let started = false;
  const context = {
    $: () => null,
    start: () => { started = true; }
  };
  vm.runInNewContext(`${finish[0]}; finishWelcomeAfterAccount()`, context);
  assert.equal(started, false);
});
