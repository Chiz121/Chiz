(function (root) {
  "use strict";
  const subtle = root.crypto && root.crypto.subtle;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const toBase64 = bytes => {
    let binary = "";
    for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
    return btoa(binary);
  };
  const fromBase64 = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
  const deriveRecoveryKey = async (passphrase, salt) => {
    const material = await subtle.importKey("raw", encoder.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    return subtle.deriveKey({ name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" }, material,
      { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  };

  async function createBackup(passphrase) {
    if (!subtle) throw new Error("Web Crypto desteklenmiyor.");
    if (typeof passphrase !== "string" || passphrase.length < 12) throw new Error("Kurtarma parolası en az 12 karakter olmalı.");
    const pair = await subtle.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]);
    const publicKey = toBase64(await subtle.exportKey("spki", pair.publicKey));
    const privateBytes = await subtle.exportKey("pkcs8", pair.privateKey);
    const salt = root.crypto.getRandomValues(new Uint8Array(16));
    const iv = root.crypto.getRandomValues(new Uint8Array(12));
    const recoveryKey = await deriveRecoveryKey(passphrase, salt);
    const ciphertext = await subtle.encrypt({ name: "AES-GCM", iv }, recoveryKey, privateBytes);
    return {
      publicKey,
      keyBackup: { version: 1, salt: toBase64(salt), iv: toBase64(iv), ciphertext: toBase64(ciphertext) },
      privateKey: pair.privateKey,
      publicCryptoKey: pair.publicKey
    };
  }

  async function unlockBackup(publicKey, keyBackup, passphrase) {
    if (!subtle) throw new Error("Web Crypto desteklenmiyor.");
    if (!keyBackup || keyBackup.version !== 1) throw new Error("Şifreli anahtar yedeği desteklenmiyor.");
    const recoveryKey = await deriveRecoveryKey(passphrase, fromBase64(keyBackup.salt));
    const privateBytes = await subtle.decrypt({ name: "AES-GCM", iv: fromBase64(keyBackup.iv) }, recoveryKey, fromBase64(keyBackup.ciphertext));
    return {
      privateKey: await subtle.importKey("pkcs8", privateBytes, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]),
      publicCryptoKey: await subtle.importKey("spki", fromBase64(publicKey), { name: "RSA-OAEP", hash: "SHA-256" }, true, ["encrypt"])
    };
  }

  async function encryptText(text, senderCode, recipientCode, senderPublicKey, recipientPublicKey) {
    const senderKey = await subtle.importKey("spki", fromBase64(senderPublicKey), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
    const recipientKey = await subtle.importKey("spki", fromBase64(recipientPublicKey), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
    const rawKey = root.crypto.getRandomValues(new Uint8Array(32));
    const iv = root.crypto.getRandomValues(new Uint8Array(12));
    const aesKey = await subtle.importKey("raw", rawKey, "AES-GCM", true, ["encrypt"]);
    const ciphertext = await subtle.encrypt({ name: "AES-GCM", iv }, aesKey, encoder.encode(text));
    const [senderWrapped, recipientWrapped] = await Promise.all([
      subtle.encrypt({ name: "RSA-OAEP" }, senderKey, rawKey),
      subtle.encrypt({ name: "RSA-OAEP" }, recipientKey, rawKey)
    ]);
    return {
      v: 1, iv: toBase64(iv), ciphertext: toBase64(ciphertext),
      keys: { [senderCode]: toBase64(senderWrapped), [recipientCode]: toBase64(recipientWrapped) }
    };
  }

  async function decryptText(cipher, recipientCode, privateKey) {
    if (!subtle || !cipher || cipher.v !== 1 || typeof cipher.keys?.[recipientCode] !== "string")
      throw new Error("Şifreli mesaj biçimi desteklenmiyor.");
    const rawKey = await subtle.decrypt({ name: "RSA-OAEP" }, privateKey, fromBase64(cipher.keys[recipientCode]));
    const aesKey = await subtle.importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
    const plaintext = await subtle.decrypt({ name: "AES-GCM", iv: fromBase64(cipher.iv) }, aesKey, fromBase64(cipher.ciphertext));
    return decoder.decode(plaintext);
  }

  root.ChizCrypto = { createBackup, unlockBackup, encryptText, decryptText };
})(globalThis);
