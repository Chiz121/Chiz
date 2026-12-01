const assert = require("node:assert/strict");
const test = require("node:test");
require("../public/crypto.js");

const { createBackup, unlockBackup, encryptText, decryptText } = globalThis.ChizCrypto;

test("recovery backup restores a private key only with the user passphrase", async () => {
  const first = await createBackup("correct horse battery staple");
  assert.equal(first.keyBackup.version, 1);
  assert.equal(first.keyBackup.ciphertext.includes("correct horse battery staple"), false);
  const restored = await unlockBackup(first.publicKey, first.keyBackup, "correct horse battery staple");
  const message = await encryptText("gizli içerik", "ABCD-EFG1", "BCDE-FGH2", first.publicKey, first.publicKey);
  assert.equal(await decryptText(message, "ABCD-EFG1", first.privateKey), "gizli içerik");
  assert.equal(await decryptText(message, "ABCD-EFG1", restored.privateKey), "gizli içerik");
  await assert.rejects(() => unlockBackup(first.publicKey, first.keyBackup, "wrong passphrase"));
});

test("DM envelopes can be opened by each intended account but expose no plaintext", async () => {
  const alice = await createBackup("alice recovery phrase 2026");
  const bob = await createBackup("bob recovery phrase 2026");
  const plain = "private message with unicode: merhaba 🌙";
  const envelope = await encryptText(plain, "ABCD-EFG1", "BCDE-FGH2", alice.publicKey, bob.publicKey);
  assert.equal(JSON.stringify(envelope).includes(plain), false);
  assert.equal(await decryptText(envelope, "ABCD-EFG1", alice.privateKey), plain);
  assert.equal(await decryptText(envelope, "BCDE-FGH2", bob.privateKey), plain);
  await assert.rejects(() => decryptText(envelope, "CDEF-GHI3", bob.privateKey));
  const tampered = { ...envelope, ciphertext: envelope.ciphertext.slice(0, -4) + "AAAA" };
  await assert.rejects(() => decryptText(tampered, "BCDE-FGH2", bob.privateKey));
});
