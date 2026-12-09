const { app, safeStorage } = require('electron');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createIdentityStore } = require('../electron/identity-store.js');

app.whenReady().then(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prontofix-electron-identity-'));
  try {
    assert.equal(await safeStorage.isAsyncEncryptionAvailable(), true, 'OS secure storage must be available for this smoke test');
    const store = createIdentityStore({ getPath: () => dataDir });
    const created = await store.regenerate();
    assert.match(created.deviceId, /^\d{9}$/);
    const loaded = await store.get();
    assert.deepEqual(loaded, created);

    const nonce = crypto.randomBytes(32).toString('base64');
    const signature = await store.sign(nonce);
    const valid = crypto.verify(
      'sha256',
      Buffer.from(`${nonce}:${created.deviceId}`),
      {
        key: crypto.createPublicKey({ key: Buffer.from(created.publicKeySpki, 'base64'), format: 'der', type: 'spki' }),
        dsaEncoding: 'ieee-p1363'
      },
      Buffer.from(signature, 'base64')
    );
    assert.equal(valid, true);

    const encryptedFile = fs.readFileSync(path.join(dataDir, 'device-identity.dat'));
    assert.equal(encryptedFile.includes(created.deviceId), false, 'Identity must not be stored as plaintext JSON');
    assert.equal(JSON.stringify(created).includes('privateKeyJwk'), false, 'Renderer public identity must not contain a private key');
    console.log('Electron secure identity smoke test: PASS');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  } finally {
    setTimeout(() => fs.rmSync(dataDir, { recursive: true, force: true }), 100);
  }
}).catch(error => {
  console.error(error);
  app.exit(1);
});
